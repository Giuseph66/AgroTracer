import { useQuery } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import { useState, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { download, get } from '../lib/api';
import { inHerd } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { date, NONE, number, today } from '../lib/format';
import { words } from '../lib/find';
import { usePageSearch } from '../lib/page-search';
import { PNIB_GROUPS, pnibGroup } from '../lib/pnib';
import { useAnimals, useShipments } from '../lib/queries';
import { inSupport } from '../lib/support';
import type { Animal } from '../lib/types';
import { Bars } from '../ui/charts';
import { Button, Card, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { Picker } from '../ui/picker';
import './reports.css';

/** Imprime só o bloco pedido; sem isso o navegador imprime a página toda. */
function printBlock(block: 'table' | 'official') {
  document.documentElement.dataset.print = block;
  window.addEventListener('afterprint', () => delete document.documentElement.dataset.print, { once: true });
  window.print();
}

export function ReportsPage() {
  const { allows, can, user } = useAuth();
  const animals = useAnimals();
  const exports = can('reports.export');
  // Planilha do servidor não sai em suporte; o relatório na tela e a impressão continuam.
  const sheets = exports && !inSupport(user) && allows('REPORTS');
  return (
    <div className="rep">
      <PageHead title="Relatórios">Veja na tela, imprima ou baixe a planilha.</PageHead>
      <div className="stack">
        {exports
          ? <div className="rep-table"><Report property={user.propertyName} sheets={sheets} /></div>
          : <Notice>Seu acesso não permite gerar relatórios nem baixar arquivos. Peça a quem cuida da fazenda.</Notice>}
        {sheets && <div className="rep-downloads"><Downloads animals={animals} /></div>}
        <div className="rep-official">
          <Card
            title="Identificação oficial (PNIB e SISBOV)"
            action={(
              <span className="actions">
                {sheets && <CsvButton path="/reports/sheets/identification" filename={`identificacao-oficial-${today()}.csv`}>Baixar lista completa</CsvButton>}
                <Button small icon={Printer} disabled={!animals.data?.some(inHerd)} onClick={() => printBlock('official')}>Imprimir situação</Button>
              </span>
            )}
          >
            <Loaded query={animals}>{(list) => <Official animals={list.filter(inHerd)} property={user.propertyName} />}</Loaded>
          </Card>
        </div>
      </div>
    </div>
  );
}

function CsvButton({ path, filename, children }: { path: string; filename: string; children: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fetchFile = async () => {
    setBusy(true);
    setError('');
    try {
      await download(path, filename);
      toast('Arquivo baixado.');
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button small icon={Download} busy={busy} onClick={() => void fetchFile()}>{children}</Button>
      {error && <Notice tone="warn">{error}</Notice>}
    </>
  );
}

type Table = {
  title: string;
  columns: { label: string; kind?: 'number' | 'code' }[];
  rows: string[][];
  summary: { label: string; value: string }[];
  note: string;
  attached?: { title: string; items: string[] };
};

const REPORTS = [
  { id: 'stock', label: 'Rebanho por fase e sexo', dates: 'day', empty: 'Nenhum animal registrado nessa data. Escolha outra data.' },
  { id: 'movements', label: 'Entradas e saídas', dates: 'period', empty: 'Nenhuma entrada ou saída no período. Escolha outras datas.' },
  { id: 'gain', label: 'Ganho de peso por lote', dates: 'period', empty: 'Para calcular, um animal precisa de dois pesos em dias diferentes no período.' },
  { id: 'health', label: 'Vacinas, remédios e exames', dates: 'period', empty: 'Nenhum registro de sanidade no período. Escolha outras datas.' },
  { id: 'withdrawal', label: 'Animais em carência', dates: 'none', empty: 'Nenhum animal em carência hoje.' },
  { id: 'brucellosis', label: 'Comprovante da brucelose', dates: 'semester', empty: 'Nenhuma vacina contra brucelose registrada neste semestre. Veja se o produto está marcado como contra brucelose em Vacinas e remédios.' },
  { id: 'packer', label: 'Folha para o frigorífico', dates: 'group', empty: 'Este embarque ainda não tem animais. Escolha os animais na pasta dele.' },
] as const;

const daysAgo = (days: number) => new Date(Date.parse(today()) - days * 86_400_000).toISOString().slice(0, 10);

/** O semestre do próximo 10/07 ou 10/01, como a API escolhe, e os três anteriores. */
function semesters(): { value: string; label: string }[] {
  const year = Number(today().slice(0, 4));
  const monthDay = today().slice(5);
  const last = monthDay <= '01-10' ? year * 2 - 1 : monthDay <= '07-10' ? year * 2 : year * 2 + 1;
  return [0, 1, 2, 3].map((back) => {
    const [y, half] = [Math.floor((last - back) / 2), (last - back) % 2 + 1];
    return { value: `${y}-${half}`, label: `${half}º semestre de ${y}` };
  });
}

function Report({ property, sheets }: { property: string; sheets: boolean }) {
  const { sees } = useAuth();
  const [address, setAddress] = useSearchParams();
  // O relatório escolhido fica no endereço: o aviso e o calendário abrem direto nele.
  const id = REPORTS.find((item) => item.id === address.get('relatorio'))?.id ?? REPORTS[0].id;
  const setId = (next: string) => setAddress({ relatorio: next }, { replace: true });
  const lot = address.get('lote') ?? '';
  const shipment = address.get('embarque') ?? '';
  const group: Record<string, string> = shipment ? { shipment } : lot ? { lot } : {};
  const [semester, setSemester] = useState(() => semesters()[0]!.value);
  const [from, setFrom] = useState(() => daysAgo(29));
  const [to, setTo] = useState(today);
  const [day, setDay] = useState(today);
  const chosen = REPORTS.find((item) => item.id === id)!;
  const params: Record<string, string> = chosen.dates === 'period' ? { from, to }
    : chosen.dates === 'day' ? { date: day } : chosen.dates === 'semester' ? { semester } : chosen.dates === 'group' ? group : {};
  // A folha espera a pessoa dizer de qual lote ou embarque é.
  const waiting = chosen.dates === 'group' && !lot && !shipment;
  const search = new URLSearchParams(params).toString();
  const query = useQuery({
    queryKey: ['reports', id, search],
    queryFn: async () => (await get<{ data: Table }>(`/reports/tables/${id}?${search}`)).data,
    enabled: !waiting,
  });
  const rows = query.data?.rows.length ?? 0;

  return (
    <Card
      title="Relatórios da fazenda"
      flush
      action={(
        <span className="actions">
          {rows > 0 && sheets && <CsvButton path={`/reports/sheets/${id}?${search}`} filename={`${chosen.label.toLowerCase().replace(/[^a-zà-ú]+/g, '-')}-${today()}.csv`}>Baixar planilha</CsvButton>}
          <Button small icon={Printer} disabled={rows === 0} onClick={() => printBlock('table')}>Imprimir relatório</Button>
        </span>
      )}
    >
      <div className="filters">
        <div className="field grow">
          <span>Qual relatório</span>
          <Picker label="Qual relatório" value={id} onChange={setId} options={REPORTS.filter((item) => !['health', 'brucellosis'].includes(item.id) || sees('HEALTH')).map((item) => ({ value: item.id, label: item.label }))} />
        </div>
        {chosen.dates === 'semester' && (
          <div className="field">
            <span>Semestre</span>
            <Picker label="Semestre" value={semester} onChange={setSemester} options={semesters()} />
          </div>
        )}
        {chosen.dates === 'period' && (
          <>
            <Field label="De"><input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} /></Field>
            <Field label="Até"><input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} /></Field>
          </>
        )}
        {chosen.dates === 'day' && (
          <Field label="Na data"><input type="date" value={day} max={today()} onChange={(event) => setDay(event.target.value)} /></Field>
        )}
        {chosen.dates === 'group' && (
          <GroupPicker
            value={shipment ? `embarque:${shipment}` : lot ? `lote:${lot}` : ''}
            onChange={(next) => {
              const [kind, ...rest] = next.split(':');
              setAddress({ relatorio: id, [kind!]: rest.join(':') }, { replace: true });
            }}
          />
        )}
      </div>
      {waiting
        ? <Empty title="Escolha o lote ou o embarque">A folha sai com idade, carência, GTA e documentos.</Empty>
        : <Loaded query={query}>{(table) => <Result table={table} property={property} empty={chosen.empty} />}</Loaded>}
      {chosen.id === 'brucellosis' && (
        <p className="rep-note rep-screen soft small">
          <Link to="/rebanho?situacao=bezerra-sem-brucelose">Ver as bezerras sem vacina</Link>
        </p>
      )}
    </Card>
  );
}

function GroupPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { user, sees } = useAuth();
  const animals = useAnimals().data ?? [];
  const shipments = useShipments().data ?? [];
  const lots = [...new Set(animals.filter(inHerd).flatMap((animal) => animal.herdLot?.trim() || []))]
    .filter((name) => name !== 'Sem lote')
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  const trips = !sees('SHIPMENTS') ? [] : shipments.filter((item) =>
    item.originPropertyId === user.propertyId && item.status !== 'CANCELLED' && item.animalCount > 0);
  return (
    <div className="field grow">
      <span>Lote ou embarque</span>
      <Picker
        label="Lote ou embarque" value={value} onChange={onChange}
        options={[
          ...(value ? [] : [{ value: '', label: 'Escolha' }]),
          ...lots.map((name) => ({ value: `lote:${name}`, label: `Lote ${name}` })),
          ...trips.map((item) => ({
            value: `embarque:${item.shipmentId}`,
            label: `Embarque para ${item.destinationName ?? 'destino não escolhido'}, ${item.dispatchedAt ? date(item.dispatchedAt) : 'em preparo'}`,
          })),
        ]}
      />
    </div>
  );
}

const rowText = (row: string[]) => row.join(' ');
const pendingText = (animal: Animal) => words(
  animalLabel(animal), animal.officialAnimalId, animal.rfidCode, animal.sex === 'F' ? 'Fêmea' : 'Macho', date(animal.birthDate),
);

function Result({ table, property, empty }: { table: Table; property: string; empty: string }) {
  const { rows, query } = usePageSearch(table.rows, rowText);
  // A busca só esconde na tela: o impresso é o relatório inteiro.
  const found = useMemo(() => new Set(rows), [rows]);
  return (
    <>
      <div className="rep-head">
        <h3>{table.title}</h3>
        <p className="soft small">{property}. Gerado em {date(today())}.</p>
      </div>
      {table.summary.length > 0 && (
        <dl className="rep-summary">
          {table.summary.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
        </dl>
      )}
      {query && table.rows.length > 0 && (
        <p className="rep-note soft small">
          {rows.length === 0 ? `Nada com “${query}” neste relatório.` : `Mostrando ${number(rows.length)} de ${number(table.rows.length)} linhas, com “${query}”.`}
        </p>
      )}
      {table.rows.length === 0 ? <Empty title="Nada para mostrar">{empty}</Empty> : (
        // Todas as linhas na tela: o que se imprime é o relatório inteiro.
        <div className="table-wrap rep-scroll">
          <table>
            <thead>
              <tr>{table.columns.map((column) => <th key={column.label} className={column.kind === 'number' ? 'num' : ''}>{column.label}</th>)}</tr>
            </thead>
            <tbody>
              {table.rows.map((row, index) => (
                <tr key={index} className={found.has(row) ? '' : 'rep-hidden'}>
                  {row.map((cell, at) => (
                    <td key={at} className={table.columns[at]?.kind === 'number' ? 'num' : ''}>{cell || NONE}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {table.attached && (
        <div className="rep-note">
          <h3>{table.attached.title}</h3>
          <ul>{table.attached.items.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>
      )}
      {table.note && <p className="rep-note soft small">{table.note}</p>}
    </>
  );
}

const animalLabel = (animal: Animal) => animal.visualTagNumber
  ? `Brinco ${animal.visualTagNumber}`
  : animal.rfidCode ? `Chip ${animal.rfidCode}`
    : animal.officialAnimalId ? `Oficial ${animal.officialAnimalId}` : 'Animal sem identificação';

function Downloads({ animals }: { animals: ReturnType<typeof useAnimals> }) {
  const toast = useToast();
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const fetchFile = async (path: string, filename: string) => {
    setBusy(path);
    setError('');
    try {
      await download(path, filename);
      toast('Arquivo baixado.');
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy('');
    }
  };

  const animal = animals.data?.find((item) => item.animalId === chosen);
  const dossier = (extension: 'pdf' | 'json') => {
    const id = (animal!.visualTagNumber ?? animal!.animalId).replace(/[^\w-]+/g, '-');
    void fetchFile(`/reports/animals/${animal!.animalId}.${extension}`, `dossie-${id}.${extension}`);
  };

  return (
    <div className="stack">
      {error && <Notice tone="warn">{error}</Notice>}
      <div className="grid-2">
        <Card title="Planilha do rebanho">
          <div className="form">
            <p className="soft">Um animal por linha: brinco, chip, número oficial, peso, pasto e carência.</p>
            <div className="row">
              <Button variant="primary" icon={Download} busy={busy === '/reports/animals.csv'} onClick={() => void fetchFile('/reports/animals.csv', `rebanho-${today()}.csv`)}>
                Baixar rebanho
              </Button>
            </div>
          </div>
        </Card>
        <Card title="Dossiê de um animal">
          <Loaded query={animals}>{(list) => list.length === 0
            ? <Empty title="Nenhum animal cadastrado">Quando o campo cadastrar um animal, escolha o brinco aqui.</Empty>
            : (
              <div className="form">
                <p className="soft">Os dados do animal e os registros dele, com o código de cada um. O arquivo diz o que tem prova na rede e o que foi só simulação.</p>
                <Field label="Animal">
                  <select value={chosen} onChange={(event) => setChosen(event.target.value)}>
                    <option value="">Escolha pelo brinco</option>
                    {[...list]
                      .sort((a, b) => animalLabel(a).localeCompare(animalLabel(b), 'pt-BR', { numeric: true }))
                      .map((item) => <option key={item.animalId} value={item.animalId}>{animalLabel(item)}</option>)}
                  </select>
                </Field>
                <div className="row">
                  <Button variant="primary" icon={Download} disabled={!animal} busy={busy.endsWith('.pdf')} onClick={() => dossier('pdf')}>Baixar PDF</Button>
                  <Button icon={Download} disabled={!animal} busy={busy.endsWith('.json')} onClick={() => dossier('json')}>Baixar para outro sistema</Button>
                </div>
              </div>
            )}
          </Loaded>
        </Card>
      </div>
    </div>
  );
}

const VALID_OFFICIAL = /^076\d{12}$/;

function Official({ animals, property }: { animals: Animal[]; property: string }) {
  const [all, setAll] = useState(false);
  const total = animals.length;
  const pending = useMemo(() => animals
    .filter((animal) => !VALID_OFFICIAL.test(animal.officialAnimalId ?? ''))
    // Quem tem o prazo mais perto vem primeiro.
    .sort((a, b) => pnibGroup(a).deadline.localeCompare(pnibGroup(b).deadline)
      || animalLabel(a).localeCompare(animalLabel(b), 'pt-BR', { numeric: true })), [animals]);
  const { rows: found, query } = usePageSearch(pending, pendingText);
  if (total === 0) return <Empty title="Nenhum animal no rebanho">Cadastre os animais no campo para ver a situação.</Empty>;
  const valid = animals.filter((animal) => VALID_OFFICIAL.test(animal.officialAnimalId ?? '')).length;
  const chip = animals.filter((animal) => animal.rfidCode).length;
  // Arredonda para baixo: 100% só quando não falta nenhum.
  const row = (text: string, value: number) => ({ label: `${text} (${number(Math.floor((value / total) * 100))}%)`, value });
  return (
    <div className="stack">
      <p className="soft small">{property}, em {date(today())}.</p>
      <Bars rows={[
        row('No rebanho', total),
        row('Com número oficial válido', valid),
        row('Sem número oficial válido', pending.length),
        row('Com chip', chip),
      ]} />
      <h3>Prazos do PNIB</h3>
      <p>A identificação individual começa em {date('2027-01-01')}, em etapas.</p>
      <dl className="rep-summary rep-pnib">
        {PNIB_GROUPS.map((group) => (
          <div key={group.id}>
            <dt>{group.label}, até {date(group.deadline)}</dt>
            <dd>{number(pending.filter((animal) => pnibGroup(animal) === group).length)} sem número</dd>
          </div>
        ))}
      </dl>
      <p className="soft small">
        O primeiro grupo é o dos animais de programa sanitário. O sistema só reconhece a vacina de brucelose
        registrada: se o animal está em outro programa, o prazo dele também pode ser 2029. Confirme no órgão.
      </p>
      <p>
        O número oficial válido começa com 076 e tem 15 algarismos. O sistema não envia nada ao governo:
        baixe a lista e leve à certificadora ou ao órgão de defesa agropecuária. Os prazos mudam de um estado
        para outro, confirme no órgão do seu estado.
      </p>
      {pending.length === 0 ? <Notice tone="ok">Todos os animais têm número oficial válido.</Notice> : (
        <>
          <h3>Quem falta ({number(pending.length)})</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Animal</th><th>Prazo</th><th>Situação</th><th>Chip</th><th>Sexo</th><th>Nascimento</th></tr></thead>
              <tbody>
                {pending.map((animal, index) => (
                  <tr key={animal.animalId} className={query ? found.includes(animal) ? '' : 'rep-hidden' : !all && index >= 10 ? 'rep-more' : ''}>
                    <td data-label="Animal"><div><Link to={`/rebanho/${animal.animalId}`}>{animalLabel(animal)}</Link></div></td>
                    <td data-label="Prazo"><div>{date(pnibGroup(animal).deadline)}</div></td>
                    <td data-label="Situação"><div>{animal.officialAnimalId ? `Fora do padrão: ${animal.officialAnimalId}` : 'Falta'}</div></td>
                    <td data-label="Chip" className="mono"><div>{animal.rfidCode ?? NONE}</div></td>
                    <td data-label="Sexo"><div>{animal.sex === 'F' ? 'Fêmea' : 'Macho'}</div></td>
                    <td data-label="Nascimento"><div>{date(animal.birthDate)}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {query && found.length === 0 && <p className="soft">Nada com “{query}” nesta lista.</p>}
          {!query && pending.length > 10 && (
            <div className="row">
              <Button small onClick={() => setAll(!all)}>{all ? 'Mostrar menos' : `Mostrar os ${number(pending.length)}`}</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
