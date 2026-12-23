import './proofs.css';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Boxes, ChevronDown, Clock, Copy, Printer, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';

import { ApiError, get } from '../lib/api';
import { inHerd } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { words } from '../lib/find';
import { usePageSearch, useSearchBox } from '../lib/page-search';
import { date, dateTime, NONE, number, plural } from '../lib/format';
import { EVENTS, label, SHIPMENT_STATUS } from '../lib/labels';
import { useAnimals, useShipments } from '../lib/queries';
import type { Anchor } from '../lib/types';
import { Truck } from '../ui/field-icons';
import { Elsewhere } from '../ui/elsewhere';
import { DataTable } from '../ui/table';
import { Badge, Button, Card, Code, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, Tabs, useToast } from '../ui/kit';
import { PrintBrand } from '../ui/print-brand';

type Network = { mode: 'real' | 'simulated'; laboratory: boolean };

type Summary = {
  data: { status: Anchor['status']; count: number }[];
  network: Network & { expectedOrgs: string[]; confirmed: number; simulated: number };
};

type Coverage = {
  data: {
    animalId: string;
    officialAnimalId: string | null;
    visualTagNumber: string | null;
    eventCount: number;
    currentFabricEventCount: number;
    registrationStatus: 'CURRENT_FABRIC' | 'OTHER_OR_SIMULATED' | 'NO_REGISTER_EVENT';
    lastEventType: string | null;
    lastEventAt: string | null;
  }[];
};

type ChainEvent = {
  eventId: string;
  eventType: string;
  occurredAt: string;
  recordedBy: string;
  animalId: string | null;
  visualTagNumber: string | null;
  payloadHash: string;
  status: Anchor['status'];
  txId: string | null;
  confirmedAt: string | null;
  simulated: boolean;
  network: Anchor['network'];
};

type Chain = {
  data: {
    subject: { kind: 'SHIPMENT' | 'LOT' | 'ANIMAL'; title: string; detail: string; status?: string };
    total: number;
    confirmed: number;
    pending: number;
    failed: number;
    simulated: number;
    proven: number;
    page: number;
    pageSize: number;
    events: ChainEvent[];
    animals?: { animalId: string; visualTagNumber: string | null; count: number | null; canOpen: boolean }[];
  };
  network: Network;
};

type Check = { data: { intact: boolean | null; blockNumber: string | number | null } };

type Kind = 'viagem' | 'lote' | 'animal' | 'codigo';

const PATHS = { viagem: 'shipments', lote: 'lots', animal: 'animals' } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Proven = Pick<Anchor, 'status' | 'network' | 'simulated'>;
type State = 'ok' | 'sim' | 'other' | 'wait' | 'fail';

// "Comprovado" só vale com rede real e endossada pelas organizações atuais.
function stateOf(anchor: Proven, network: Network | undefined): State {
  if (anchor.status === 'FAILED') return 'fail';
  if (anchor.status !== 'CONFIRMED') return 'wait';
  if (anchor.simulated) return 'sim';
  return network?.mode === 'real' && anchor.network === 'CURRENT_FABRIC' ? 'ok' : 'other';
}

function situation(anchor: Proven, network: Network | undefined): { text: string; tone: 'plain' | 'ok' | 'warn' | 'info' | 'tag' } {
  switch (stateOf(anchor, network)) {
    case 'ok': return { text: network?.laboratory ? 'Comprovado na rede de teste' : 'Comprovado', tone: 'ok' };
    case 'sim': return { text: 'Só em simulação', tone: 'tag' };
    case 'other': return { text: 'Confirmado em outra rede', tone: 'tag' };
    case 'fail': return { text: 'Falhou', tone: 'warn' };
    default: return anchor.status === 'SUBMITTED' ? { text: 'Enviando', tone: 'info' } : { text: 'Na fila', tone: 'plain' };
  }
}

function Situation({ anchor, network }: { anchor: Proven; network: Network | undefined }) {
  const { text, tone } = situation(anchor, network);
  return <Badge tone={tone}>{text}</Badge>;
}

/** O que esta rede é de verdade. Nunca deixar parecer uma blockchain pública. */
function honesty(network: Network): { tone: 'warn' | 'info'; text: string } {
  if (network.mode === 'simulated') {
    return { tone: 'warn', text: 'Aqui a rede é simulada, para treinar e testar. Nenhuma outra organização recebe os códigos, e isto não vale como prova.' };
  }
  if (network.laboratory) {
    return { tone: 'warn', text: 'Aqui a rede é de teste, com participantes de exemplo. Serve para testar; não vale como prova para terceiros.' };
  }
  return { tone: 'info', text: 'Os códigos vão para uma rede fechada, só com participantes autorizados. Não é uma blockchain pública.' };
}

export function ProofsPage() {
  const summary = useQuery({
    queryKey: ['anchors', 'summary'],
    queryFn: () => get<Summary>('/anchors'),
    refetchInterval: (query) => query.state.data?.data.some((item) => item.status === 'PENDING' || item.status === 'SUBMITTED') ? 5000 : false,
  });
  const network = summary.data?.network;
  const finder = useRef<HTMLDivElement>(null);
  return (
    <div className="proofs">
      <PageHead title="Blockchain">
        Veja se o que foi anotado continua igual.
      </PageHead>
      <div className="stack">
        <Card title="Está tudo comprovado?">
          <Loaded query={summary}>{(result) => <Overview summary={result} />}</Loaded>
        </Card>
        <div ref={finder} className="proof-anchor">
          <Finder network={network} />
        </div>
        <Recent network={network} onOpen={() => finder.current?.scrollIntoView({ behavior: 'smooth' })} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------- 1. resumo

function Overview({ summary }: { summary: Summary }) {
  const count = (...status: Anchor['status'][]) => summary.data
    .filter((item) => status.includes(item.status)).reduce((sum, item) => sum + item.count, 0);
  const { network } = summary;
  const total = count('PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED');
  const pending = count('PENDING', 'SUBMITTED');
  const failed = count('FAILED');
  const proven = network.mode === 'real' ? network.confirmed : 0;
  const { simulated } = network;
  const elsewhere = Math.max(0, count('CONFIRMED') - proven - simulated);
  if (total === 0) {
    return <Empty title="Ainda não há o que comprovar">Quando chegar o primeiro registro, ele aparece aqui.</Empty>;
  }
  const records = (n: number) => plural(n, 'registro', 'registros');
  const [tone, Icon, answer] = failed > 0
    ? ['warn', ShieldAlert, `Não. O envio de ${records(failed)} falhou.`] as const
    // Na simulação nada fica comprovado, nem depois que a fila andar.
    : network.mode === 'simulated'
      ? ['sim', ShieldAlert, 'Não. A rede aqui é simulada e não vale como prova.'] as const
    : pending > 0
      ? ['wait', Clock, `Quase. ${records(pending)} ainda na fila.`] as const
      : proven === total
        ? ['ok', ShieldCheck, `${network.laboratory ? 'Sim, na rede de teste.' : 'Sim.'} ${records(total)} com prova.`] as const
        : simulated === total
          ? ['sim', ShieldAlert, `Ainda não de verdade: ${records(total)} só em simulação.`] as const
          : ['sim', ShieldAlert, `${proven ? 'Em parte' : 'Ainda não'}. ${records(simulated + elsewhere)} sem prova na rede atual.`] as const;
  const note = honesty(network);
  return (
    <div className="proof-overview">
      <p className={`proof-answer ${tone}`} key={answer} data-guia="provas-situacao">
        <Icon size={34} aria-hidden />
        <strong>{answer}</strong>
      </p>
      <dl className="proof-counts">
        <Count title={network.laboratory ? 'Comprovados (teste)' : 'Comprovados'} value={proven} />
        {simulated > 0 && <Count title="Só em simulação" value={simulated} />}
        {elsewhere > 0 && <Count title="Em outra rede" value={elsewhere} />}
        <Count title="Na fila" value={pending} />
        <Count title="Com falha" value={failed} />
      </dl>
      <p>
        De cada registro o sistema tira um código, como uma impressão digital do que foi escrito, e guarda esse código à parte.
        Se alguém mudar o registro depois, o código deixa de bater e dá para perceber.
      </p>
      <Notice tone={note.tone}>{note.text}</Notice>
    </div>
  );
}

function Count({ title, value }: { title: string; value: number }) {
  return (
    <div>
      <dt>{title}</dt>
      <dd>{number(value)}</dd>
    </div>
  );
}

// ------------------------------------------------------------- 2. procurar

function Finder({ network }: { network: Network | undefined }) {
  const [params, setParams] = useSearchParams();
  const chosen = (['viagem', 'lote', 'animal'] as const).find((kind) => params.get(kind)?.trim());
  const id = chosen ? params.get(chosen)!.trim() : '';
  const asked = params.get('ver') as Kind | null;
  const kind: Kind = chosen ?? (params.has('registro') ? 'codigo' : asked && ['viagem', 'lote', 'animal', 'codigo'].includes(asked) ? asked : 'viagem');
  const { setQuery } = useSearchBox();
  // A busca era da lista: dentro da prova ela esconderia os registros.
  const open = (next: 'viagem' | 'lote' | 'animal', value: string) => {
    setQuery('');
    setParams({ [next]: value });
  };
  return (
    <Card title="Abrir as provas" flush>
      <div className="proof-tabs" data-guia="provas-conferir">
        <Tabs<Kind>
          value={kind}
          tabs={[{ id: 'viagem', label: 'Viagem' }, { id: 'lote', label: 'Lote' }, { id: 'animal', label: 'Animal' }, { id: 'codigo', label: 'Código' }]}
          onChange={(next) => { setQuery(''); setParams({ ver: next }); }}
        />
      </div>
      {chosen ? <ChainView key={`${chosen}:${id}`} kind={chosen} id={id} ready={!!network} onBack={() => setParams({ ver: chosen })} />
        : kind === 'viagem' ? <Trips onOpen={(value) => open('viagem', value)} />
          : kind === 'lote' ? <Lots onOpen={(value) => open('lote', value)} />
            : kind === 'animal' ? <Animals network={network} onOpen={(value) => open('animal', value)} />
              : <Lookup network={network} />}
    </Card>
  );
}

type Option = { id: string; figure: ReactNode; title: string; detail: string; badge?: ReactNode };

const SHOWN = 8;

const optionText = (option: Option) => words(option.title, option.detail);

/** Lista de escolha, que a busca do alto filtra: um toque abre a corrente. */
function Picker({ options, guia, onOpen }: { options: Option[]; guia?: string; onOpen: (id: string) => void }) {
  const { rows: found, query, clear, elsewhere } = usePageSearch(options, optionText);
  const [limit, setLimit] = useState(SHOWN);
  useEffect(() => setLimit(SHOWN), [query]);
  return (
    <>
      {found.length === 0 ? elsewhere ? <Elsewhere /> : <Empty title={`Nada com “${query}”`} action={<Button onClick={clear}>Limpar busca</Button>} /> : (
        <ul className="proof-pick">
          {found.slice(0, limit).map((option) => (
            <li key={option.id} data-guia={guia}>
              <button type="button" onClick={() => onOpen(option.id)}>
                <span className="proof-figure">{option.figure}</span>
                <span className="proof-text">
                  <strong>{option.title}</strong>
                  <span className="soft small">{option.detail}</span>
                </span>
                {option.badge}
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.length > limit && (
        <div className="proof-more">
          <Button onClick={() => setLimit(limit + 20)}>Mostrar mais</Button>
        </div>
      )}
    </>
  );
}

function Trips({ onOpen }: { onOpen: (id: string) => void }) {
  const query = useShipments();
  return (
    <Loaded query={query}>
      {(trips) => trips.length === 0
        ? <Empty title="Nenhuma viagem ainda">Quando o gado embarcar, as provas da viagem aparecem aqui.</Empty>
        : (
          <Picker
            guia="provas-viagem"
            onOpen={onOpen}
            options={trips.map((trip) => ({
              id: trip.shipmentId,
              figure: <Truck size={24} aria-hidden />,
              title: `Para ${trip.destinationName ?? 'destino não informado'}`,
              detail: [trip.dispatchedAt ? date(trip.dispatchedAt) : null, plural(trip.animalCount, 'animal', 'animais'), label(SHIPMENT_STATUS, trip.status)]
                .filter(Boolean).join(' · '),
            }))}
          />
        )}
    </Loaded>
  );
}

function Lots({ onOpen }: { onOpen: (name: string) => void }) {
  const query = useAnimals();
  return (
    <Loaded query={query}>
      {(animals) => {
        const lots = new Map<string, number>();
        for (const animal of animals.filter(inHerd)) {
          const name = animal.herdLot?.trim();
          if (name && name !== 'Sem lote') lots.set(name, (lots.get(name) ?? 0) + 1);
        }
        return lots.size === 0
          ? <Empty title="Nenhum lote montado">Monte um lote na tela de Lotes para ver as provas dele juntas.</Empty>
          : (
            <Picker
              onOpen={onOpen}
              options={[...lots].sort(([a], [b]) => a.localeCompare(b, 'pt-BR', { numeric: true })).map(([name, total]) => ({
                id: name,
                figure: <Boxes />,
                title: name,
                detail: plural(total, 'animal', 'animais'),
              }))}
            />
          );
      }}
    </Loaded>
  );
}

function Animals({ network, onOpen }: { network: Network | undefined; onOpen: (id: string) => void }) {
  const query = useQuery({ queryKey: ['anchors', 'animals'], queryFn: () => get<Coverage>('/anchors/animals') });
  // A API só conta endossos das organizações atuais: na simulação o total não diz nada.
  const real = network?.mode === 'real';
  return (
    <Loaded query={query}>
      {({ data }) => data.length === 0
        ? <Empty title="Nenhum animal nesta propriedade">Cadastre os animais para acompanhar as provas.</Empty>
        : (
          <Picker
            onOpen={onOpen}
            options={data.map((animal) => ({
              id: animal.animalId,
              figure: <EarTag number={animal.visualTagNumber} size={34} />,
              title: animal.visualTagNumber ? `Brinco ${animal.visualTagNumber}` : 'Sem brinco',
              detail: [plural(animal.eventCount, 'registro', 'registros'),
                real ? `${number(animal.currentFabricEventCount)} com prova` : null,
                animal.lastEventAt ? `${label(EVENTS, animal.lastEventType)} em ${date(animal.lastEventAt)}` : null]
                .filter(Boolean).join(' · '),
            }))}
          />
        )}
    </Loaded>
  );
}

// ------------------------------------------------------------- a corrente

/** Quantos elos entram por vez: um lote tem centenas. */
const STEP = 30;

function ChainView({ kind, id, ready, onBack }: {
  kind: 'viagem' | 'lote' | 'animal'; id: string; ready: boolean; onBack: () => void;
}) {
  const [shown, setShown] = useState(STEP);
  const base = `/anchors/subjects/${PATHS[kind]}/${encodeURIComponent(id)}`;
  const query = useInfiniteQuery({
    queryKey: ['anchors', 'subject', kind, id],
    queryFn: ({ pageParam }) => get<Chain>(`${base}?page=${pageParam}`),
    initialPageParam: 1,
    getNextPageParam: (last) => last.data.page * last.data.pageSize < last.data.total ? last.data.page + 1 : undefined,
    refetchInterval: (state) => state.state.data?.pages[0]?.data.pending ? 5000 : false,
  });
  // Quem abre uma viagem, um lote ou um animal quer a corrente, não o resumo. Só
  // rola quando ela e o resumo de cima já têm altura.
  const box = useRef<HTMLDivElement>(null);
  const arrived = ready && !!query.data;
  useEffect(() => {
    if (arrived) box.current?.closest('.proof-anchor')?.scrollIntoView();
  }, [arrived]);
  const back = <Button small variant="quiet" icon={ArrowLeft} onClick={onBack}>Escolher outro</Button>;
  if (query.error instanceof ApiError && [400, 404].includes(query.error.status)) {
    return <Empty title="Não encontrado" action={back}>Confira se é desta fazenda. Lote que ficou sem animais não abre.</Empty>;
  }
  return (
    <Loaded query={query}>
      {({ pages }) => {
        const { data, network } = pages[0]!;
        const events = pages.flatMap((page) => page.data.events);
        const elsewhere = data.confirmed - data.proven - data.simulated;
        return (
          <div className="proof-subject" ref={box}>
            <div>{back}</div>
            <div className="proof-title">
              <div>
                <h3>{data.subject.title}</h3>
                <p className="soft small">{data.subject.detail}</p>
              </div>
              {data.subject.status && <Badge>{label(SHIPMENT_STATUS, data.subject.status)}</Badge>}
            </div>
            {data.total === 0 ? <Empty title="Nenhum registro ainda">Antes da saída não há o que comprovar.</Empty> : (
              <>
                <div className="row">
                  <Badge>{plural(data.total, 'registro', 'registros')}</Badge>
                  {data.proven > 0 && <Badge tone="ok">{number(data.proven)} com prova{network.laboratory ? ' de teste' : ''}</Badge>}
                  {data.simulated > 0 && <Badge tone="tag">{number(data.simulated)} só em simulação</Badge>}
                  {elsewhere > 0 && <Badge tone="tag">{number(elsewhere)} em outra rede</Badge>}
                  {data.pending > 0 && <Badge tone="info">{number(data.pending)} na fila</Badge>}
                  {data.failed > 0 && <Badge tone="warn">{number(data.failed)} com falha</Badge>}
                </div>
                {network.mode === 'simulated' && <Notice tone="warn">{honesty(network).text}</Notice>}
                <Receipt query={query} />
              </>
            )}
            {!!data.animals?.length && (
              <div>
                <h3>{kind === 'viagem' ? 'Animais da viagem' : 'Animais do lote'}</h3>
                {data.animals.some((animal) => animal.canOpen) && <p className="soft small">Toque no brinco para ver os registros de cada um.</p>}
                <ul className="proof-animals">
                  {data.animals.map((animal) => {
                    const content = (
                      <>
                        <EarTag number={animal.visualTagNumber} size={34} />
                        {animal.count !== null && <span className="small">{plural(animal.count, 'registro', 'registros')}</span>}
                      </>
                    );
                    return (
                      <li key={animal.animalId}>
                        {animal.canOpen
                          ? <Link to={`/provas?animal=${animal.animalId}`} aria-label={`Ver provas do brinco ${animal.visualTagNumber ?? 'sem número'}`}>{content}</Link>
                          : <span>{content}</span>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <ol className="chain">
              {events.slice(0, shown).map((event, index) => (
                <ChainLink key={event.eventId} event={event} network={network} base={base} index={index % STEP} showTag={kind !== 'animal'} />
              ))}
            </ol>
            {shown < data.total && (
              <Button busy={query.isFetchingNextPage}
                onClick={() => {
                  if (shown + STEP > events.length && query.hasNextPage) void query.fetchNextPage();
                  setShown(shown + STEP);
                }}>
                Mostrar mais registros
              </Button>
            )}
          </div>
        );
      }}
    </Loaded>
  );
}

function CopyCode({ title, value }: { title: string; value: string }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast('Código copiado');
    } catch {
      toast('Não deu para copiar. Selecione o código e copie.');
    }
  };
  return (
    <div className="proof-code">
      <div>
        <span className="soft small">{title}</span>
        <Code value={value} short={false} />
      </div>
      <Button small icon={Copy} onClick={copy} aria-label={`Copiar ${title.toLowerCase()}`}>Copiar</Button>
    </div>
  );
}

/** Dois elos: separados enquanto não há prova, encaixados quando há. */
function Elo() {
  return (
    <svg viewBox="-3 -3 38 38" width="30" height="30" aria-hidden>
      <g transform="rotate(-45 16 16)" fill="none" stroke="currentColor" strokeWidth="3.2">
        <rect className="elo-a" x="3" y="11" width="16" height="10" rx="5" />
        <rect className="elo-b" x="13" y="11" width="16" height="10" rx="5" />
      </g>
    </svg>
  );
}

function ChainLink({ event, network, base, index, showTag }: {
  event: ChainEvent; network: Network; base: string; index: number; showTag: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  const check = useQuery({
    queryKey: ['anchors', 'check', base, event.eventId],
    queryFn: () => get<Check>(`${base}/events/${event.eventId}`),
    enabled: asked,
  });
  return (
    <li className={stateOf(event, network)} style={{ '--delay': `${Math.min(index, 10) * 90}ms` } as CSSProperties}>
      <span className="elo"><Elo /></span>
      <div>
        <button type="button" className="chain-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="proof-text">
            <strong>{label(EVENTS, event.eventType)}{showTag && event.visualTagNumber ? ` · brinco ${event.visualTagNumber}` : ''}</strong>
            <span className="soft small">{dateTime(event.occurredAt)} · {event.recordedBy}</span>
            <span><Situation anchor={event} network={network} /></span>
          </span>
          <ChevronDown size={20} aria-hidden />
        </button>
        {open && (
          <div className="chain-body">
            <CopyCode title="Código do registro" value={event.payloadHash} />
            {event.txId && <CopyCode title={event.simulated ? 'Número do envio (simulado)' : 'Número do envio (TxID)'} value={event.txId} />}
            {event.confirmedAt && <p className="small soft">Confirmado {event.simulated ? 'na simulação ' : ''}em {dateTime(event.confirmedAt)}</p>}
            <div>
              <Button icon={ShieldCheck} busy={check.isFetching} onClick={() => (asked ? check.refetch() : setAsked(true))}>
                Conferir este registro
              </Button>
            </div>
            {check.error != null && <Notice tone="warn">{messageOf(check.error)}</Notice>}
            {check.data && !check.isFetching && <Verdict intact={check.data.data.intact} block={check.data.data.blockNumber} />}
          </div>
        )}
      </div>
    </li>
  );
}

function Verdict({ intact, block }: { intact: boolean | null | undefined; block: string | number | null }) {
  if (intact === false) {
    return <Notice tone="warn">Atenção: o que está guardado não dá mais o mesmo código. O registro foi mudado depois do envio. Avise quem cuida do sistema.</Notice>;
  }
  if (!intact) return <Notice>Não há conteúdo guardado para conferir.</Notice>;
  return <Notice tone="ok">Confere: o que está guardado dá o mesmo código.{block != null && ` Bloco ${block}.`}</Notice>;
}

// ------------------------------------------------------------- comprovante

type ChainQuery = {
  data?: { pages: Chain[] };
  hasNextPage: boolean;
  fetchNextPage: () => Promise<{ data?: { pages: Chain[] }; hasNextPage: boolean; isError: boolean; error: unknown }>;
};

/** O papel leva todos os registros, com os códigos inteiros. */
function Receipt({ query }: { query: ChainQuery }) {
  const { user } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [printed, setPrinted] = useState<{ at: string; pages: Chain[] } | null>(null);
  const print = async () => {
    setBusy(true);
    let pages = query.data!.pages;
    let more = query.hasNextPage;
    while (more) {
      const result = await query.fetchNextPage();
      if (result.isError) {
        setBusy(false);
        toast(messageOf(result.error));
        return;
      }
      pages = result.data!.pages;
      more = result.hasNextPage;
    }
    setBusy(false);
    // A consulta avisa a tela só depois: o papel leva as páginas em mãos.
    flushSync(() => setPrinted({ at: new Date().toISOString(), pages }));
    window.print();
  };
  const pages = printed?.pages ?? query.data?.pages;
  if (!pages?.[0]) return null;
  const { data, network } = pages[0];
  const events = pages.flatMap((page) => page.data.events);
  return (
    <>
      <div>
        <Button variant="primary" icon={Printer} busy={busy} onClick={print}>Imprimir comprovante</Button>
      </div>
      {createPortal(
        <div className="proof-print">
          <PrintBrand />
          <h1>Comprovante de registros</h1>
          <h2>{data.subject.title}</h2>
          <p>{data.subject.detail}{data.subject.status ? ` · ${label(SHIPMENT_STATUS, data.subject.status)}` : ''}</p>
          <p>{user.organizationName} · impresso em {printed ? dateTime(printed.at) : NONE}</p>
          <p><strong>{honesty(network).text}</strong></p>
          <p>
            {plural(data.total, 'registro', 'registros')}: {number(data.proven)} com prova{network.laboratory ? ' de teste' : ''},{' '}
            {number(data.simulated)} só em simulação, {number(data.confirmed - data.proven - data.simulated)} em outra rede,{' '}
            {number(data.pending)} na fila, {number(data.failed)} com falha.
            {events.length < data.total && ` Esta folha mostra ${number(events.length)} deles.`}
          </p>
          {!!data.animals?.length && (
            <p>Animais: {data.animals.map((animal) => `brinco ${animal.visualTagNumber ?? 'sem número'}${animal.count === null ? '' : ` (${plural(animal.count, 'registro', 'registros')})`}`).join(', ')}.</p>
          )}
          <ol>
            {events.map((event) => (
              <li key={event.eventId}>
                <strong>{label(EVENTS, event.eventType)}{event.visualTagNumber ? ` · brinco ${event.visualTagNumber}` : ''}</strong>
                <span>{dateTime(event.occurredAt)} · {event.recordedBy} · {situation(event, network).text}</span>
                <span className="mono">Código: {event.payloadHash}</span>
                {event.txId && <span className="mono">Envio: {event.txId}</span>}
              </li>
            ))}
          </ol>
        </div>,
        document.body,
      )}
    </>
  );
}

// ------------------------------------------------------------- por código

function Lookup({ network }: { network: Network | undefined }) {
  const [params, setParams] = useSearchParams();
  const id = params.get('registro')?.trim() ?? '';
  return (
    <>
      <LookupForm
        key={id}
        initial={id}
        onSearch={(value) => setParams(value ? { registro: value } : { ver: 'codigo' })}
      />
      {!id ? <Empty title="Conferir um registro">Cole o código do registro que você quer conferir.</Empty>
        : UUID.test(id)
          ? <Proof id={id} network={network} />
          : <Empty title="Código incompleto ou errado">Cole o código do registro inteiro, com os traços.</Empty>}
    </>
  );
}

function LookupForm({ initial, onSearch }: { initial: string; onSearch: (value: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <form className="filters" onSubmit={(event) => { event.preventDefault(); onSearch(value.trim()); }}>
      <Field label="Código do registro" className="grow">
        <input className="mono" value={value} onChange={(event) => setValue(event.target.value)} />
      </Field>
      <Button type="submit" variant="primary" icon={Search}>Conferir registro</Button>
    </form>
  );
}

function Proof({ id, network }: { id: string; network: Network | undefined }) {
  const query = useQuery({ queryKey: ['anchors', 'proof', id], queryFn: () => get<Anchor>(`/anchors/${id}/proof`) });
  if (query.error instanceof ApiError && query.error.status === 404) {
    return <Empty title="Registro não encontrado">Confira o código. Registro recusado ou ainda não enviado pelo celular não tem prova.</Empty>;
  }
  return (
    <Loaded query={query}>
      {(anchor) => (
        <div className="card-body break proof-lines">
          <div><Situation anchor={anchor} network={network} /></div>
          <Verdict intact={anchor.intact} block={anchor.simulated ? null : anchor.blockNumber} />
          <CopyCode title="Código do registro" value={anchor.payloadHash} />
          {anchor.txId && <CopyCode title={anchor.simulated ? 'Número do envio (simulado)' : 'Número do envio (TxID)'} value={anchor.txId} />}
          <Line title="Organizações que confirmaram">{!anchor.simulated && anchor.endorsingOrgs?.length ? anchor.endorsingOrgs.join(', ') : NONE}</Line>
          <Line title={anchor.simulated ? 'Confirmado na simulação em' : 'Confirmado em'}>{dateTime(anchor.confirmedAt)}</Line>
          {anchor.status === 'FAILED' && (
            <Notice tone="warn">
              O envio falhou. Tentativas: {number(anchor.attempt)}.
              {anchor.lastError && <div className="mono small">{anchor.lastError}</div>}
            </Notice>
          )}
        </div>
      )}
    </Loaded>
  );
}

function Line({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <div className="soft small">{title}</div>
      <div>{children}</div>
    </div>
  );
}

// ------------------------------------------------------------- 3. envios

function Recent({ network, onOpen }: { network: Network | undefined; onOpen: () => void }) {
  const query = useQuery({
    queryKey: ['anchors', 'recent'],
    queryFn: async () => (await get<{ data: Anchor[] }>('/anchors/recent?limit=50')).data,
  });
  return (
    <Card title="Últimos registros enviados" flush>
      <Loaded query={query}>
        {(rows) => rows.length === 0
          ? <Empty title="Nenhum envio ainda">Os registros do campo aparecem aqui depois de chegarem ao servidor.</Empty>
          : (
            <DataTable
              rows={rows}
              rowKey={(row) => `${row.subjectId}-${row.createdAt}`}
              noun={['registro', 'registros']}
              columns={[
                { id: 'when', label: 'Quando', sort: (row) => row.createdAt, render: (row) => dateTime(row.createdAt) },
                {
                  id: 'what',
                  label: 'O que foi anotado',
                  sort: (row) => label(EVENTS, row.eventType),
                  // Os códigos ficam em Conferir; a busca ainda acha por eles.
                  search: (row) => words(label(EVENTS, row.eventType), row.payloadHash, row.txId),
                  render: (row) => label(EVENTS, row.eventType),
                },
                { id: 'status', label: 'Situação', render: (row) => <Situation anchor={row} network={network} /> },
                { id: 'open', label: '', render: (row) => <Link className="btn small" to={`?registro=${row.subjectId}`} onClick={onOpen}>Conferir</Link> },
              ]}
            />
          )}
      </Loaded>
    </Card>
  );
}
