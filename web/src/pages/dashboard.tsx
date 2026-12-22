import './dashboard.css';

import {
  ArrowDown, ArrowUp, CalendarClock, ChevronRight, FileText, FileWarning, IdCard, PackageOpen, SlidersHorizontal, type LucideIcon,
} from 'lucide-react';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { ApiError, get, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, date, NONE, number, plural, today } from '../lib/format';
import { CHECKPOINTS, EVENTS, label } from '../lib/labels';
import { useDashboard, useList, useShipments } from '../lib/queries';
import type { Dashboard, Shipment } from '../lib/types';
import { AttentionList } from '../ui/attention';
import { Bars, DayBars, Trend } from '../ui/charts';
import { Calf, Cow, Medicine, Needle, Trough, Truck } from '../ui/field-icons';
import { Badge, Button, Card, Dialog, Empty, Loaded, PageHead } from '../ui/kit';
import { monthLong, monthShort, useWeightInsight } from './insights.data';

// Os mesmos que a API deixa ler os números do rebanho.
const FARM_READERS = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];

/**
 * Tudo que o painel sabe mostrar, na ordem de fábrica. `weight` é a altura
 * aproximada, usada para encher as colunas por igual enquanto os dados não chegam.
 */
const BLOCKS = [
  { id: 'attention', name: 'Precisa de você', weight: 440 },
  { id: 'agenda', name: 'Próximos 30 dias', weight: 560 },
  { id: 'trips', name: 'Viagens agora', weight: 155 },
  { id: 'drafts', name: 'Embarques em preparo', weight: 250 },
  { id: 'trough', name: 'Cocho de hoje', weight: 150 },
  { id: 'gain', name: 'Ganho de peso', weight: 310 },
  { id: 'activity', name: 'Registros nos últimos 30 dias', weight: 245 },
  { id: 'paddocks', name: 'Animais por pasto', weight: 290 },
  { id: 'types', name: 'O que foi registrado em 30 dias', weight: 255 },
] as const;
type BlockId = (typeof BLOCKS)[number]['id'];
type Panel = { order: BlockId[]; hidden: BlockId[] };

export function DashboardPage() {
  const { user, hasRole } = useAuth();
  const farm = hasRole(...FARM_READERS);
  const [panel, save] = usePanel(user.actorId);
  const [arranging, setArranging] = useState(false);
  const gone = useGone(farm);
  const known = BLOCKS.filter((block) => !gone.has(block.id));
  const shown = panel.order.filter((id) => !panel.hidden.includes(id) && !gone.has(id));

  return (
    <>
      <PageHead title={user.propertyName} actions={<Button icon={SlidersHorizontal} onClick={() => setArranging(true)}>Arrumar painel</Button>}>
        Como está a fazenda e o que precisa de você.
      </PageHead>
      <div className="stack">
        {farm && <Herd />}
        {shown.length === 0
          ? <Card><Empty title="O painel está vazio" action={<Button onClick={() => setArranging(true)}>Escolher o que aparece</Button>}>Você desligou todos os quadros.</Empty></Card>
          : <Columns ids={shown} />}
      </div>
      {arranging && (
        <Arrange
          panel={panel} blocks={known.map((block) => block.id)} onClose={() => setArranging(false)}
          onSave={(next) => { save(next); setArranging(false); }}
        />
      )}
    </>
  );
}

// ------------------------------------------------------- escolhas da pessoa

const DEFAULT: Panel = { order: BLOCKS.map((block) => block.id), hidden: [] };

/** Quadro novo entra no fim de quem já arrumou; o que deixou de existir sai. */
function clean(saved: unknown): Panel {
  const { order, hidden } = (saved ?? {}) as Partial<Record<keyof Panel, unknown>>;
  const valid = (list: unknown) => Array.isArray(list)
    ? [...new Set(list)].filter((id): id is BlockId => BLOCKS.some((block) => block.id === id)) : [];
  const first = valid(order);
  return { order: [...first, ...DEFAULT.order.filter((id) => !first.includes(id))], hidden: valid(hidden) };
}

/** Vale na hora neste navegador e acompanha a pessoa quando o servidor guarda preferências. */
function usePanel(actorId: string): [Panel, (panel: Panel) => void] {
  const key = `soberano.painel.${actorId}`;
  const client = useQueryClient();
  const [local, setLocal] = useState<unknown>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  });
  const remote = useQuery({
    queryKey: ['me', 'preferences'],
    queryFn: async () => (await get<{ data: { panel?: unknown } }>('/me/preferences')).data,
    staleTime: Infinity,
    retry: false,
  });
  const panel = useMemo(() => clean(remote.data?.panel ?? local), [remote.data, local]);
  return [panel, (next) => {
    setLocal(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch { /* sem armazenamento, vale enquanto a página estiver aberta */ }
    client.setQueryData(['me', 'preferences'], (current?: object) => current && { ...current, panel: next });
    // Sem a rota, ou sem internet, fica a cópia do navegador.
    send('PATCH', '/me/preferences', { panel: next }).catch(() => {});
  }];
}

function Arrange({ panel, blocks, onClose, onSave }: { panel: Panel; blocks: BlockId[]; onClose: () => void; onSave: (panel: Panel) => void }) {
  const [draft, setDraft] = useState(panel);
  const list = useRef<HTMLOListElement>(null);
  const moved = useRef<{ id: BlockId; by: number } | null>(null);
  const order = draft.order.filter((id) => blocks.includes(id));
  const move = (id: BlockId, by: number) => {
    const other = order[order.indexOf(id) + by]!;
    moved.current = { id, by };
    setDraft({ ...draft, order: draft.order.map((item) => item === id ? other : item === other ? id : item) });
  };
  // O foco acompanha o quadro que andou; na ponta, passa para o outro botão.
  useEffect(() => {
    if (!moved.current) return;
    const { id, by } = moved.current;
    const [up, down] = list.current!.querySelectorAll<HTMLButtonElement>(`[data-block='${id}'] button`);
    (by < 0 ? up!.disabled ? down : up : down!.disabled ? up : down)?.focus();
    moved.current = null;
  }, [draft]);
  return (
    <Dialog
      title="Arrumar painel" onClose={onClose} onSubmit={() => onSave(draft)}
      footer={<><Button onClick={() => setDraft(DEFAULT)}>Voltar ao padrão</Button><Button variant="primary" type="submit">Salvar painel</Button></>}
    >
      <p className="soft">Ligue o que quer ver e suba o que é mais importante. Só muda para você.</p>
      <ol className="pn-arrange" ref={list}>
        {order.map((id, index) => {
          const { name } = BLOCKS.find((block) => block.id === id)!;
          const on = !draft.hidden.includes(id);
          return (
            <li key={id} data-block={id} className={on ? '' : 'off'}>
              <label className="check">
                <input
                  type="checkbox" checked={on}
                  onChange={() => setDraft({ ...draft, hidden: on ? [...draft.hidden, id] : draft.hidden.filter((item) => item !== id) })}
                />
                <span>{name}</span>
              </label>
              <Button variant="quiet" icon={ArrowUp} aria-label={`Subir ${name}`} disabled={index === 0} onClick={() => move(id, -1)} />
              <Button variant="quiet" icon={ArrowDown} aria-label={`Descer ${name}`} disabled={index === order.length - 1} onClick={() => move(id, 1)} />
            </li>
          );
        })}
      </ol>
    </Dialog>
  );
}

// ------------------------------------------------------------------ colunas

const GAP = 18;

/**
 * Os primeiros quadros abrem as colunas; os outros vão para onde as colunas
 * terminam mais perto umas das outras sem que um quadro passe na frente do anterior.
 */
function share(ids: BlockId[], count: number, height: (id: BlockId) => number): BlockId[][] {
  const heads = Math.min(count, ids.length);
  const rest = ids.length - heads;
  let best = { cost: Infinity, places: [] as number[] };
  for (let code = 0; code < heads ** rest; code++) {
    const places = ids.map((_, index) => (index < heads ? index : Math.floor(code / heads ** (index - heads)) % heads));
    const ends = Array<number>(heads).fill(0);
    let last = 0;
    let jumps = 0;
    ids.forEach((id, index) => {
      const top = ends[places[index]!]!;
      jumps += Math.max(0, last - top);
      last = top;
      ends[places[index]!] = top + height(id) + GAP;
    });
    const cost = Math.max(...ends) - Math.min(...ends) + jumps * 0.15;
    if (cost < best.cost) best = { cost, places };
  }
  return Array.from({ length: heads }, (_, column) => ids.filter((_id, index) => best.places[index] === column));
}

/** Uma coluna no celular, duas no computador, três na tela grande. */
function Columns({ ids }: { ids: BlockId[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(2);
  const [heights, setHeights] = useState<{ of: string; by: Partial<Record<BlockId, number>> }>({ of: '', by: {} });
  const loading = useIsFetching() > 0;
  const list = ids.join();
  const of = `${count} ${list}`;
  useLayoutEffect(() => {
    const node = box.current!;
    const measure = () => setCount(node.clientWidth < 820 ? 1 : node.clientWidth < 1420 ? 2 : 3);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // Uma vez só, com os dados na tela: depois disso nenhum quadro muda de lugar sozinho.
  useLayoutEffect(() => {
    if (loading || count === 1 || heights.of === of) return;
    const node = box.current!;
    node.classList.add('measuring');
    const by = Object.fromEntries([...node.querySelectorAll<HTMLElement>('[data-block]')]
      .map((block) => [block.dataset.block, block.offsetHeight]));
    node.classList.remove('measuring');
    setHeights({ of, by });
  }, [loading, count, of, heights.of]);
  const columns = useMemo(
    () => share(list.split(',') as BlockId[], count, (id) => heights.by[id] ?? BLOCKS.find((block) => block.id === id)!.weight),
    [list, count, heights.by],
  );
  return (
    <div className="pn" data-columns={columns.length} ref={box}>
      {columns.map((column, index) => (
        <div key={index}>{column.map((id) => { const Block = SCREENS[id]; return <div key={id} data-block={id} className="pn-block"><Block /></div>; })}</div>
      ))}
    </div>
  );
}

const refused = (error: unknown) => error instanceof ApiError && [403, 404].includes(error.status);

/** Quadro que o papel da pessoa não abre, ou que esta versão do servidor não tem. */
function useGone(farm: boolean): Set<BlockId> {
  const trough = useTrough(farm);
  const shipments = useShipments();
  const gain = useWeightInsight(farm);
  const gone = new Set<BlockId>();
  if (!farm) for (const id of ['trough', 'gain', 'activity', 'paddocks', 'types'] as const) gone.add(id);
  if (refused(trough.error)) gone.add('trough');
  if (refused(shipments.error)) { gone.add('trips'); gone.add('drafts'); }
  if (refused(gain.error) || gain.data?.weight === null) gone.add('gain');
  return gone;
}

// ------------------------------------------------------------------ números

function Herd() {
  return <Loaded query={useDashboard()}>{({ herd, shipments }) => (
    <section className="card stats pn-stats" aria-label="Resumo do rebanho">
      <Link to="/rebanho" className="stat pn-lead">
        <Cow size={46} aria-hidden />
        <div>
          <span>Animais na fazenda</span>
          <strong>{number(herd.animals)}</strong>
          <small className="soft">{number(herd.females)} fêmeas, {number(herd.males)} machos</small>
        </div>
      </Link>
      <Stat label="Peso médio" value={number(herd.averageWeightKg)} unit="kg" note={herd.totalWeightKg === null ? 'Nenhuma pesagem' : 'Dos animais já pesados'} />
      <Stat label="Ganho por dia" value={number(herd.averageGmd, 2)} unit="kg" note={herd.averageGmd === null ? 'Precisa de duas pesagens' : 'Nas duas últimas pesagens'} />
      <Stat label="Em carência" value={number(herd.inWithdrawal)} note="Não podem ir para abate" />
      <Stat label="Em viagem" value={number(herd.inTransit)} note={shipments.inTransit === 1 ? '1 embarque aberto' : `${number(shipments.inTransit)} embarques abertos`} />
    </section>
  )}</Loaded>;
}

function Stat({ label: title, value, unit, note }: { label: string; value: string; unit?: string; note: string }) {
  return (
    <div className="stat">
      <span>{title}</span>
      <strong>{value}{unit && value !== NONE && <small> {unit}</small>}</strong>
      <small className="soft">{note}</small>
    </div>
  );
}

// ------------------------------------------------------------------ quadros

const MANY = 6;

function Attention() {
  const [all, setAll] = useState(false);
  // Mesma chave da lista: não faz outro pedido, só conta quantos ficaram escondidos.
  const total = useList<unknown[]>(['dashboard', 'alerts'], '/alerts').data?.length ?? 0;
  return (
    <Card title="Precisa de você" flush>
      <div className={all ? undefined : 'pn-short'}><AttentionList /></div>
      {total > MANY && (
        <button type="button" className="pn-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Mostrar menos' : `Ver mais ${number(total - MANY)}`}
        </button>
      )}
    </Card>
  );
}

type AgendaItem = { day: string; kind: string; name: string | null; count: number | null; to: string };

const AGENDA: Record<string, { icon: LucideIcon; text: (item: AgendaItem) => string }> = {
  draft: { icon: PackageOpen, text: (item) => `Embarque em preparo${item.name ? ` para ${item.name}` : ''}` },
  arriving: { icon: Truck, text: (item) => `Chega carga${item.name ? ` de ${item.name}` : ''}` },
  delivering: { icon: Truck, text: (item) => `Caminhão chega${item.name ? ` em ${item.name}` : ' ao destino'}` },
  gta: { icon: FileWarning, text: (item) => `Vence a GTA ${item.name ?? ''}` },
  document: { icon: FileText, text: (item) => `Vence: ${item.name ?? 'documento'}` },
  driver: { icon: IdCard, text: (item) => `Vence a CNH de ${item.name ?? 'motorista'}` },
  vehicle: { icon: Truck, text: (item) => `Vence o licenciamento do ${item.name ?? 'veículo'}` },
  rntrc: { icon: FileText, text: (item) => `Vence o RNTRC de ${item.name ?? 'transportadora'}` },
  calving: { icon: Calf, text: (item) => plural(item.count!, 'parto previsto', 'partos previstos') },
  withdrawal: { icon: Medicine, text: (item) => plural(item.count!, 'animal sai da carência', 'animais saem da carência') },
  vaccine: { icon: Needle, text: (item) => plural(item.count!, 'dose para dar', 'doses para dar') },
};
/** Tem todo dia numa fazenda grande: uma linha por trecho, senão esconde o embarque e o papel vencendo. */
const ROUTINE = ['calving', 'withdrawal', 'vaccine'];

const plusDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const shortDay = (day: string) => `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}, ${day.slice(8)}/${day.slice(5, 7)}`;

type AgendaLine = AgendaItem & { until: string; names: string[] };

function Agenda() {
  const [all, setAll] = useState(false);
  const query = useList<{ until: string; days: number; items: AgendaItem[] }>(['dashboard', 'agenda'], '/insights/agenda');
  return (
    <Card title="Próximos 30 dias" flush>
      <Loaded query={query}>{({ items, until }) => {
        if (items.length === 0) return <Empty title="Nada marcado">Embarque, GTA, documento, parto, carência e vacina com data até {date(until)} aparecem aqui.</Empty>;
        const now = today();
        const parts = [
          { title: 'Hoje', to: now }, { title: 'Amanhã', to: plusDays(now, 1) },
          { title: 'Nos próximos 7 dias', to: plusDays(now, 7) }, { title: 'Depois', to: until },
        ];
        let after = '';
        const groups = parts.map((part) => {
          const lines = merge(items.filter((item) => item.day > after && item.day <= part.to));
          after = part.to;
          return { ...part, lines };
        }).filter((group) => group.lines.length > 0);
        const total = groups.reduce((sum, group) => sum + group.lines.length, 0);
        let left = all ? Infinity : total <= MANY + 2 ? total : MANY + 1;
        return (
          <>
            <div className="pn-agenda">
              {groups.map((group) => {
                const lines = group.lines.slice(0, left);
                left -= lines.length;
                return lines.length > 0 && (
                  <section key={group.title}>
                    <h3>{group.title}</h3>
                    {lines.map((line) => {
                      const { icon: Icon, text } = AGENDA[line.kind] ?? { icon: CalendarClock, text: () => line.name ?? '' };
                      const single = group.title === 'Hoje' || group.title === 'Amanhã';
                      const when = single ? '' : line.until === line.day ? shortDay(line.day) : `de ${shortDay(line.day)} a ${shortDay(line.until)}`;
                      const extra = [
                        when, line.kind === 'vaccine' ? line.names.join(', ') : '',
                        line.count !== null && !ROUTINE.includes(line.kind) ? plural(line.count, 'animal', 'animais') : '',
                      ].filter(Boolean).join(' · ');
                      return (
                        <Link key={`${line.kind}${line.day}${line.name}`} to={line.to}>
                          <Icon size={22} aria-hidden />
                          <span>{text(line)}{extra && <small className="soft">{extra}</small>}</span>
                          <ChevronRight size={18} aria-hidden />
                        </Link>
                      );
                    })}
                  </section>
                );
              })}
            </div>
            {(all || total > MANY + 2) && (
              <button type="button" className="pn-more" aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? 'Mostrar menos' : `Ver mais ${number(total - MANY - 1)}`}
              </button>
            )}
          </>
        );
      }}</Loaded>
    </Card>
  );
}

/** O avulso primeiro, com a data dele; a rotina somada no fim. */
function merge(items: AgendaItem[]): AgendaLine[] {
  const single: AgendaLine[] = [];
  const routine = new Map<string, AgendaLine>();
  for (const item of items) {
    const line = { ...item, until: item.day, names: item.name ? [item.name] : [] };
    if (!ROUTINE.includes(item.kind)) { single.push(line); continue; }
    const sum = routine.get(item.kind);
    if (!sum) { routine.set(item.kind, line); continue; }
    sum.count = sum.count! + item.count!;
    sum.until = item.day;
    if (item.name && !sum.names.includes(item.name)) sum.names.push(item.name);
  }
  return [...single, ...ROUTINE.flatMap((kind) => routine.get(kind) ?? [])];
}

/** "hoje", "amanhã" ou a data; a previsão é um dia, não uma hora. */
function expected(instant: string | null): string {
  if (!instant) return 'sem previsão de chegada';
  // `date` já sai no relógio da fazenda; aqui só volta para AAAA-MM-DD.
  const day = date(instant).split('/').reverse().join('-');
  const now = today();
  return `chegada prevista ${day === now ? 'para hoje' : day === plusDays(now, 1) ? 'para amanhã' : `em ${date(day)}`}`;
}

function Trips() {
  const { user } = useAuth();
  return (
    <Card title="Viagens agora" action={<Link className="small" to="/viagens">Ver no mapa</Link>} flush>
      <Loaded query={useShipments()}>{(shipments) => {
        const open = shipments.filter((item) => item.status === 'DISPATCHED');
        if (open.length === 0) return <p className="pn-quiet"><Truck size={22} aria-hidden />Nenhum caminhão na estrada.</p>;
        return (
          <div className="pn-rows">
            {open.slice(0, 4).map((item) => (
              <Link key={item.shipmentId} to="/viagens">
                <Truck size={26} aria-hidden />
                <span>
                  <strong>{item.originPropertyId === user.propertyId ? `Para ${item.destinationName ?? 'o destino'}` : `De ${item.originName}`}</strong>
                  <small className="soft">
                    {plural(item.animalCount, 'animal', 'animais')}{item.vehiclePlate && `, ${item.vehiclePlate}`}, saiu {ago(item.dispatchedAt)}
                  </small>
                  <small className="soft">
                    {item.lastCheckpoint
                      ? `${label(CHECKPOINTS, item.lastCheckpoint.kind)}: ${item.lastCheckpoint.place}, ${ago(item.lastCheckpoint.occurredAt)}`
                      : expected(item.expectedArrival)}
                  </small>
                </span>
                {item.late ? <Badge tone="warn">Atrasada</Badge>
                  : item.lastCheckpoint?.kind === 'PROBLEM' ? <Badge tone="warn">Problema</Badge>
                    : item.lastCheckpoint?.kind === 'STOPPED' ? <Badge tone="info">Parada</Badge>
                      : item.lastCheckpoint?.kind === 'NEAR' ? <Badge tone="ok">Chegando</Badge> : <Badge tone="info">Na estrada</Badge>}
              </Link>
            ))}
            {open.length > 4 && <Link className="pn-more" to="/viagens">Ver as {number(open.length)}</Link>}
          </div>
        );
      }}</Loaded>
    </Card>
  );
}

type Step = { key: string; done: boolean; required: boolean; detail: string | null };
const STEPS: Record<string, string> = {
  ANIMALS: 'escolher os animais', TRUCK: 'definir o caminhão', GTA: 'informar a GTA', INVOICE: 'guardar a nota fiscal',
  LOADED: 'conferir o caminhão', DEPARTED: 'registrar a saída',
};

function Drafts() {
  const { user, canRecord } = useAuth();
  return (
    <Card title="Embarques em preparo" action={<Link className="small" to="/embarques">Ver embarques</Link>} flush>
      <Loaded query={useShipments()}>{(shipments) => {
        const drafts = (shipments as (Shipment & { steps?: Step[] })[])
          .filter((item) => item.status === 'DRAFT' && item.originPropertyId === user.propertyId);
        if (drafts.length === 0) {
          return (
            <p className="pn-quiet">
              <PackageOpen size={22} aria-hidden /><span>Nenhum embarque sendo preparado. {canRecord('SHIPMENT_DISPATCHED') && <Link to="/embarques">Montar embarque</Link>}</span>
            </p>
          );
        }
        return (
          <div className="pn-rows">
            {drafts.slice(0, 3).map((item) => {
              const steps = item.steps ?? [];
              const done = steps.filter((step) => step.done).length;
              const next = steps.find((step) => !step.done && step.required) ?? steps.find((step) => !step.done);
              return (
                <Link key={item.shipmentId} to="/embarques">
                  <span>
                    <strong>{item.destinationName ? `Para ${item.destinationName}` : 'Destino a escolher'}</strong>
                    <small className="soft">{plural(item.animalCount, 'animal', 'animais')}{item.expectedArrival && `, ${expected(item.expectedArrival)}`}</small>
                    {steps.length > 0 && (
                      <>
                        <i className="pn-steps" role="img" aria-label={`${done} de ${steps.length} etapas prontas`}>
                          {steps.map((step) => <b key={step.key} className={step.done ? 'done' : undefined} />)}
                        </i>
                        <small className="soft">{done} de {steps.length} etapas prontas{next && `. Falta ${STEPS[next.key] ?? 'terminar'}`}</small>
                      </>
                    )}
                  </span>
                  <ChevronRight size={18} aria-hidden />
                </Link>
              );
            })}
            {drafts.length > 3 && <Link className="pn-more" to="/embarques">Ver os {number(drafts.length)}</Link>}
          </div>
        );
      }}</Loaded>
    </Card>
  );
}

type TroughToday = { paddocks: { id: string; name: string; last: unknown | null; today: Record<string, unknown> }[] };

const useTrough = (enabled: boolean) => useQuery({
  queryKey: ['dashboard', 'trough'],
  queryFn: async () => (await get<{ data: TroughToday }>('/trough/today')).data,
  enabled,
});

function TroughDay() {
  return (
    <Card title="Cocho de hoje" action={<Link className="small" to="/cocho">Ler o cocho</Link>}>
      <Loaded query={useTrough(true)}>{({ paddocks }) => {
        // Pasto sem cocho nunca teve leitura: não se cobra dele.
        const used = paddocks.filter((paddock) => paddock.last !== null);
        if (used.length === 0) return <p className="pn-quiet flat"><Trough size={22} aria-hidden />Nenhum pasto com leitura de cocho ainda.</p>;
        const missing = used.filter((paddock) => Object.keys(paddock.today).length === 0);
        const done = used.length - missing.length;
        return (
          <>
            <p className="pn-big"><strong>{number(done)}</strong> de {plural(used.length, 'cocho lido', 'cochos lidos')} hoje</p>
            <i className="pn-steps" role="img" aria-label={`${done} de ${used.length} lidos`}>
              {used.slice(0, 24).map((paddock, index) => <b key={paddock.id} className={index < done ? 'done' : undefined} />)}
            </i>
            <p className="soft small">
              {missing.length === 0 ? 'Todos lidos.'
                : `${missing.length === 1 ? 'Falta' : 'Faltam'} ${missing.slice(0, 4).map((paddock) => paddock.name).join(', ')}${missing.length > 4 ? ` e mais ${missing.length - 4}` : ''}.`}
            </p>
          </>
        );
      }}</Loaded>
    </Card>
  );
}

function Gain() {
  return (
    <Card title="Ganho de peso por dia" action={<Link className="small" to="/indicadores?assunto=peso">Ver indicadores</Link>}>
      <Loaded query={useWeightInsight(true)}>{({ months, weight }) => {
        const known = weight?.months.filter((month) => month.gain !== null) ?? [];
        if (!weight || known.length === 0) {
          return (
            <Empty title="Falta a segunda pesagem">
              O ganho aparece quando o mesmo animal é pesado em dois dias diferentes.{weight?.lastOn && ` A última pesagem foi em ${date(weight.lastOn)}.`}
            </Empty>
          );
        }
        return (
          <>
            <p className="pn-big"><strong>{number(weight.gain, 2)}</strong> kg por animal, com {plural(weight.compared, 'animal pesado', 'animais pesados')} desde {monthLong(months[0]!).split(' ')[0]}</p>
            {/* com menos de três meses não existe tendência para mostrar */}
            {known.length > 2 && <Trend
              height={170} labels={months.map(monthShort)} titles={months.map(monthLong)} values={weight.months.map((month) => month.gain)}
              digits={2} fromZero unit="kg por dia" summary="Ganho de peso por dia nos últimos meses"
            />}
          </>
        );
      }}</Loaded>
    </Card>
  );
}

function FromDashboard({ children }: { children: (data: Dashboard) => ReactNode }) {
  return <Loaded query={useDashboard()}>{children}</Loaded>;
}

function Activity() {
  return (
    <Card title="Registros nos últimos 30 dias">
      <FromDashboard>{({ activity }) => activity.some((day) => day.count > 0)
        ? <DayBars days={activity} />
        : <Empty title="Nenhum registro no período">Quando o campo registrar, o movimento aparece aqui.</Empty>}
      </FromDashboard>
    </Card>
  );
}

function Paddocks() {
  return (
    <Card title="Animais por pasto" action={<Link className="small" to="/pastos">Ver pastos</Link>}>
      <FromDashboard>{({ paddocks }) => {
        const used = paddocks.filter((paddock) => paddock.count > 0);
        if (paddocks.length === 0) return <Empty title="Nenhum pasto desenhado" action={<Link className="btn" to="/pastos">Desenhar pastos</Link>} />;
        if (used.length === 0) return <Empty title="Nenhum animal solto em pasto">Diga em qual pasto está cada lote.</Empty>;
        return <Bars rows={used.slice(0, 7).map((paddock) => ({ label: paddock.name, value: paddock.count }))} />;
      }}</FromDashboard>
    </Card>
  );
}

function Types() {
  return (
    <Card title="O que foi registrado em 30 dias">
      <FromDashboard>{({ eventTypes }) => eventTypes.length === 0
        ? <Empty title="Nada registrado nos últimos 30 dias" />
        : <Bars rows={eventTypes.slice(0, 7).map((item) => ({ label: label(EVENTS, item.type), value: item.count }))} />}
      </FromDashboard>
    </Card>
  );
}

const SCREENS: Record<BlockId, () => ReactNode> = {
  attention: Attention, agenda: Agenda, trips: Trips, drafts: Drafts, trough: TroughDay,
  gain: Gain, activity: Activity, paddocks: Paddocks, types: Types,
};
