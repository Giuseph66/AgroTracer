import './import.css';

import { useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError, saveBlob, session } from '../lib/api';
import { inHerd } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { number, occurredAt, plural, today } from '../lib/format';
import { BREEDS } from '../lib/labels';
import { useAnimals } from '../lib/queries';
import { recordFact, type Fact } from '../lib/record';
import type { Animal } from '../lib/types';
import { uuidv7 } from '../lib/uuid';
import { Badge, Button, Card, Field, messageOf, Notice, PageHead } from '../ui/kit';
import { DataTable } from '../ui/table';

/** Colunas que o cadastro entende; `names` são os títulos reconhecidos sozinhos. */
const FIELDS = [
  { id: 'tag', label: 'Brinco', names: ['brinco', 'numerodobrinco', 'numero', 'brincovisual'] },
  { id: 'sex', label: 'Sexo', names: ['sexo'] },
  { id: 'breed', label: 'Raça', names: ['raca'] },
  { id: 'birth', label: 'Nascimento', names: ['nascimento', 'datadenascimento', 'datanascimento'] },
  { id: 'lot', label: 'Lote', names: ['lote'] },
  { id: 'chip', label: 'Chip', names: ['chip', 'numerodochip', 'rfid'] },
  { id: 'chip2', label: 'Segundo chip', names: ['segundochip', 'chip2', 'outrochip'] },
  { id: 'official', label: 'Número oficial', names: ['numerooficial', 'sisbov', 'brincooficial'] },
  { id: 'weight', label: 'Peso (kg)', names: ['pesokg', 'peso', 'pesoemkg'] },
] as const;

type FieldId = (typeof FIELDS)[number]['id'];
type Mapping = Partial<Record<FieldId, number>>;
type BirthType = 'BORN_ON_PROPERTY' | 'PURCHASED' | 'IMPORTED_RECORD';
type Sheet = { name: string; header: string[]; lines: { line: number; animalId: string; cells: string[] }[] };
type Row = {
  line: number;
  animalId: string;
  cells: string[];
  values: Record<FieldId, string>;
  problems: string[];
  fact: Fact;
  weightKg: number | null;
};

const MAX_LINES = 5000;

const plain = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Excel em português salva em Windows-1252; o resto em UTF-8. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function parseCsv(source: string): string[][] {
  let text = source.replace(/^\uFEFF/, '');
  let separator = /^sep=(.)\r?\n/i.exec(text)?.[1];
  if (separator) text = text.slice(text.indexOf('\n') + 1);
  else {
    const first = text.split(/\r?\n/, 1)[0]!.replace(/"[^"]*"/g, '');
    const count = (mark: string) => first.split(mark).length;
    separator = [';', ',', '\t'].reduce((best, mark) => count(mark) > count(best) ? mark : best);
  }
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) { record.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      record.push(cell);
      records.push(record);
      record = [];
      cell = '';
    } else cell += char;
  }
  if (cell || record.length) records.push([...record, cell]);
  return records;
}

async function readSheet(file: File): Promise<Sheet> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  // "PK" é .xlsx/.ods; D0 CF é o .xls antigo.
  if ((bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) {
    throw new Error('Este arquivo é do Excel e o site não lê. No Excel, use "Salvar como", escolha "CSV (separado por vírgulas)" e traga o arquivo novo.');
  }
  const records = parseCsv(decode(bytes));
  const header = records[0]?.map((title) => title.trim()) ?? [];
  const lines = records.slice(1)
    .map((cells, index) => ({ line: index + 2, animalId: uuidv7(), cells }))
    .filter((item) => item.cells.some((cell) => cell.trim()));
  if (lines.length === 0) throw new Error('A planilha não tem linhas de animais abaixo dos títulos.');
  if (lines.length > MAX_LINES) throw new Error(`A planilha tem mais de ${number(MAX_LINES)} linhas. Divida em arquivos menores.`);
  return { name: file.name, header, lines };
}

function guess(header: string[]): Mapping {
  const titles = header.map(plain);
  const mapping: Mapping = {};
  for (const field of FIELDS) {
    const index = titles.findIndex((title) => (field.names as readonly string[]).includes(title));
    if (index >= 0) mapping[field.id] = index;
  }
  return mapping;
}

/** `dd/mm/aaaa` ou `aaaa-mm-dd`; dia que não existe (31/02) devolve nulo. */
function isoDay(text: string): string | null {
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const day = br ? `${br[3]}-${br[2]!.padStart(2, '0')}-${br[1]!.padStart(2, '0')}` : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(day) && day >= '1950-01-01' ? day : null;
}

const SCIENTIFIC = /^\d([.,]\d+)?e\+?\d+$/i;
const EXCEL_HINT = 'o Excel encurtou o número. Formate a coluna como texto e digite de novo';
const SEXES: Record<string, 'M' | 'F'> = { m: 'M', macho: 'M', f: 'F', femea: 'F' };
const BREED_CODES = new Map(Object.entries(BREEDS).flatMap(([code, name]) => [[plain(code), code], [plain(name), code]]));

function check(sheet: Sheet, mapping: Mapping, birthType: BirthType | '', herd: Animal[]): Row[] {
  const lower = (text: string) => text.trim().toLocaleLowerCase('pt-BR');
  const farmTags = new Set(herd.filter(inHerd).flatMap((a) => a.visualTagNumber ? [lower(a.visualTagNumber)] : []));
  const farmChips = new Set(herd.flatMap((a) => [a.rfidCode, a.secondaryRfidCode]));
  const farmOfficial = new Set(herd.map((a) => a.officialAnimalId));

  const read = sheet.lines.map(({ line, animalId, cells }) => {
    const values = {} as Record<FieldId, string>;
    for (const field of FIELDS) {
      const index = mapping[field.id];
      values[field.id] = index === undefined ? '' : (cells[index] ?? '').trim();
    }
    values.chip = values.chip.replace(/\s/g, '');
    values.chip2 = values.chip2.replace(/\s/g, '');
    values.official = values.official.replace(/\s/g, '');
    return { line, animalId, cells, values };
  });

  const tally = (keys: string[]) => {
    const counts = new Map<string, number>();
    for (const key of keys) if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  };
  const tags = tally(read.map((row) => lower(row.values.tag)));
  const chips = tally(read.flatMap((row) => [row.values.chip, row.values.chip2]));
  const officials = tally(read.map((row) => row.values.official));

  return read.map(({ line, animalId, cells, values }) => {
    const problems: string[] = [];
    const { tag, chip, chip2, official, lot } = values;

    if (!tag) problems.push('Falta o número do brinco');
    else if (tag.length > 30) problems.push('Brinco comprido demais');
    else if (farmTags.has(lower(tag))) problems.push('Este brinco já existe na fazenda');
    else if (tags.get(lower(tag))! > 1) problems.push('Brinco repetido na planilha');

    const sex = SEXES[plain(values.sex)];
    if (!sex) problems.push(values.sex ? 'Sexo inválido (use M ou F)' : 'Falta o sexo');

    for (const [name, value] of [['Chip', chip], ['Segundo chip', chip2]] as const) {
      if (!value) continue;
      if (SCIENTIFIC.test(value)) problems.push(`${name}: ${EXCEL_HINT}`);
      else if (!/^\d{15}$/.test(value)) problems.push(`${name} tem de ter 15 números`);
      else if (farmChips.has(value)) problems.push(`${name} já está em outro animal`);
      else if (chips.get(value)! > 1) problems.push(`${name} repetido na planilha`);
    }

    if (official) {
      if (SCIENTIFIC.test(official)) problems.push(`Número oficial: ${EXCEL_HINT}`);
      else if (/^76\d{12}$/.test(official)) problems.push('Número oficial sem o zero da frente. Formate a coluna como texto');
      else if (!/^076\d{12}$/.test(official)) problems.push('Número oficial começa com 076 e tem 15 números');
      else if (farmOfficial.has(official)) problems.push('Número oficial já está em outro animal');
      else if (officials.get(official)! > 1) problems.push('Número oficial repetido na planilha');
    }

    const breed = values.breed ? BREED_CODES.get(plain(values.breed)) : undefined;
    if (values.breed && !breed) problems.push(`Raça "${values.breed}" não está na lista`);

    const birth = values.birth ? isoDay(values.birth) : null;
    if (values.birth && !birth) problems.push('Data de nascimento inválida (use dia/mês/ano)');
    else if (birth && birth > today()) problems.push('Data de nascimento no futuro');
    else if (!values.birth && birthType === 'BORN_ON_PROPERTY') problems.push('Falta o nascimento (nasceu na fazenda)');

    if (lot.length > 60) problems.push('Nome do lote comprido demais');

    let weightKg: number | null = null;
    if (values.weight) {
      weightKg = /^\d+([.,]\d+)?$/.test(values.weight) ? Number(values.weight.replace(',', '.')) : NaN;
      if (!(weightKg >= 15 && weightKg <= 1500)) problems.push('Peso tem de ser de 15 a 1500 kg');
    }

    const fact: Fact = {
      eventType: 'REGISTER_ANIMAL',
      animalId,
      payload: {
        speciesCode: 'BOVINE',
        sex,
        birthType: birthType || 'IMPORTED_RECORD',
        ...(birth && { birthDate: birth }),
        ...(breed && { breedCode: breed }),
        ...(official && { officialAnimalId: official }),
        ...(lot && { herdLot: lot }),
        initialIdentifiers: [
          { type: 'VISUAL', visualTagNumber: tag },
          ...(chip ? [{ type: 'RFID', rfidCode: chip }] : []),
          ...(chip2 ? [{ type: 'RFID_SECONDARY', rfidCode: chip2 }] : []),
        ],
      },
    };
    return { line, animalId, cells, values, problems, fact, weightKg };
  });
}

/** Planilha para baixar. Texto começado por = + - @ viraria fórmula. */
function saveCsv(lines: string[][], filename: string) {
  const cell = (value: string) => {
    const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
    return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const content = lines.map((line) => line.map(cell).join(';')).join('\r\n');
  saveBlob(new Blob([`\uFEFF${content}\r\n`], { type: 'text/csv;charset=utf-8' }), filename);
}

const saveProblems = (sheet: Sheet, problems: { cells: string[]; reason: string }[]) => saveCsv(
  [
    [...sheet.header, 'Motivo'],
    ...problems.map(({ cells, reason }) => [...sheet.header.map((_, index) => cells[index] ?? ''), reason]),
  ],
  `linhas-com-problema-${today()}.csv`,
);

export function ImportPage() {
  const { user, canRecord } = useAuth();
  // Trocar de fazenda recomeça do zero: a conferência é contra o rebanho dela.
  return canRecord('REGISTER_ANIMAL')
    ? <Content key={user.propertyId} />
    : (
      <>
        <PageHead title="Trazer planilha" />
        <Notice>Seu perfil não permite cadastrar animais.</Notice>
      </>
    );
}

function Content() {
  const { user, canRecord, allows } = useAuth();
  const animals = useAnimals();
  const withChip = allows('CHIP');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [birthType, setBirthType] = useState<BirthType | ''>('');
  const [weighDay, setWeighDay] = useState(today);
  const [fileProblem, setFileProblem] = useState('');
  const [onlyBad, setOnlyBad] = useState(false);
  const [job, setJob] = useState<{ rows: Row[]; bad: Row[] } | null>(null);

  const rows = useMemo(
    () => sheet && animals.data
      // Sem chip no plano a coluna é ignorada: recusar no meio pararia a importação.
      ? check(sheet, withChip ? mapping : { ...mapping, chip: undefined, chip2: undefined }, birthType, animals.data) : [],
    [sheet, mapping, birthType, animals.data, withChip],
  );
  const good = useMemo(() => rows.filter((row) => row.problems.length === 0), [rows]);
  const bad = useMemo(() => rows.filter((row) => row.problems.length > 0), [rows]);
  const canWeigh = canRecord('WEIGHING');
  const hasWeight = mapping.weight !== undefined;

  const open = async (file: File | undefined) => {
    if (!file) return;
    setFileProblem('');
    setSheet(null);
    setJob(null);
    setOnlyBad(false);
    try {
      const next = await readSheet(file);
      setMapping(guess(next.header));
      setSheet(next);
      // A conferência precisa do rebanho de agora, não do que ficou guardado.
      void animals.refetch();
    } catch (error) {
      setFileProblem(messageOf(error));
    }
  };

  const missing = [
    mapping.tag === undefined && 'a coluna do brinco',
    mapping.sex === undefined && 'a coluna do sexo',
    !birthType && 'como os animais entraram',
  ].filter(Boolean).join(', ');

  return (
    <>
      <PageHead
        title="Trazer planilha"
        actions={(
          <Button icon={Download} onClick={() => saveCsv([FIELDS.map((field) => field.label)], 'modelo-animais.csv')}>
            Baixar modelo
          </Button>
        )}
      >
        Cadastre muitos animais de uma vez em {user.propertyName}.
      </PageHead>
      <div className="stack">
        {!job && (
          <Card title="1. Escolha o arquivo">
            <div className="form">
              {fileProblem && <Notice tone="warn">{fileProblem}</Notice>}
              <p>
                Use um arquivo CSV com os títulos na primeira linha, um animal por linha. No Excel: "Salvar como" e
                escolha "CSV". Deixe as colunas de chip e número oficial como texto, senão o Excel muda os números.
              </p>
              <input
                className="import-file"
                type="file"
                accept=".csv,.txt,text/csv"
                aria-label="Arquivo da planilha"
                onChange={(event) => {
                  void open(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              {sheet && <p><strong>{sheet.name}</strong>: {plural(sheet.lines.length, 'linha', 'linhas')}.</p>}
            </div>
          </Card>
        )}

        {!job && sheet && (
          <Card title="2. Diga o que é cada coluna">
            <div className="form">
              {!withChip && (mapping.chip !== undefined || mapping.chip2 !== undefined) && (
                <Notice tone="warn">Seu plano não inclui chip: a coluna do chip não será gravada.</Notice>
              )}
              <div className="import-map">
                {FIELDS.filter((field) => withChip || (field.id !== 'chip' && field.id !== 'chip2')).map((field) => (
                  <Field key={field.id} label={field.label} hint={field.id === 'tag' || field.id === 'sex' ? 'Precisa ter' : undefined}>
                    <select
                      value={mapping[field.id] ?? ''}
                      onChange={(event) => {
                        const value = event.target.value;
                        setMapping((current) => ({ ...current, [field.id]: value === '' ? undefined : Number(value) }));
                      }}
                    >
                      <option value="">Não tem</option>
                      {sheet.header.map((title, index) => <option key={index} value={index}>{title || `Coluna ${index + 1}`}</option>)}
                    </select>
                  </Field>
                ))}
              </div>
              <div className="form-row">
                <Field label="Como esses animais entraram">
                  <select value={birthType} onChange={(event) => setBirthType(event.target.value as BirthType | '')}>
                    <option value="">Escolha</option>
                    <option value="BORN_ON_PROPERTY">Nasceram na fazenda</option>
                    <option value="PURCHASED">Foram comprados</option>
                    <option value="IMPORTED_RECORD">Registro trazido de fora</option>
                  </select>
                </Field>
                {hasWeight && canWeigh && (
                  <Field label="Dia em que foram pesados">
                    <input type="date" max={today()} value={weighDay} onChange={(event) => setWeighDay(event.target.value)} />
                  </Field>
                )}
              </div>
              {hasWeight && !canWeigh && <Notice>Seu perfil não registra peso. Os animais entram sem o peso.</Notice>}
            </div>
          </Card>
        )}

        {!job && sheet && (
          <Card title="3. Confira antes de cadastrar" flush>
            {animals.isFetching || !animals.data ? (
              <div className="card-body">
                {animals.error && !animals.isFetching
                  ? (
                    <div className="form">
                      <Notice tone="warn">{messageOf(animals.error)}</Notice>
                      <div><Button onClick={() => void animals.refetch()}>Tentar de novo</Button></div>
                    </div>
                  )
                  : <div className="skeleton" role="status" aria-label="Carregando"><i /><i /></div>}
              </div>
            ) : (
              <>
                <div className="filters">
                  <Badge tone="ok">{plural(good.length, 'linha pronta', 'linhas prontas')}</Badge>
                  {bad.length > 0 && <Badge tone="warn">{plural(bad.length, 'linha com problema', 'linhas com problema')}</Badge>}
                  {bad.length > 0 && (
                    <>
                      <Button small onClick={() => setOnlyBad((value) => !value)}>{onlyBad ? 'Ver todas as linhas' : 'Ver só os problemas'}</Button>
                      <Button small icon={Download} onClick={() => saveProblems(sheet, bad.map((row) => ({ cells: row.cells, reason: row.problems.join('. ') })))}>
                        Baixar linhas com problema
                      </Button>
                    </>
                  )}
                </div>
                <DataTable
                  rows={onlyBad && bad.length > 0 ? bad : rows}
                  rowKey={(row) => row.animalId}
                  noun={['linha', 'linhas']}
                  columns={[
                    { id: 'line', label: 'Linha', numeric: true, render: (row) => row.line },
                    { id: 'tag', label: 'Brinco', render: (row) => row.values.tag || '—' },
                    {
                      id: 'state',
                      label: 'Situação',
                      render: (row) => row.problems.length
                        ? <div className="import-problem">{row.problems.join('. ')}</div>
                        : <Badge tone="ok">Pronta</Badge>,
                    },
                    { id: 'sex', label: 'Sexo', render: (row) => row.values.sex || '—' },
                    { id: 'breed', label: 'Raça', render: (row) => row.values.breed || '—' },
                    { id: 'birth', label: 'Nascimento', render: (row) => row.values.birth || '—' },
                    { id: 'lot', label: 'Lote', render: (row) => row.values.lot || '—' },
                    { id: 'chip', label: 'Chip', render: (row) => <span className="mono">{[row.values.chip, row.values.chip2].filter(Boolean).join(' ') || '—'}</span> },
                    { id: 'weight', label: 'Peso', render: (row) => row.values.weight || '—' },
                  ]}
                />
                <div className="card-body form">
                  {missing && <Notice>Para cadastrar, falta escolher: {missing}.</Notice>}
                  {bad.length > 0 && !missing && <Notice>As linhas com problema ficam de fora. Só as prontas serão cadastradas.</Notice>}
                  <div>
                    <Button
                      variant="primary"
                      disabled={!!missing || good.length === 0 || (hasWeight && canWeigh && !weighDay)}
                      // Cópia parada: o rebanho muda enquanto grava e não pode reprovar o que acabou de entrar.
                      onClick={() => setJob({ rows: good, bad })}
                    >
                      Cadastrar {plural(good.length, 'animal', 'animais')}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </Card>
        )}

        {job && sheet && (
          <Progress
            sheet={sheet}
            rows={job.rows}
            bad={job.bad}
            weighDay={canWeigh ? weighDay : null}
            onDone={() => { setJob(null); setSheet(null); }}
          />
        )}
      </div>
    </>
  );
}

/**
 * Grava primeiro os cadastros e depois os pesos, cada fila com o seu ponto de
 * parada: tentar de novo continua de onde parou, sem repetir animal.
 */
function Progress({ sheet, rows, bad, weighDay, onDone }: {
  sheet: Sheet;
  rows: Row[];
  bad: Row[];
  weighDay: string | null;
  onDone: () => void;
}) {
  const { user } = useAuth();
  const client = useQueryClient();
  const toWeigh = weighDay ? rows.filter((row) => row.weightKg !== null) : [];
  const work = useRef({ registered: 0, weighed: 0, refused: new Map<string, string>(), weightRefused: new Map<string, string>() });
  const ids = useRef(new Map<string, string>());
  const stopped = useRef(false);
  const busy = useRef(false);
  const [, setTick] = useState(0);
  const [state, setState] = useState<'running' | 'paused' | 'done'>('running');
  const [problem, setProblem] = useState('');

  /**
   * Um pedido por vez, e não `useRecord` com a lista: a fazenda vai no pedido e
   * é lida na hora de sair, então trocar de fazenda no meio mandaria o resto
   * para a outra. Devolve o motivo da recusa; falha de rede sobe como erro.
   */
  const sameFarm = () => (session.property() ?? user.propertyId) === user.propertyId;
  const write = async (fact: Fact): Promise<string | null> => {
    // O mesmo id ao repetir: o que já entrou não entra de novo.
    const key = `${fact.eventType} ${fact.animalId}`;
    const eventId = ids.current.get(key) ?? uuidv7();
    ids.current.set(key, eventId);
    // Conferido sem nenhuma espera antes do envio (outra aba também troca).
    if (!sameFarm()) {
      throw new Error('A fazenda aberta mudou. Volte para a mesma fazenda para continuar.');
    }
    try {
      await recordFact(fact, eventId);
      return null;
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) return error.message;
      throw error;
    }
  };

  const run = async () => {
    if (busy.current) return;
    busy.current = true;
    setState('running');
    setProblem('');
    const done = work.current;
    try {
      while (done.registered < rows.length) {
        if (stopped.current) return;
        const row = rows[done.registered]!;
        const refusal = await write(row.fact);
        if (refusal) done.refused.set(row.animalId, refusal);
        done.registered += 1;
        setTick((tick) => tick + 1);
      }
      const weights = toWeigh.filter((row) => !done.refused.has(row.animalId));
      while (done.weighed < weights.length) {
        if (stopped.current) return;
        const row = weights[done.weighed]!;
        const refusal = await write({
          eventType: 'WEIGHING',
          animalId: row.animalId,
          occurredAt: occurredAt(weighDay!),
          payload: { weightKg: row.weightKg, weightSource: 'MANUAL' },
        });
        if (refusal) done.weightRefused.set(row.animalId, refusal);
        done.weighed += 1;
        setTick((tick) => tick + 1);
      }
      setState('done');
    } catch (error) {
      setProblem(messageOf(error));
      setState('paused');
    } finally {
      busy.current = false;
      // Uma vez só, no fim ou na parada: recarregar a cada animal travaria.
      // Com a fazenda trocada não recarrega: a tela mudaria e o aviso sumiria.
      if (sameFarm()) void client.invalidateQueries();
    }
  };

  useEffect(() => {
    stopped.current = false;
    void run();
    return () => { stopped.current = true; };
    // Só na abertura: repetir é pelo botão.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (state === 'done') return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [state]);

  const { registered, weighed, refused, weightRefused } = work.current;
  const accepted = registered - refused.size;
  const weightsTotal = toWeigh.filter((row) => !refused.has(row.animalId)).length;
  const problems = [...bad, ...rows].flatMap((row) => {
    const reason = row.problems.length ? row.problems.join('. ')
      : refused.get(row.animalId) ??
        (weightRefused.has(row.animalId) ? `Animal cadastrado, só o peso ficou de fora: ${weightRefused.get(row.animalId)}` : undefined);
    return reason ? [{ line: row.line, tag: row.values.tag, cells: row.cells, reason }] : [];
  }).sort((a, b) => a.line - b.line);

  return (
    <Card title={state === 'done' ? 'Pronto' : 'Cadastrando'}>
      <div className="form">
        {state !== 'done' && (
          <>
            <progress className="import-progress" max={rows.length + weightsTotal} value={registered + weighed} aria-label="Andamento" />
            {state === 'running' && <p>Não feche esta tela nem troque de fazenda até terminar.</p>}
          </>
        )}
        <p role="status">
          <strong>{number(accepted)}</strong> de {plural(rows.length, 'animal cadastrado', 'animais cadastrados')}.
          {toWeigh.length > 0 && <> {plural(weighed - weightRefused.size, 'peso gravado', 'pesos gravados')}.</>}
        </p>
        {state === 'paused' && (
          <Notice tone="warn">
            Parou no meio: {problem} O que já entrou continua salvo e nada entra duas vezes.
          </Notice>
        )}
        {problems.length > 0 && (
          <>
            <Notice tone="warn">{plural(problems.length, 'linha ficou com problema', 'linhas ficaram com problema')}.</Notice>
            <DataTable
              rows={problems}
              rowKey={(item) => String(item.line)}
              noun={['linha', 'linhas']}
              columns={[
                { id: 'line', label: 'Linha', numeric: true, render: (item) => item.line },
                { id: 'tag', label: 'Brinco', render: (item) => item.tag || '—' },
                { id: 'reason', wide: true, label: 'Motivo', render: (item) => <div className="import-problem">{item.reason}</div> },
              ]}
            />
          </>
        )}
        <div className="row">
          {state === 'paused' && <Button variant="primary" onClick={() => void run()}>Tentar de novo</Button>}
          {problems.length > 0 && state !== 'running' && (
            <Button icon={Download} onClick={() => saveProblems(sheet, problems)}>Baixar linhas com problema</Button>
          )}
          {state !== 'running' && <Button onClick={onDone}>Trazer outra planilha</Button>}
          {state === 'done' && <Link className="btn" to="/rebanho">Ver os animais</Link>}
        </div>
      </div>
    </Card>
  );
}
