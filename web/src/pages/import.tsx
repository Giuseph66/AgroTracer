import './import.css';

import { useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError, saveBlob, session } from '../lib/api';
import { inHerd } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { date, number, occurredAt, plural, today } from '../lib/format';
import { BREEDS } from '../lib/labels';
import { useAnimals, usePartners } from '../lib/queries';
import { recordFact, type Fact } from '../lib/record';
import { matchSeller, readBook, serialDay, type Book, type Table } from '../lib/spreadsheet';
import type { Animal, Partner } from '../lib/types';
import { uuidv7 } from '../lib/uuid';
import { Badge, Button, Card, Field, messageOf, Notice, PageHead } from '../ui/kit';
import { Picker } from '../ui/picker';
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
  { id: 'seller', label: 'Vendedor', names: ['vendedor', 'nomedovendedor', 'compradode', 'fornecedor'] },
] as const;

type FieldId = (typeof FIELDS)[number]['id'];
type Mapping = Partial<Record<FieldId, number>>;
type BirthType = 'BORN_ON_PROPERTY' | 'PURCHASED' | 'IMPORTED_RECORD';
/** A aba escolhida, com o id que cada linha leva para o cadastro. */
type Sheet = { name: string; excel: boolean; since1904: boolean; header: string[]; lines: { line: number; animalId: string; cells: string[] }[] };
type Row = {
  line: number;
  animalId: string;
  cells: string[];
  values: Record<FieldId, string>;
  problems: string[];
  /** Nascimento entendido (aaaa-mm-dd); nulo quando falta ou não é um dia. */
  birth: string | null;
  fact: Fact;
  weightKg: number | null;
};

const MAX_LINES = 5000;

const plain = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** A aba vira a planilha a conferir. Cada linha ganha o id uma vez só. */
function sheetOf(file: string, book: Book, table: Table): Sheet {
  if (table.lines.length > MAX_LINES) {
    throw new Error(`A planilha tem mais de ${number(MAX_LINES)} linhas. Divida em arquivos menores.`);
  }
  return {
    name: file,
    excel: book.excel,
    since1904: book.since1904,
    header: table.header,
    lines: table.lines.map((item) => ({ ...item, animalId: uuidv7() })),
  };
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

/** `partners` nulo: quem importa não vê os parceiros, e o vendedor fica sem gravar. */
function check(sheet: Sheet, mapping: Mapping, birthType: BirthType | '', herd: Animal[], partners: Partner[] | null): Row[] {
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
    // No Excel a data pode ter ficado sem formato: chega o número do dia (de 1990 para cá).
    const serial = Number(values.birth);
    if (sheet.excel && /^\d{5}$/.test(values.birth)) {
      const day = serialDay(serial, sheet.since1904);
      if (day && day.slice(6) >= '1990') values.birth = day;
    }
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

    // Só animal comprado tem vendedor; a API recusa nos outros.
    const seller = birthType === 'PURCHASED' && partners && values.seller ? matchSeller(values.seller, partners) : null;
    if (seller && 'problem' in seller) problems.push(seller.problem);

    const fact: Fact = {
      eventType: 'REGISTER_ANIMAL',
      animalId,
      payload: {
        speciesCode: 'BOVINE',
        sex,
        birthType: birthType || 'IMPORTED_RECORD',
        ...(seller && 'id' in seller && { sellerPartnerId: seller.id }),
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
    return { line, animalId, cells, values, problems, birth, fact, weightKg };
  });
}

/** Na conferência aparece o que o sistema entendeu; o que não entendeu, como veio. */
const sexName = (text: string) => ({ M: 'Macho', F: 'Fêmea' })[SEXES[plain(text)] as 'M' | 'F'] ?? (text || '—');
const breedName = (text: string) => BREEDS[BREED_CODES.get(plain(text)) ?? ''] ?? (text || '—');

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
  const { user, canRecord, allows, sees } = useAuth();
  const animals = useAnimals();
  const seesPartners = sees('REGISTRY');
  const partners = usePartners(false, seesPartners);
  const withChip = allows('CHIP');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  /** O arquivo aberto, para trocar de aba sem escolher de novo. */
  const [file, setFile] = useState<{ name: string; book: Book; tab: number } | null>(null);
  const [reading, setReading] = useState(false);
  const [mapping, setMapping] = useState<Mapping>({});
  const [birthType, setBirthType] = useState<BirthType | ''>('');
  const [weighDay, setWeighDay] = useState(today);
  const [fileProblem, setFileProblem] = useState('');
  const [onlyBad, setOnlyBad] = useState(false);
  const [job, setJob] = useState<{ rows: Row[]; bad: Row[] } | null>(null);

  const hasSeller = mapping.seller !== undefined;
  // Sem a lista de parceiros não dá para conferir o vendedor: nada entra antes dela.
  const needsPartners = hasSeller && birthType === 'PURCHASED' && seesPartners;
  const waiting = [animals, ...(needsPartners ? [partners] : [])];
  const checking = waiting.some((query) => query.isFetching || !query.data);
  const failed = waiting.find((query) => query.error && !query.isFetching);
  const rows = useMemo(
    () => sheet && animals.data && !(needsPartners && !partners.data)
      // Sem chip no plano a coluna é ignorada: recusar no meio pararia a importação.
      ? check(sheet, withChip ? mapping : { ...mapping, chip: undefined, chip2: undefined }, birthType, animals.data,
        needsPartners ? partners.data! : null) : [],
    [sheet, mapping, birthType, animals.data, withChip, needsPartners, partners.data],
  );
  const good = useMemo(() => rows.filter((row) => row.problems.length === 0), [rows]);
  const bad = useMemo(() => rows.filter((row) => row.problems.length > 0), [rows]);
  const canWeigh = canRecord('WEIGHING');
  const hasWeight = mapping.weight !== undefined;

  /** Só o último arquivo escolhido vale: ler um grande demora mais que um pequeno. */
  const turn = useRef(0);

  const start = () => {
    setFileProblem('');
    setSheet(null);
    setJob(null);
    setOnlyBad(false);
  };
  const choose = (name: string, book: Book, tab: number) => {
    start();
    setFile({ name, book, tab });
    try {
      const next = sheetOf(name, book, book.tables[tab]!);
      setMapping(guess(next.header));
      setSheet(next);
      // A conferência precisa do rebanho e dos parceiros de agora, não do que ficou guardado.
      void animals.refetch();
      if (seesPartners) void partners.refetch();
    } catch (error) {
      setFileProblem(messageOf(error));
    }
  };
  const open = async (chosen: File | undefined) => {
    if (!chosen) return;
    const mine = ++turn.current;
    start();
    setFile(null);
    setReading(true);
    try {
      const book = await readBook(chosen);
      // Abre na aba que tem a coluna do brinco; a primeira costuma ser capa ou resumo.
      const animalsTab = book.tables.findIndex((item) => guess(item.header).tag !== undefined);
      if (mine === turn.current) choose(chosen.name, book, Math.max(0, animalsTab));
    } catch (error) {
      if (mine === turn.current) setFileProblem(messageOf(error));
    } finally {
      if (mine === turn.current) setReading(false);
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
                Use a planilha do Excel (.xlsx) ou um arquivo CSV, com os títulos na primeira linha e um animal por
                linha. Deixe as colunas de brinco, chip e número oficial como texto, para os números não mudarem.
              </p>
              <input
                className="import-file"
                type="file"
                accept=".csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="Arquivo da planilha"
                onChange={(event) => {
                  void open(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              {reading && <p className="soft" role="status">Abrindo o arquivo…</p>}
              {file && file.book.tables.length > 1 && (
                <div className="field">
                  <span>Aba dos animais</span>
                  <Picker
                    label="Aba dos animais"
                    value={String(file.tab)}
                    options={file.book.tables.map((table, index) => ({
                      value: String(index),
                      label: `${table.name} (${plural(table.lines.length, 'linha', 'linhas')})`,
                    }))}
                    onChange={(value) => choose(file.name, file.book, Number(value))}
                  />
                </div>
              )}
              {sheet && <p className="import-name"><strong>{sheet.name}</strong>: {plural(sheet.lines.length, 'linha', 'linhas')}.</p>}
            </div>
          </Card>
        )}

        {!job && sheet && (
          <Card title="2. Diga o que é cada coluna">
            <div className="form">
              {!withChip && (mapping.chip !== undefined || mapping.chip2 !== undefined) && (
                <Notice tone="warn">Seu plano não inclui chip: a coluna do chip não será gravada.</Notice>
              )}
              {hasSeller && !seesPartners && (
                <Notice tone="warn">Seu acesso não inclui os parceiros: o vendedor não será gravado.</Notice>
              )}
              {hasSeller && seesPartners && birthType !== '' && birthType !== 'PURCHASED' && (
                <Notice tone="warn">O vendedor só é gravado quando os animais foram comprados.</Notice>
              )}
              {hasSeller && seesPartners && (birthType === '' || birthType === 'PURCHASED') && (
                <p className="soft">O vendedor precisa estar em <Link to="/parceiros">Parceiros</Link>, com o nome escrito igual.</p>
              )}
              <div className="import-map">
                {FIELDS.filter((field) => withChip || (field.id !== 'chip' && field.id !== 'chip2')).map((field) => {
                  const chosen = mapping[field.id];
                  // O primeiro valor de verdade da coluna, para a pessoa ver se escolheu certo.
                  const sample = chosen === undefined ? '' : sheet.lines.find((item) => item.cells[chosen]?.trim())?.cells[chosen] ?? '';
                  return (
                    <div key={field.id} className="field">
                      <span>{field.label}{(field.id === 'tag' || field.id === 'sex') && ' (precisa ter)'}</span>
                      <Picker
                        label={field.label}
                        value={chosen === undefined ? '' : String(chosen)}
                        options={[
                          { value: '', label: 'Não tem' },
                          ...sheet.header.map((title, index) => ({ value: String(index), label: title || `Coluna ${index + 1}` })),
                        ]}
                        onChange={(value) => setMapping((current) => ({ ...current, [field.id]: value === '' ? undefined : Number(value) }))}
                      />
                      {sample && <small className="break">Na planilha: {sample}</small>}
                    </div>
                  );
                })}
              </div>
              <div className="form-row">
                <div className="field">
                  <span>Como esses animais entraram</span>
                  <Picker
                    label="Como esses animais entraram"
                    value={birthType}
                    options={[
                      { value: '', label: 'Escolha' },
                      { value: 'BORN_ON_PROPERTY', label: 'Nasceram na fazenda' },
                      { value: 'PURCHASED', label: 'Foram comprados' },
                      { value: 'IMPORTED_RECORD', label: 'Registro trazido de fora' },
                    ]}
                    onChange={(value) => setBirthType(value as BirthType | '')}
                  />
                </div>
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
            {checking ? (
              <div className="card-body">
                {failed
                  ? (
                    <div className="form">
                      <Notice tone="warn">{messageOf(failed.error)}</Notice>
                      <div><Button onClick={() => void failed.refetch()}>Tentar de novo</Button></div>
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
                    { id: 'sex', label: 'Sexo', render: (row) => sexName(row.values.sex) },
                    { id: 'breed', label: 'Raça', render: (row) => breedName(row.values.breed) },
                    { id: 'birth', label: 'Nascimento', render: (row) => row.birth ? date(row.birth) : row.values.birth || '—' },
                    { id: 'lot', label: 'Lote', render: (row) => row.values.lot || '—' },
                    { id: 'chip', label: 'Chip', render: (row) => <span className="mono">{[row.values.chip, row.values.chip2].filter(Boolean).join(' ') || '—'}</span> },
                    { id: 'official', label: 'Número oficial', render: (row) => <span className="mono">{row.values.official || '—'}</span> },
                    { id: 'weight', label: 'Peso', render: (row) => row.weightKg !== null && !Number.isNaN(row.weightKg) ? `${row.weightKg.toLocaleString('pt-BR')} kg` : row.values.weight || '—' },
                    ...(hasSeller ? [{ id: 'seller', label: 'Vendedor', render: (row: Row) => row.values.seller || '—' }] : []),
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
            onDone={() => { setJob(null); setSheet(null); setFile(null); }}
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
