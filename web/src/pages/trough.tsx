import './trough.css';

import { CircleHelp } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { words } from '../lib/find';
import { date, dateTime, kg, NONE, number, plural, time, today } from '../lib/format';
import { usePageSearch } from '../lib/page-search';
import { useList } from '../lib/queries';
import { useRecord } from '../lib/record';
import { Trough } from '../ui/field-icons';
import { Badge, Button, Card, Choice, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';
import { TroughFigure } from '../ui/trough';

type Moment = 'MORNING' | 'AFTERNOON' | 'NIGHT';
type Grade = { score: number; label: string; adjustPct: number | null };
type Reading = {
  id: string;
  paddockId: string;
  paddockName: string;
  score: number;
  meaning: string;
  adjustPct: number | null;
  moment: Moment;
  offeredKg: number | null;
  note: string | null;
  occurredAt: string;
  recordedBy: string;
};
type TroughPaddock = {
  id: string;
  name: string;
  animals: number;
  lots: string[];
  last: Reading | null;
  today: Partial<Record<Moment, Reading>>;
  cleanDays: number;
  suggestion: { adjustPct: number | null; offeredKg: number | null; text: string } | null;
};
type TroughToday = { scale: Grade[]; paddocks: TroughPaddock[] };

const DAYS = 14;
/** Cartões de uma vez; com mais cochos que isso a lista abre em linhas. */
const CARDS = 12;
const MOMENTS: { value: Moment; label: string }[] = [
  { value: 'MORNING', label: 'Manhã' },
  { value: 'AFTERNOON', label: 'Tarde' },
  { value: 'NIGHT', label: 'Noite' },
];
const momentName = (moment: Moment) => MOMENTS.find((item) => item.value === moment)!.label;

const score = (value: number) => value.toLocaleString('pt-BR');
const weight = (value: number) => kg(value, Number.isInteger(value) ? 0 : 1);
const maxOf = (scale: Grade[]) => Math.max(...scale.map((grade) => grade.score));

function action(adjustPct: number | null): string {
  if (adjustPct === null) return 'Conferir';
  if (adjustPct === 0) return 'Manter';
  return `${adjustPct > 0 ? 'Aumentar' : 'Diminuir'} ${score(Math.abs(adjustPct))}%`;
}

/** Cor do que a nota pede; o número e a legenda dizem o mesmo em palavras. */
const kind = (adjustPct: number | null) =>
  adjustPct === null ? 'doubt' : adjustPct > 0 ? 'licked' : adjustPct < 0 ? 'less' : 'keep';

/** Momento pelo relógio da fazenda, não pelo do computador. */
function momentNow(): Moment {
  const hour = Number(time(new Date().toISOString()).slice(0, 2));
  if (hour >= 3 && hour < 12) return 'MORNING';
  return hour >= 12 && hour < 18 ? 'AFTERNOON' : 'NIGHT';
}

/** A leitura de hoje mais recente, de qualquer momento. */
const readToday = (paddock: TroughPaddock) =>
  Object.values(paddock.today).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];

/** Pastos com gado sem leitura no momento, a partir do que vem depois do atual. */
function queue(paddocks: TroughPaddock[], moment: Moment, after: string, done: Set<string>): TroughPaddock[] {
  const at = paddocks.findIndex((paddock) => paddock.id === after);
  return [...paddocks.slice(at + 1), ...paddocks.slice(0, at + 1)].filter((paddock) =>
    paddock.id !== after && paddock.animals > 0 && !paddock.today[moment] && !done.has(`${paddock.id} ${moment}`));
}

export function TroughPage() {
  const { user } = useAuth();
  return <Content key={user.propertyId} />;
}

function Content() {
  const { user, canRecord } = useAuth();
  const query = useList<TroughToday>(['trough', 'today', user.propertyId], '/trough/today');
  const history = useList<Reading[]>(['trough', 'readings', user.propertyId], `/trough/readings?days=${DAYS}`);
  const [reading, setReading] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const writes = canRecord('TROUGH_READING');

  const paddocks = [...query.data?.paddocks ?? []].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
  const scale = query.data?.scale ?? [];
  const herds = paddocks.filter((paddock) => paddock.animals > 0);
  const never = paddocks.length > 0 && paddocks.every((paddock) => !paddock.last);
  const next = () => {
    const moment = momentNow();
    return (paddocks.find((paddock) => paddock.animals > 0 && !paddock.today[moment]) ?? herds[0] ?? paddocks[0])!.id;
  };

  return (
    <>
      <PageHead
        title="Leitura de cocho"
        actions={(
          <>
            <Button icon={CircleHelp} disabled={scale.length === 0} onClick={() => setHelp(true)}>O que significam as notas</Button>
            {writes && !never && paddocks.length > 0 && (
              <Button variant="primary" icon={Trough} onClick={() => setReading(next())}>Registrar leitura</Button>
            )}
          </>
        )}
      >
        Quanto sobrou no cocho de cada pasto e o que fazer com o trato.
      </PageHead>
      <Loaded query={query}>
        {() => paddocks.length === 0 ? (
          <Card flush>
            <Empty title="Nenhum pasto com animais" action={<Link className="btn" to="/pastos">Ver pastos</Link>}>
              A leitura é por pasto ou curral. Desenhe o pasto e leve os animais para ele.
            </Empty>
          </Card>
        ) : (
          <Troughs
            paddocks={paddocks}
            readings={history.data}
            history={history}
            max={maxOf(scale)}
            never={never}
            onRead={writes ? setReading : undefined}
            onFirst={writes ? () => setReading(next()) : undefined}
          />
        )}
      </Loaded>
      {reading && <ReadingDialog first={reading} paddocks={paddocks} scale={scale} onClose={() => setReading(null)} />}
      {help && <ScaleDialog scale={scale} onClose={() => setHelp(false)} />}
    </>
  );
}

function Troughs({ paddocks, readings, history, max, never, onRead, onFirst }: {
  paddocks: TroughPaddock[];
  readings: Reading[] | undefined;
  history: ReturnType<typeof useList<Reading[]>>;
  max: number;
  never: boolean;
  onRead?: (paddockId: string) => void;
  onFirst?: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const [shown, setShown] = useState(CARDS);
  const paddockId = params.get('pasto') ?? '';
  const lot = params.get('lote') ?? '';
  const status = params.get('situacao') ?? '';
  const list = (params.get('ver') ?? (paddocks.length > CARDS ? 'lista' : 'cartoes')) === 'lista';
  const setParam = (key: string, value: string) => {
    setShown(CARDS);
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  };
  const herds = paddocks.filter((paddock) => paddock.animals > 0);
  const missing = herds.filter((paddock) => !readToday(paddock));
  const lots = [...new Set(paddocks.flatMap((paddock) => paddock.lots))].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  const chosen = paddocks.filter((paddock) =>
    (!paddockId || paddock.id === paddockId) &&
    (!lot || paddock.lots.includes(lot)) &&
    (!status || (status === 'falta' ? paddock.animals > 0 && !readToday(paddock) : !!readToday(paddock))));
  const text = useCallback((paddock: TroughPaddock) => {
    const mine = (readings ?? []).filter((reading) => reading.paddockId === paddock.id);
    return words(
      paddock.name, ...paddock.lots, paddock.suggestion?.text, paddock.last?.meaning, paddock.last?.recordedBy,
      ...mine.flatMap((reading) => [reading.meaning, reading.note, reading.recordedBy]),
    );
  }, [readings]);
  const { rows: found, query, clear } = usePageSearch(chosen, text);
  const filtered = !!(paddockId || lot || status);
  const ids = new Set(found.map((paddock) => paddock.id));
  const clearAll = () => {
    clear();
    setParams({}, { replace: true });
  };
  const columns: Column<TroughPaddock>[] = [
    { id: 'name', label: 'Pasto', sort: (paddock) => paddock.name, render: (paddock) => <strong>{paddock.name}</strong> },
    { id: 'lots', label: 'Lotes', render: (paddock) => paddock.lots.join(', ') || NONE },
    { id: 'animals', label: 'Animais', numeric: true, sort: (paddock) => paddock.animals, render: (paddock) => number(paddock.animals) },
    ...MOMENTS.map(({ value, label }): Column<TroughPaddock> => ({
      id: value,
      label,
      render: (paddock) => {
        const reading = paddock.today[value];
        return reading ? <span className={`trough-pill ${kind(reading.adjustPct)}`}>{score(reading.score)}</span> : NONE;
      },
    })),
    {
      id: 'advice',
      label: 'O que fazer',
      sort: (paddock) => paddock.suggestion?.adjustPct ?? null,
      render: (paddock) => paddock.suggestion
        ? (
          <>
            <strong>{action(paddock.suggestion.adjustPct)}</strong>
            {paddock.suggestion.offeredKg !== null && <div className="soft small">{weight(paddock.suggestion.offeredKg)} por dia</div>}
          </>
        )
        : !readToday(paddock) && paddock.animals > 0 ? <Badge tone="tag">Falta ler hoje</Badge> : <span className="soft">Sem leitura hoje</span>,
    },
    ...(onRead ? [{
      id: 'read',
      label: '',
      render: (paddock: TroughPaddock) => (
        <Button small aria-label={`Ler o cocho de ${paddock.name}`} onClick={() => onRead(paddock.id)}>Ler o cocho</Button>
      ),
    }] : []),
  ];

  return (
    <div className="stack">
      {never ? (
        <Card flush>
          <Empty
            title="Nenhuma leitura ainda"
            action={onFirst && <Button variant="primary" icon={Trough} onClick={onFirst}>Fazer a primeira leitura</Button>}
          >
            Antes do primeiro trato, olhe quanto sobrou no cocho e dê uma nota.
            A nota diz se é para aumentar, manter ou diminuir a comida.
          </Empty>
        </Card>
      ) : herds.length > 0 && (
        <p className="trough-summary">
          {missing.length === 0
            ? 'Todos os pastos com gado já foram lidos hoje.'
            : `Falta ler hoje: ${plural(missing.length, 'pasto', 'pastos')} de ${number(herds.length)}.`}
        </p>
      )}
      <Card flush>
        <div className="filters">
          <Field label="Pasto">
            <select value={paddockId} onChange={(event) => setParam('pasto', event.target.value)}>
              <option value="">Todos os pastos</option>
              {paddocks.map((paddock) => <option key={paddock.id} value={paddock.id}>{paddock.name}</option>)}
            </select>
          </Field>
          {(lots.length > 0 || lot) && (
            <Field label="Lote">
              <select value={lot} onChange={(event) => setParam('lote', event.target.value)}>
                <option value="">Todos os lotes</option>
                {lots.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Leitura de hoje">
            <select value={status} onChange={(event) => setParam('situacao', event.target.value)}>
              <option value="">Todos</option>
              <option value="falta">Falta ler</option>
              <option value="lido">Já lidos</option>
            </select>
          </Field>
          <Field label="Mostrar em">
            <select value={list ? 'lista' : 'cartoes'} onChange={(event) => setParam('ver', event.target.value)}>
              <option value="cartoes">Cartões</option>
              <option value="lista">Lista</option>
            </select>
          </Field>
          {filtered && <Button variant="quiet" onClick={clearAll}>Limpar filtros</Button>}
        </div>
        {found.length === 0 ? (
          <Empty
            title={query ? `Nenhum cocho com “${query}”` : 'Nenhum cocho com esses filtros'}
            action={<Button onClick={clearAll}>{query ? 'Limpar busca e filtros' : 'Limpar filtros'}</Button>}
          />
        ) : list && (
          <DataTable rows={found} columns={columns} rowKey={(paddock) => paddock.id} searchable={false} noun={['cocho', 'cochos']} />
        )}
      </Card>
      {!list && found.length > 0 && (
        <>
          <div className="trough-grid">
            {found.slice(0, shown).map((paddock) => (
              <PaddockCard key={paddock.id} paddock={paddock} max={max} onRead={onRead && (() => onRead(paddock.id))} />
            ))}
          </div>
          {found.length > shown && (
            <div className="row">
              <Button onClick={() => setShown(shown + CARDS)}>Mostrar mais {number(Math.min(CARDS, found.length - shown))}</Button>
              <span className="soft">{number(shown)} de {number(found.length)} cochos</span>
            </div>
          )}
        </>
      )}
      {!never && found.length > 0 && (
        <Card title="Últimos 14 dias" flush>
          <Loaded query={history}>
            {(all) => (
              <History
                paddocks={found}
                readings={filtered || query ? all.filter((reading) => ids.has(reading.paddockId)) : all}
                max={max}
              />
            )}
          </Loaded>
        </Card>
      )}
    </div>
  );
}

function PaddockCard({ paddock, max, onRead }: { paddock: TroughPaddock; max: number; onRead?: () => void }) {
  const reading = readToday(paddock);
  const pending = !reading && paddock.animals > 0;
  const { suggestion, last } = paddock;
  const headline = suggestion && action(suggestion.adjustPct);
  // A API manda a frase inteira; aqui a ação vai grande e o resto explica.
  const why = suggestion && suggestion.adjustPct !== null ? suggestion.text.slice(headline!.length).replace(/^\.\s*/, '') : suggestion?.text;
  return (
    <section className={`card trough-card${pending ? ' pending' : ''}${onRead ? ' tappable' : ''}`} data-guia="cocho-pastos">
      <div className="trough-card-head">
        <h2>{paddock.name}</h2>
        <span className="soft">{plural(paddock.animals, 'animal', 'animais')}</span>
      </div>
      {paddock.lots.length > 0 && <p className="soft small">Lote {paddock.lots.join(', ')}</p>}
      <div className="trough-card-figure">
        <TroughFigure score={reading?.score ?? null} max={max} size={132} />
        {reading && <strong className="trough-score">{score(reading.score)}<small>nota</small></strong>}
      </div>
      {suggestion ? (
        <div className={`trough-advice ${kind(suggestion.adjustPct)}`} key={reading?.id} data-guia="cocho-sugestao">
          <span>Trato</span>
          <strong>{headline}</strong>
          {why && <p>{why}</p>}
          {suggestion.offeredKg !== null && <p>Dar <b>{weight(suggestion.offeredKg)}</b> por dia.</p>}
        </div>
      ) : (
        <div className="trough-advice none">
          {pending ? <Badge tone="tag">Falta ler hoje</Badge> : <Badge>Sem leitura hoje</Badge>}
          {last && <p>Última leitura: nota {score(last.score)} em {date(last.occurredAt)}.</p>}
        </div>
      )}
      <dl className="trough-moments">
        {MOMENTS.map(({ value, label }) => (
          <div key={value}>
            <dt>{label}</dt>
            <dd>{paddock.today[value] ? score(paddock.today[value].score) : NONE}</dd>
          </div>
        ))}
      </dl>
      {onRead && (
        <Button className="trough-open" data-guia="cocho-nota" onClick={onRead} aria-label={`Ler o cocho de ${paddock.name}`}>
          Ler o cocho
        </Button>
      )}
    </section>
  );
}

/** "1.250,5" ou "1250.5"; `undefined` = em branco, `null` = não é número. */
function parseKg(text: string): number | null | undefined {
  const plain = text.trim();
  if (!plain) return undefined;
  const value = Number(plain.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(plain)
    ? plain.replace(/\./g, '').replace(',', '.') : plain);
  return value >= 0 && value <= 1_000_000 ? value : null;
}

function ReadingDialog({ first, paddocks, scale, onClose }: {
  first: string;
  paddocks: TroughPaddock[];
  scale: Grade[];
  onClose: () => void;
}) {
  const toast = useToast();
  const record = useRecord();
  const [paddockId, setPaddockId] = useState(first);
  const [moment, setMoment] = useState<Moment>(momentNow);
  const [grade, setGrade] = useState<Grade | null>(null);
  const [offered, setOffered] = useState('');
  const [note, setNote] = useState('');
  // A tela demora um instante para saber do que acabou de ser salvo.
  const [done, setDone] = useState(() => new Set<string>());
  // O aviso solto da página fica atrás da janela: na fila, a confirmação é aqui dentro.
  const [saved, setSaved] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const paddock = paddocks.find((item) => item.id === paddockId);
  if (!paddock) return null;

  const max = maxOf(scale);
  const amount = parseKg(offered);
  const waiting = queue(paddocks, moment, paddockId, done);
  const before = paddock.today[moment];
  const close = () => {
    if (!record.isPending) onClose();
  };

  const submit = () => {
    if (!grade || amount === null || record.isPending) return;
    record.mutate({
      eventType: 'TROUGH_READING',
      subjectId: paddock.id,
      payload: {
        paddockId: paddock.id,
        score: grade.score,
        meaning: grade.label.slice(0, 120),
        ...(grade.adjustPct !== null && { adjustPct: grade.adjustPct }),
        moment,
        ...(amount !== undefined && { offeredKg: amount }),
        ...(note.trim() && { note: note.trim() }),
      },
    }, {
      onSuccess: () => {
        const following = waiting[0];
        setDone((current) => new Set(current).add(`${paddock.id} ${moment}`));
        if (!following) {
          toast(`Leitura de ${paddock.name} salva. Não falta nenhum pasto neste momento.`);
          onClose();
          return;
        }
        setSaved(paddock.name);
        setPaddockId(following.id);
        setGrade(null);
        setOffered('');
        setNote('');
        top.current?.closest('.dialog-body')?.scrollTo({ top: 0 });
      },
    });
  };

  return (
    <Dialog
      wide
      title={`Cocho de ${paddock.name}`}
      onClose={close}
      onSubmit={submit}
      footer={(
        <>
          <Button disabled={record.isPending} onClick={close}>Fechar</Button>
          <Button type="submit" variant="primary" busy={record.isPending} disabled={!grade || amount === null}>Salvar leitura</Button>
        </>
      )}
    >
      <div className="form trough-form" key={paddock.id} ref={top}>
        {record.error && <Notice tone="warn">{messageOf(record.error)}</Notice>}
        {saved && <div role="status"><Notice tone="ok">Leitura de {saved} salva. Agora: {paddock.name}.</Notice></div>}
        <p className="soft">
          {plural(paddock.animals, 'animal', 'animais')}
          {waiting.length > 0 && `. Depois deste: ${plural(waiting.length, 'pasto', 'pastos')} para ler.`}
        </p>
        <Choice label="Quando você olhou" value={moment} options={MOMENTS} onChange={setMoment} />
        {before && (
          <Notice>Este pasto já tem leitura neste momento (nota {score(before.score)}). A nova nota fica no lugar dela.</Notice>
        )}
        <fieldset className="trough-grades">
          <legend>Como está o cocho</legend>
          {scale.map((item) => (
            <label key={item.score}>
              <input type="radio" name="trough-grade" checked={grade?.score === item.score} onChange={() => setGrade(item)} />
              <TroughFigure score={item.score} max={max} size={92} />
              <span><strong>Nota {score(item.score)}</strong>{item.label}</span>
            </label>
          ))}
        </fieldset>
        {grade && grade.adjustPct !== null && grade.adjustPct > 0 && (
          <Notice>O trato só aumenta depois de 3 manhãs seguidas de cocho lambido.</Notice>
        )}
        <Field label="Trato dado (kg por dia)" hint="O que o pasto vinha recebendo e deixou essa sobra. Pode deixar em branco.">
          <input inputMode="decimal" autoComplete="off" value={offered} onChange={(event) => setOffered(event.target.value)} />
        </Field>
        {amount === null && <Notice tone="warn">Escreva só o número de quilos, como 450 ou 450,5.</Notice>}
        <Field label="Observação (opcional)">
          <textarea maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function ScaleDialog({ scale, onClose }: { scale: Grade[]; onClose: () => void }) {
  return (
    <Dialog title="O que significam as notas" onClose={onClose}>
      <ul className="trough-scale">
        {scale.map((grade) => (
          <li key={grade.score}>
            <TroughFigure score={grade.score} max={maxOf(scale)} size={84} />
            <div>
              <strong>Nota {score(grade.score)}</strong>
              <span>{grade.label}</span>
              <span className={`trough-pill ${kind(grade.adjustPct)}`}>
                {grade.adjustPct === null ? 'Conferir a leitura' : `${action(grade.adjustPct)} o trato`}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <Notice>
        Olhe o cocho antes do primeiro trato. O trato não sobe mais de uma vez a cada 3 dias:
        o aumento só aparece depois de 3 manhãs seguidas de cocho lambido.
      </Notice>
    </Dialog>
  );
}

/** Os dias do quadro, do mais antigo até hoje, no calendário da fazenda. */
function lastDays(): string[] {
  const end = Date.parse(`${today()}T00:00:00Z`);
  return Array.from({ length: DAYS }, (_, index) =>
    new Date(end - (DAYS - 1 - index) * 86_400_000).toISOString().slice(0, 10));
}

const LEGEND = [
  { kind: 'licked', label: 'Lambido' },
  { kind: 'keep', label: 'Manter' },
  { kind: 'less', label: 'Diminuir' },
  { kind: 'doubt', label: 'Conferir' },
];

const short = (day: string) => `${day.slice(8)}/${day.slice(5, 7)}`;

function History({ paddocks, readings, max }: { paddocks: TroughPaddock[]; readings: Reading[]; max: number }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const days = lastDays();
  const rows = new Map(paddocks.map((paddock) => [paddock.id, paddock.name]));
  for (const reading of readings) rows.set(reading.paddockId, reading.paddockName);
  // Começa pelo primeiro pasto, na ordem dos cartões, que tem o que mostrar.
  const selected = chosen && rows.has(chosen) ? chosen
    : [...rows.keys()].find((id) => readings.some((reading) => reading.paddockId === id)) ?? [...rows.keys()][0]!;

  // As leituras chegam da mais nova para a mais antiga; no quadro vale a da manhã.
  const byDay = new Map<string, Reading>();
  for (const reading of readings) {
    const key = `${reading.paddockId} ${date(reading.occurredAt)}`;
    const held = byDay.get(key);
    if (!held || (held.moment !== 'MORNING' && reading.moment === 'MORNING')) byDay.set(key, reading);
  }
  const at = (paddockId: string, day: string) => byDay.get(`${paddockId} ${date(day)}`);
  const cell = (reading: Reading | undefined, label: string) => reading ? (
    <span
      className={`trough-cell ${kind(reading.adjustPct)}`}
      title={`${label}, ${momentName(reading.moment).toLowerCase()}: ${reading.meaning}`}
    >
      {score(reading.score)}
    </span>
  ) : <span className="trough-cell none" aria-label="Sem leitura">{NONE}</span>;

  const mine = readings.filter((reading) => reading.paddockId === selected);
  const fed = days.map((day) => at(selected, day)?.offeredKg ?? null);
  const most = Math.max(0, ...fed.filter((value) => value !== null));

  return (
    <div className="trough-history">
      <ul className="trough-legend">
        {LEGEND.map((item) => <li key={item.kind}><i className={item.kind} aria-hidden />{item.label}</li>)}
      </ul>
      <table className="trough-board" data-guia="cocho-historico">
        <caption>Nota de cada pasto, de {short(days[0]!)} a {short(days.at(-1)!)}</caption>
        <thead>
          <tr>
            <th scope="col">Pasto</th>
            {days.map((day) => <th key={day} scope="col" title={short(day)}>{day.slice(8)}</th>)}
          </tr>
        </thead>
        <tbody>
          {[...rows].map(([id, name]) => (
            <tr key={id} className={id === selected ? 'chosen' : ''}>
              <th scope="row">
                <button type="button" aria-pressed={id === selected} onClick={() => setChosen(id)}>{name}</button>
              </th>
              {days.map((day) => <td key={day}>{cell(at(id, day), short(day))}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="trough-one" data-guia="cocho-historico">
        <Field label="Pasto">
          <select value={selected} onChange={(event) => setChosen(event.target.value)}>
            {[...rows].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <ol className="trough-calendar">
          {days.map((day) => (
            <li key={day}>
              <small>{short(day)}</small>
              {cell(at(selected, day), short(day))}
            </li>
          ))}
        </ol>
      </div>
      <h3>{rows.get(selected)}</h3>
      <div className="trough-charts">
        <Columns
          title="Nota do dia"
          days={days}
          values={days.map((day) => at(selected, day)?.score ?? null)}
          max={max}
          text={score}
        />
        {most > 0 && (
          <Columns
            title="Trato dado (kg por dia)"
            days={days}
            values={fed}
            max={most}
            text={(value) => number(value)}
            // Quilos não cabem em toda coluna: o maior e o último bastam.
            labelled={[fed.indexOf(most), fed.reduce<number>((found, value, index) => value === null ? found : index, -1)]}
          />
        )}
      </div>
      {mine.length === 0 ? (
        <Empty title="Sem leitura nestes 14 dias" />
      ) : (
        <DataTable
          key={selected}
          rows={mine}
          rowKey={(reading) => reading.id}
          noun={['leitura', 'leituras']}
          searchable={false}
          columns={[
            { id: 'when', label: 'Quando', render: (reading) => `${dateTime(reading.occurredAt)}, ${momentName(reading.moment).toLowerCase()}` },
            { id: 'score', label: 'Nota', render: (reading) => <span className={`trough-pill ${kind(reading.adjustPct)}`}>{score(reading.score)}</span> },
            { id: 'meaning', label: 'Cocho', render: (reading) => reading.meaning },
            { id: 'kg', label: 'Trato', render: (reading) => reading.offeredKg === null ? NONE : weight(reading.offeredKg) },
            { id: 'note', label: 'Observação', wide: true, render: (reading) => reading.note ?? NONE },
            { id: 'who', label: 'Quem leu', render: (reading) => reading.recordedBy },
          ]}
        />
      )}
    </div>
  );
}

function Columns({ title, days, values, max, text, labelled }: {
  title: string;
  days: string[];
  values: (number | null)[];
  max: number;
  text: (value: number) => string;
  labelled?: number[];
}) {
  return (
    <figure className="trough-chart">
      <figcaption>{title}</figcaption>
      <ol>
        {days.map((day, index) => {
          const value = values[index] ?? null;
          return (
            <li key={day} title={`${short(day)}: ${value === null ? 'sem leitura' : text(value)}`}>
              <b>{value !== null && (!labelled || labelled.includes(index)) ? text(value) : ''}</b>
              <div>{value !== null && <i style={{ height: `${max ? Math.min(1, value / max) * 100 : 0}%` }} />}</div>
              <small>{day.slice(8)}</small>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}
