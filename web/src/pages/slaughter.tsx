import { Boxes, Drumstick, Printer, QrCode as QrIcon, Scale } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { date, kg, NONE, number, occurredAt, plural, today } from '../lib/format';
import { BREEDS, label, PURPOSES } from '../lib/labels';
import { useList } from '../lib/queries';
import { useRecord, type Fact } from '../lib/record';
import { uuidv7 } from '../lib/uuid';
import { DocumentField } from '../ui/documents';
import { Bars, ChartCard, Columns } from '../ui/charts';
import { Badge, Button, Card, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { PrintBrand } from '../ui/print-brand';
import { QrCode } from '../ui/qr';
import { DataTable } from '../ui/table';

import { ARROBA_KG, byMonth, groupBy, previous, rangeOf, summarize, within, type Kill, type Summary } from './slaughter.data';
import './slaughter.css';

type AnimalRow = { animalId: string; visualTagNumber: string | null; sex: 'M' | 'F'; breedCode: string | null };
type Waiting = AnimalRow & {
  partnerName: string | null;
  purpose: string;
  arrivedOn: string | null;
  atPlant: boolean;
  quarantined: boolean;
  inWithdrawal: boolean;
};
type Slaughtered = AnimalRow & {
  slaughterDate: string;
  lastWeightKg: number | null;
  lastWeightOn: string | null;
  carcassId: string | null;
  carcassWeightKg: number | null;
  typification: string | null;
  condemnedKg: number | null;
  condemnationReason: string | null;
  inspectionCode: string | null;
  plantName: string | null;
  herdLot: string | null;
};
type Carcass = { id: string; visualTagNumber: string | null; weightKg: number; group: string; groupInputKg: number; groupOutputKg: number };
type Lot = {
  publicCode: string;
  lotId: string;
  cutName: string;
  outputWeightKg: number;
  packagingDate: string;
  expiryDate: string | null;
  plantName: string | null;
  carcassIds: string[];
};
type Overview = { waiting: Waiting[]; slaughtered: Slaughtered[]; carcasses: Carcass[]; cutLots: Lot[] };

const animalText = (animal: AnimalRow) =>
  [animal.sex === 'F' ? 'Fêmea' : 'Macho', animal.breedCode && label(BREEDS, animal.breedCode)].filter(Boolean).join(', ');
const where = (animal: Waiting) => animal.atPlant
  ? 'Chegou nesta planta'
  : `${animal.partnerName} (${label(PURPOSES, animal.purpose).toLowerCase()})`;
const tagCell = (animal: AnimalRow) => (
  <Link to={`/rebanho/${animal.animalId}`} aria-label={`Abrir ficha do brinco ${animal.visualTagNumber ?? 'sem número'}`}>
    <EarTag number={animal.visualTagNumber} size={38} />
  </Link>
);
const weight = (value: number) => kg(value, value % 1 ? 1 : 0);

type Open = { kind: 'slaughter' | 'lot' } | { kind: 'detail'; animal: Slaughtered } | { kind: 'carcass'; animal: Slaughtered } | { kind: 'label'; lot: Lot };

export function SlaughterPage() {
  const { canRecord } = useAuth();
  const query = useList<Overview>(['slaughter'], '/slaughter');
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const data = query.data;
  const free = data?.carcasses.some((carcass) => carcass.groupInputKg - carcass.groupOutputKg > 0);

  return (
    <>
      <PageHead
        title="Abate"
        actions={data && data.waiting.length > 0 && canRecord('SLAUGHTER') && (
          <Button variant="primary" icon={Drumstick} onClick={() => setOpen({ kind: 'slaughter' })}>Registrar abate</Button>
        )}
      >
        Informe o abate e a carcaça do gado que foi entregue.
      </PageHead>
      <Loaded query={query}>
        {({ waiting, slaughtered, carcasses, cutLots }) => (
          <div className="stack">
            {slaughtered.length === 0
              ? (
                <Card>
                  <Empty title="Nenhum abate informado">
                    {waiting.length > 0
                      ? 'Registre o abate do gado que está esperando. O painel aparece aqui.'
                      : 'O gado aparece para registrar o abate quando o frigorífico recebe o embarque.'}
                  </Empty>
                </Card>
              )
              : <Panel rows={slaughtered} onOpen={(animal) => setOpen({ kind: 'detail', animal })} />}

            {waiting.length > 0 && (
              <Card title="Esperando informação de abate" flush>
                  <div><DataTable
                    rows={waiting}
                    rowKey={(animal) => animal.animalId}
                    noun={['animal', 'animais']}
                    columns={[
                      { id: 'tag', label: 'Brinco', sort: (a) => a.visualTagNumber, render: tagCell },
                      { id: 'where', label: 'Onde está', render: (a) => <>{where(a)}<div className="soft small">{animalText(a)}</div></> },
                      {
                        id: 'since',
                        label: 'Chegou em',
                        sort: (a) => a.arrivedOn,
                        render: (a) => (
                          <>
                            {date(a.arrivedOn)}
                            {(a.quarantined || a.inWithdrawal) && <div><Badge tone="warn">{a.quarantined ? 'Em quarentena' : 'Em carência'}</Badge></div>}
                          </>
                        ),
                      },
                    ]}
                  /></div>
              </Card>
            )}

            {(canRecord('CUT_LOT_CREATED') || cutLots.length > 0) && (
              <Card
                title="Lotes de cortes"
                flush
                action={canRecord('CUT_LOT_CREATED') && free && <Button icon={Boxes} onClick={() => setOpen({ kind: 'lot' })}>Montar lote de cortes</Button>}
              >
                {cutLots.length === 0
                  ? <Empty title="Nenhum lote montado">{carcasses.length === 0 ? 'Informe a carcaça de um animal para montar o primeiro lote.' : 'Monte o primeiro lote para gerar o código da embalagem.'}</Empty>
                  : (
                    <div><DataTable
                      rows={cutLots}
                      rowKey={(lot) => lot.lotId}
                      noun={['lote', 'lotes']}
                      columns={[
                        {
                          id: 'cut',
                          label: 'Corte',
                          render: (lot) => (
                            <>
                              <strong>{lot.cutName}</strong>
                              <div className="soft small">{plural(lot.carcassIds.length, 'carcaça', 'carcaças')}</div>
                            </>
                          ),
                        },
                        { id: 'weight', label: 'Peso', numeric: true, render: (lot) => weight(lot.outputWeightKg) },
                        { id: 'packed', label: 'Embalado', sort: (lot) => lot.packagingDate, render: (lot) => date(lot.packagingDate) },
                        { id: 'label', label: 'Etiqueta', render: (lot) => <Button small icon={QrIcon} onClick={() => setOpen({ kind: 'label', lot })}>Ver etiqueta</Button> },
                      ]}
                    /></div>
                  )}
              </Card>
            )}
          </div>
        )}
      </Loaded>
      {open?.kind === 'slaughter' && data && <SlaughterDialog waiting={data.waiting} onClose={close} />}
      {open?.kind === 'detail' && data && (
        <DetailDialog
          animal={open.animal}
          lots={data.cutLots.filter((lot) => open.animal.carcassId && lot.carcassIds.includes(open.animal.carcassId))}
          onCarcass={canRecord('CARCASS_CREATED') ? () => setOpen({ kind: 'carcass', animal: open.animal }) : undefined}
          onClose={close}
        />
      )}
      {open?.kind === 'carcass' && <CarcassDialog animal={open.animal} onClose={close} />}
      {open?.kind === 'lot' && data && <LotDialog carcasses={data.carcasses} onClose={close} />}
      {open?.kind === 'label' && <LabelDialog lot={open.lot} onClose={close} />}
    </>
  );
}

const PERIODS = [['30', 'Últimos 30 dias'], ['90', 'Últimos 90 dias'], ['365', 'Últimos 12 meses'], ['tudo', 'Tudo'], ['datas', 'Escolher datas']] as const;
const STATES = [['', 'Todas'], ['sem-carcaca', 'Falta a carcaça'], ['com-carcaca', 'Com carcaça'], ['condenacao', 'Com condenação']] as const;
const NO_PLANT = 'Não informado';
const NO_LOT = 'Sem lote';

const plantOf = (row: Kill) => row.plantName ?? NO_PLANT;
const lotOf = (row: Kill) => row.herdLot ?? NO_LOT;
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthName = (month: string) => `${MONTHS[Number(month.slice(5)) - 1]}/${month.slice(2, 4)}`;
const show = (value: number | null, digits = 0, unit = '') => value === null ? NONE : `${number(value, digits)}${unit}`;

/** O quanto mudou desde o período anterior. Sem número dos dois lados não há comparação. */
function Change({ now, before, digits = 0, unit = '' }: { now: number | null; before: number | null | undefined; digits?: number; unit?: string }) {
  if (before === undefined || before === null || now === null) return null;
  const difference = Number((now - before).toFixed(digits));
  return (
    <small className="soft slaughter-change">
      {difference === 0 ? 'igual ao anterior' : `${difference > 0 ? '▲' : '▼'} ${number(Math.abs(difference), digits)}${unit}`}
      {` (antes ${number(before, digits)}${unit})`}
    </small>
  );
}

function Panel({ rows, onOpen }: { rows: Slaughtered[]; onOpen: (row: Slaughtered) => void }) {
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? '';
  const setParam = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  const period = PERIODS.some(([id]) => id === get('periodo')) ? get('periodo') : '365';
  const plant = get('frigorifico');
  const lot = get('lote');
  const state = get('situacao');
  const range = rangeOf(period, get('de'), get('ate'), today());
  const before = previous(range);
  const chosen = rows.filter((row) =>
    (!plant || plantOf(row) === plant) && (!lot || lotOf(row) === lot) &&
    (state !== 'sem-carcaca' || row.carcassWeightKg === null) &&
    (state !== 'com-carcaca' || row.carcassWeightKg !== null) &&
    (state !== 'condenacao' || row.condemnedKg !== null));
  const shown = chosen.filter((row) => within(row.slaughterDate, range));
  const total = summarize(shown);
  const last: Summary | undefined = before ? summarize(chosen.filter((row) => within(row.slaughterDate, before))) : undefined;
  // Período anterior sem nenhum abate: não há o que comparar.
  const was = <K extends keyof Summary>(key: K) => (last && (last.head === 0 ? null : last[key])) as number | null | undefined;
  const months = byMonth(shown);
  const plants = groupBy(shown, plantOf);
  const lots = groupBy(shown, lotOf);
  const options = (of: (row: Kill) => string) => [...new Set(rows.map(of))].sort();
  const missing = total.head - total.carcassHead;

  const note = (group: Summary) => [
    group.arrobas !== null && `${number(group.arrobas, 1)} @`,
    group.yield !== null && `rendimento ${number(group.yield, 1)}%`,
  ].filter(Boolean).join(', ');
  const numbers = (head: string, groups: (Summary & { name: string })[]) => ({
    head: [head, 'Cabeças', 'Arrobas', 'Rendimento'],
    rows: groups.map((group) => [group.name, group.head, show(group.arrobas, 1), show(group.yield, 1, '%')]),
  });

  return (
    <>
      <Card flush>
        <div className="filters">
          <Field label="Período">
            <select value={period} onChange={(event) => setParam('periodo', event.target.value)}>
              {PERIODS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
          {period === 'datas' && (
            <>
              <Field label="De"><input type="date" value={get('de')} max={get('ate') || today()} onChange={(event) => setParam('de', event.target.value)} /></Field>
              <Field label="Até"><input type="date" value={get('ate')} min={get('de')} onChange={(event) => setParam('ate', event.target.value)} /></Field>
            </>
          )}
          <Field label="Frigorífico">
            <select value={plant} onChange={(event) => setParam('frigorifico', event.target.value)}>
              <option value="">Todos</option>
              {options(plantOf).map((name) => <option key={name}>{name}</option>)}
            </select>
          </Field>
          <Field label="Lote do gado">
            <select value={lot} onChange={(event) => setParam('lote', event.target.value)}>
              <option value="">Todos</option>
              {options(lotOf).map((name) => <option key={name}>{name}</option>)}
            </select>
          </Field>
          <Field label="Situação">
            <select value={state} onChange={(event) => setParam('situacao', event.target.value)}>
              {STATES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
        </div>
        <div className="stats">
          <div className="stat"><span>Cabeças</span><strong>{number(total.head)}</strong><Change now={total.head} before={was('head')} /></div>
          <div className="stat">
            <span>Peso vivo</span><strong>{show(total.live, 0)}{total.live !== null && <small> kg</small>}</strong>
            <small className="soft">de {number(total.liveHead)} com pesagem</small>
            <Change now={total.live} before={was('live')} unit=" kg" />
          </div>
          <div className="stat">
            <span>Peso de carcaça</span><strong>{show(total.carcass, 0)}{total.carcass !== null && <small> kg</small>}</strong>
            <small className="soft">de {number(total.carcassHead)} com carcaça</small>
            <Change now={total.carcass} before={was('carcass')} unit=" kg" />
          </div>
          <div className="stat">
            <span>Rendimento</span><strong>{show(total.yield, 1, '%')}</strong>
            <small className="soft">calculado em {number(total.yieldHead)} de {number(total.head)}</small>
            <Change now={total.yield} before={was('yield')} digits={1} unit="%" />
          </div>
          <div className="stat">
            <span>Arrobas</span><strong>{show(total.arrobas, 1)}{total.arrobas !== null && <small> @</small>}</strong>
            <small className="soft">carcaça ÷ {ARROBA_KG} kg</small>
            <Change now={total.arrobas} before={was('arrobas')} digits={1} unit=" @" />
          </div>
          <div className="stat">
            <span>Condenado</span><strong>{show(total.condemned, 1)}{total.condemned !== null && <small> kg</small>}</strong>
            <small className="soft">
              {total.condemned === null ? 'Anote ao informar a carcaça' : `anotado em ${plural(total.condemnedHead, 'carcaça', 'carcaças')}`}
            </small>
            <Change now={total.condemned} before={was('condemned')} digits={1} unit=" kg" />
          </div>
        </div>
        {before && (
          <p className="soft small slaughter-note">
            {last!.head === 0 ? 'Não há abate registrado' : 'Comparado com'}
            {last!.head === 0 ? ' de ' : ' '}{date(before.from)} a {date(before.to)}{last!.head === 0 ? ', então não há comparação.' : '.'}
          </p>
        )}
        {missing > 0 && <p className="soft small slaughter-note">Falta informar a carcaça de {plural(missing, 'animal', 'animais')}. Sem ela não há rendimento nem arroba.</p>}
      </Card>

      {shown.length > 0 && (
        <div className="slaughter-charts">
          <ChartCard question="Quantos abates por mês?" size="full" numbers={{ head: ['Mês', 'Cabeças', 'Arrobas', 'Rendimento'], rows: months.map((m) => [monthName(m.month), m.head, show(m.arrobas, 1), show(m.yield, 1, '%')]) }}>
            <Columns
              labels={months.map((m) => monthName(m.month))}
              series={[{ name: 'Cabeças', color: 'var(--sage)', values: months.map((m) => m.head) }]}
              unit="cabeças"
              summary={`${number(total.head)} cabeças abatidas em ${plural(months.length, 'mês', 'meses')}`}
              height={200}
            />
          </ChartCard>
          <ChartCard question="Para qual frigorífico?" numbers={numbers('Frigorífico', plants)}>
            <Bars rows={plants.map((g) => ({ label: g.name, value: g.head, note: note(g) }))} />
          </ChartCard>
          <ChartCard question="De qual lote do gado?" numbers={numbers('Lote', lots)}>
            <Bars rows={lots.map((g) => ({ label: g.name, value: g.head, note: note(g) }))} />
          </ChartCard>
        </div>
      )}

      <Card title="Animais abatidos" flush>
        {shown.length === 0
          ? <Empty title="Nenhum abate com esses filtros" action={<Button onClick={() => setParams({ periodo: 'tudo' }, { replace: true })}>Ver todos os abates</Button>} />
          : (
            <div><DataTable
              rows={shown}
              rowKey={(animal) => animal.animalId}
              noun={['animal', 'animais']}
              onOpen={onOpen}
              columns={[
                { id: 'tag', label: 'Brinco', sort: (a) => a.visualTagNumber, render: (a) => <EarTag number={a.visualTagNumber} size={38} /> },
                { id: 'day', label: 'Abate', sort: (a) => a.slaughterDate, search: (a) => date(a.slaughterDate), render: (a) => date(a.slaughterDate) },
                { id: 'plant', label: 'Frigorífico', sort: (a) => a.plantName, search: (a) => plantOf(a), render: (a) => plantOf(a) },
                { id: 'lot', label: 'Lote', sort: (a) => a.herdLot, search: (a) => lotOf(a), render: (a) => lotOf(a) },
                {
                  id: 'carcass', label: 'Carcaça', numeric: true, sort: (a) => a.carcassWeightKg,
                  render: (a) => a.carcassWeightKg !== null ? weight(a.carcassWeightKg) : <Badge tone="tag">Falta informar</Badge>,
                },
                {
                  id: 'yield', label: 'Rendimento', numeric: true,
                  sort: (a) => summarize([a]).yield,
                  render: (a) => show(summarize([a]).yield, 1, '%'),
                },
              ]}
            /></div>
          )}
      </Card>
    </>
  );
}

function DetailDialog({ animal, lots, onCarcass, onClose }: { animal: Slaughtered; lots: Lot[]; onCarcass?: () => void; onClose: () => void }) {
  const one = summarize([animal]);
  const facts: [string, ReactNode][] = [
    ['Dia do abate', date(animal.slaughterDate)],
    ['Animal', animalText(animal)],
    ['Frigorífico', plantOf(animal)],
    ['Lote do gado', lotOf(animal)],
    ['Inspeção', animal.inspectionCode ?? NONE],
    ['Peso vivo', animal.lastWeightKg === null ? 'Sem pesagem antes do abate' : `${weight(animal.lastWeightKg)}, pesado em ${date(animal.lastWeightOn)}`],
    ['Carcaça', animal.carcassWeightKg === null ? 'Falta informar' : weight(animal.carcassWeightKg)],
    ['Rendimento', show(one.yield, 1, '%')],
    ['Arrobas', show(one.arrobas, 1, ' @')],
    ['Classificação', animal.typification ?? NONE],
    ['Condenação', animal.condemnedKg === null ? NONE : `${weight(animal.condemnedKg)}: ${animal.condemnationReason ?? ''}`],
    ['Lotes de cortes', lots.length ? lots.map((lot) => `${lot.cutName} (${weight(lot.outputWeightKg)})`).join(', ') : NONE],
  ];
  return (
    <Dialog
      title={animal.visualTagNumber ? `Abate do brinco ${animal.visualTagNumber}` : 'Abate'}
      onClose={onClose}
      footer={(
        <>
          <Link className="btn" to={`/rebanho/${animal.animalId}`}>Abrir a ficha</Link>
          {animal.carcassWeightKg === null && onCarcass && <Button variant="primary" icon={Scale} onClick={onCarcass}>Informar carcaça</Button>}
        </>
      )}
    >
      <dl className="facts slaughter-facts">
        {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
    </Dialog>
  );
}

function footer(action: string, busy: boolean, onClose: () => void) {
  return (
    <>
      <Button onClick={onClose} disabled={busy}>Cancelar</Button>
      <Button type="submit" variant="primary" busy={busy}>{action}</Button>
    </>
  );
}

function Pick({ title, items, selected, onChange }: {
  title: string;
  items: { id: string; tag: string | null; main: string; note: ReactNode }[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  };
  const all = items.every((item) => selected.has(item.id));
  return (
    <div className="field">
      <span>{title} ({plural(selected.size, 'escolhido', 'escolhidos')})</span>
      <div className="slaughter-pick">
        {items.map((item) => (
          <label key={item.id}>
            <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
            <EarTag number={item.tag} size={34} />
            <div>{item.main}<small>{item.note}</small></div>
          </label>
        ))}
      </div>
      {items.length > 1 && (
        <div className="row">
          <Button small onClick={() => onChange(new Set(all ? [] : items.map((item) => item.id)))}>{all ? 'Desmarcar todos' : 'Marcar todos'}</Button>
        </div>
      )}
    </div>
  );
}

function SlaughterDialog({ waiting, onClose }: { waiting: Waiting[]; onClose: () => void }) {
  const toast = useToast();
  const record = useRecord();
  const [selected, setSelected] = useState(() => new Set(waiting.length === 1 ? [waiting[0]!.animalId] : []));
  const [day, setDay] = useState(today);
  const [inspection, setInspection] = useState('');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [problem, setProblem] = useState('');

  const submit = () => {
    if (record.isPending) return;
    const chosen = waiting.filter((animal) => selected.has(animal.animalId));
    const early = chosen.find((animal) => animal.arrivedOn && day < animal.arrivedOn);
    const missing = chosen.length === 0 ? 'Escolha ao menos um animal.'
      : early ? `O abate não pode ser antes da chegada, em ${date(early.arrivedOn)}.`
      : '';
    setProblem(missing);
    if (missing) return;
    const facts: Fact[] = chosen.map((animal) => ({
      eventType: 'SLAUGHTER',
      animalId: animal.animalId,
      occurredAt: occurredAt(day),
      payload: {
        slaughterDate: day,
        ...(inspection.trim() && { inspectionCode: inspection.trim() }),
        ...(documentId && { documentId }),
      },
    }));
    record.mutate(facts, {
      onSuccess: ({ total, refused }) => {
        if (refused.length === 0) {
          toast(`Abate registrado em ${plural(total, 'animal', 'animais')}`);
          onClose();
          return;
        }
        setSelected(new Set(refused.map((item) => item.fact.animalId!)));
        setProblem(`${number(total - refused.length)} de ${number(total)} registrados. ${refused[0]!.message} Só os recusados continuam marcados.`);
      },
    });
  };

  return (
    <Dialog title="Registrar abate" wide onClose={onClose} onSubmit={submit} footer={footer('Registrar abate', record.isPending, onClose)}>
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <Pick
          title="Animais"
          selected={selected}
          onChange={setSelected}
          items={waiting.map((animal) => ({ id: animal.animalId, tag: animal.visualTagNumber, main: animalText(animal), note: where(animal) }))}
        />
        <div className="form-row">
          <Field label="Dia do abate">
            <input type="date" required max={today()} value={day} onChange={(event) => setDay(event.target.value)} />
          </Field>
          <Field label="Número da inspeção" hint="Opcional">
            <input maxLength={40} value={inspection} onChange={(event) => setInspection(event.target.value)} />
          </Field>
        </div>
        <DocumentField label="Romaneio de abate" documentClass="SLAUGHTER_REPORT" value={documentId} onChange={setDocumentId} />
        <Notice>Depois de registrado, o abate não se desfaz.</Notice>
      </div>
    </Dialog>
  );
}

function CarcassDialog({ animal, onClose }: { animal: Slaughtered; onClose: () => void }) {
  const toast = useToast();
  const record = useRecord(() => {
    toast('Carcaça registrada');
    onClose();
  });
  const [value, setValue] = useState('');
  const [typification, setTypification] = useState('');
  const [condemned, setCondemned] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Dialog
      title={animal.visualTagNumber ? `Carcaça do brinco ${animal.visualTagNumber}` : 'Informar carcaça'}
      onClose={onClose}
      onSubmit={() => {
        if (record.isPending) return;
        record.mutate({
          eventType: 'CARCASS_CREATED',
          animalId: animal.animalId,
          payload: {
            carcassWeightKg: Number(value),
            ...(typification.trim() && { typification: typification.trim() }),
            ...(Number(condemned) > 0 && { condemnedKg: Number(condemned), condemnationReason: reason.trim() }),
          },
        });
      }}
      footer={footer('Informar carcaça', record.isPending, onClose)}
    >
      <div className="form">
        {record.error && <Notice tone="warn">{messageOf(record.error)}</Notice>}
        <Field label="Peso da carcaça em kg">
          <input type="number" inputMode="decimal" step="0.1" min={1} max={900} required value={value} onChange={(event) => setValue(event.target.value)} />
        </Field>
        {animal.lastWeightKg !== null && Number(value) >= animal.lastWeightKg && (
          <Notice tone="warn">A carcaça está mais pesada que o último peso do animal vivo ({weight(animal.lastWeightKg)}). Confira o número.</Notice>
        )}
        <Field label="Classificação" hint="Opcional, como vem no romaneio">
          <input maxLength={40} value={typification} onChange={(event) => setTypification(event.target.value)} />
        </Field>
        <Field label="Condenado pela inspeção em kg" hint="Só se a inspeção condenou alguma parte">
          <input type="number" inputMode="decimal" step="0.1" min={0.1} max={900} value={condemned} onChange={(event) => setCondemned(event.target.value)} />
        </Field>
        {Number(condemned) > 0 && (
          <Field label="Motivo da condenação">
            <input required minLength={3} maxLength={120} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function LotDialog({ carcasses, onClose }: { carcasses: Carcass[]; onClose: () => void }) {
  const toast = useToast();
  const [lotId] = useState(uuidv7);
  const record = useRecord(() => {
    toast('Lote montado. A etiqueta está na lista de lotes.');
    onClose();
  });
  const [selected, setSelected] = useState(new Set<string>());
  const [cut, setCut] = useState('');
  const [value, setValue] = useState('');
  const [packed, setPacked] = useState(today);
  const [expiry, setExpiry] = useState('');
  const [problem, setProblem] = useState('');
  const left = (carcass: Carcass) => Math.max(0, carcass.groupInputKg - carcass.groupOutputKg);
  const available = carcasses.filter((carcass) => left(carcass) > 0);
  // Carcaças do mesmo grupo dividem a sobra: conta o grupo uma vez.
  const groups = new Map(available.filter((carcass) => selected.has(carcass.id)).map((carcass) => [carcass.group, left(carcass)]));
  const remaining = [...groups.values()].reduce((sum, item) => sum + item, 0);
  // A mesma conta da gravação (R34, 2% de folga): recusada lá, viraria pendência.
  const room = [...new Map(available.filter((carcass) => selected.has(carcass.id))
    .map((carcass) => [carcass.group, carcass.groupInputKg * 1.02 - carcass.groupOutputKg])).values()]
    .reduce((sum, item) => sum + item, 0);
  const tooHeavy = selected.size > 0 && Number(value) > room;

  const submit = () => {
    if (record.isPending) return;
    const missing = selected.size === 0 ? 'Escolha ao menos uma carcaça.'
      : tooHeavy ? 'Os cortes pesam mais do que as carcaças. Confira o peso do lote e quais carcaças entraram nele.'
      : '';
    setProblem(missing);
    if (missing) return;
    record.mutate({
      eventType: 'CUT_LOT_CREATED',
      subjectId: lotId,
      payload: {
        cutName: cut.trim(),
        outputWeightKg: Number(value),
        packagingDate: packed,
        ...(expiry && { expiryDate: expiry }),
        carcassIds: [...selected].sort(),
      },
    });
  };

  return (
    <Dialog title="Montar lote de cortes" wide onClose={onClose} onSubmit={submit} footer={footer('Montar lote', record.isPending, onClose)}>
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <Pick
          title="Carcaças"
          selected={selected}
          onChange={setSelected}
          items={available.map((carcass) => ({
            id: carcass.id,
            tag: carcass.visualTagNumber,
            main: `Carcaça de ${weight(carcass.weightKg)}`,
            note: carcass.groupOutputKg > 0 ? `Sobram ${kg(left(carcass), 1)}, dividindo com as do mesmo lote` : 'Inteira',
          }))}
        />
        {selected.size > 0 && <Notice>Sobram {kg(remaining, 1)} nas carcaças escolhidas.</Notice>}
        <div className="form-row">
          <Field label="Nome do corte">
            <input required maxLength={60} value={cut} onChange={(event) => setCut(event.target.value)} />
          </Field>
          <Field label="Peso do lote em kg">
            <input type="number" inputMode="decimal" step="0.01" min={0.01} max={999999} required value={value} onChange={(event) => setValue(event.target.value)} />
          </Field>
        </div>
        {tooHeavy && (
          <Notice tone="warn">O lote está mais pesado do que o que sobra nas carcaças. Confira o peso.</Notice>
        )}
        <div className="form-row">
          <Field label="Data da embalagem">
            <input type="date" required max={today()} value={packed} onChange={(event) => setPacked(event.target.value)} />
          </Field>
          <Field label="Validade" hint="Opcional">
            <input type="date" min={packed} value={expiry} onChange={(event) => setExpiry(event.target.value)} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

function LabelDialog({ lot, onClose }: { lot: Lot; onClose: () => void }) {
  const url = `${window.location.origin}/carne/${lot.publicCode}`;
  const card = (
    <div className="slaughter-label">
      <strong>{lot.cutName}</strong>
      {lot.plantName && <span>{lot.plantName}</span>}
      <span>Embalado em {date(lot.packagingDate)}{lot.expiryDate && `, vence em ${date(lot.expiryDate)}`}</span>
      <QrCode value={url} label="Código para ver a origem da carne" size={190} />
      <span>Aponte a câmera para ver a origem</span>
      <span className="mono">{lot.publicCode}</span>
    </div>
  );
  return (
    <Dialog
      title="Etiqueta do lote"
      onClose={onClose}
      footer={(
        <>
          <a className="btn" href={url} target="_blank" rel="noreferrer">Abrir a página</a>
          <Button variant="primary" icon={Printer} onClick={() => window.print()}>Imprimir etiqueta</Button>
        </>
      )}
    >
      {card}
      {createPortal(<div className="slaughter-print"><PrintBrand />{card}</div>, document.body)}
    </Dialog>
  );
}
