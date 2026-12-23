import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { ApiError, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { describe } from '../lib/describe';
import { date, dateTime, kg, NONE, number, plural, today } from '../lib/format';
import { EVENTS, label, PROBLEMS } from '../lib/labels';
import { useList, usePaddocks, useProducts } from '../lib/queries';
import type { Conflict, ConflictDetail } from '../lib/types';
import { Badge, Button, Card, Choice, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';
import { deviceName, oneByOne, outcomeOf } from './conflicts.data';

import './conflicts.css';

const problemCode = (item: Conflict) => item.code ?? item.conflict_type;

const problem = (code: string) => PROBLEMS[code] ?? {
  title: 'O servidor recusou este registro',
  fix: 'Confira o que foi anotado. Se o fato aconteceu, registre de novo do jeito certo.',
};

const UNKNOWN = 'Não informado';
/** Código interno de animal ou de registro não diz nada a quem lê. */
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const STATUS: Record<string, string> = {
  ACTIVE: 'No rebanho', QUARANTINED: 'Em quarentena', IN_TRANSIT: 'Em viagem',
  SLAUGHTERED: 'Abatido', DEAD: 'Morto', CLOSED: 'Saiu da fazenda',
};
const SHIPMENT: Record<string, string> = {
  DRAFT: 'Ainda não saiu', DISPATCHED: 'Na estrada', RECEIVED: 'Recebido',
  RECEIVED_WITH_DISCREPANCY: 'Recebido com diferença', CANCELLED: 'Cancelado',
};
const OUTCOME: Record<string, string> = { RESOLVED: 'Registrado de novo', DISCARDED: 'Descartado' };

/** Dia no fuso de quem olha, para comparar com os campos de data. */
const localDay = (instant: string) => new Date(instant).toLocaleDateString('en-CA');

function useNames() {
  const paddocks = usePaddocks().data;
  const products = useProducts(true).data;
  return {
    paddock: (id: string) => paddocks?.find((paddock) => paddock.id === id)?.name,
    product: (code: string) => products?.find((product) => product.code === code)?.name,
  };
}

export function ConflictsPage() {
  const [params] = useSearchParams();
  const view = ['resolved', 'all'].includes(params.get('situacao') ?? '') ? params.get('situacao')! : 'open';
  const query = useList<Conflict[]>(['conflicts', view], `/sync/conflicts?status=${view}`);
  return (
    <>
      <PageHead title="Pendências">Registros que o sistema não aceitou. Nada deles entrou nas fichas.</PageHead>
      <Card flush><Loaded query={query}>{(items) => <Content items={items} view={view} />}</Loaded></Card>
    </>
  );
}

function Content({ items, view }: { items: Conflict[]; view: string }) {
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<Conflict | null>(null);
  const names = useNames();
  const get = (key: string) => params.get(key) ?? '';
  const setParam = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  const kind = get('tipo');
  const person = get('pessoa');
  const device = get('aparelho');
  const from = get('de');
  const to = get('ate');
  const who = (item: Conflict) => item.actorName ?? UNKNOWN;
  const rows = items.filter((item) =>
    (!kind || problemCode(item) === kind) && (!person || who(item) === person) && (!device || item.deviceId === device) &&
    (!from || localDay(item.created_at) >= from) && (!to || localDay(item.created_at) <= to));

  const counts = new Map<string, number>();
  for (const item of items) counts.set(problemCode(item), (counts.get(problemCode(item)) ?? 0) + 1);
  const people = [...new Set(items.map(who))].sort();
  const devices = [...new Map(items.map((item) => [item.deviceId, deviceName(item)]))].sort((a, b) => a[1].localeCompare(b[1]));
  const what = (item: Conflict) => {
    const line = describe(item.detail?.eventType ?? '', item.detail?.payload, names);
    return `${label(EVENTS, item.detail?.eventType)}${line === NONE ? '' : `: ${line}`}`;
  };
  const filtered = !!(kind || person || device || from || to);

  return (
    <>
      <div className="filters conflict-filters">
        <Field label="Situação">
          <select value={view} onChange={(event) => setParam('situacao', event.target.value === 'open' ? '' : event.target.value)}>
            <option value="open">Abertas</option>
            <option value="resolved">Resolvidas</option>
            <option value="all">Todas</option>
          </select>
        </Field>
        <Field label="Problema">
          <select value={kind} onChange={(event) => setParam('tipo', event.target.value)}>
            <option value="">Todos</option>
            {[...counts].map(([code, count]) => <option key={code} value={code}>{problem(code).title} ({number(count)})</option>)}
          </select>
        </Field>
        <Field label="Quem registrou">
          <select value={person} onChange={(event) => setParam('pessoa', event.target.value)}>
            <option value="">Todos</option>
            {people.map((name) => <option key={name}>{name}</option>)}
          </select>
        </Field>
        <Field label="Aparelho">
          <select value={device} onChange={(event) => setParam('aparelho', event.target.value)}>
            <option value="">Todos</option>
            {devices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <Field label="Chegou de"><input type="date" value={from} max={to || today()} onChange={(event) => setParam('de', event.target.value)} /></Field>
        <Field label="Até"><input type="date" value={to} min={from} onChange={(event) => setParam('ate', event.target.value)} /></Field>
      </div>
      {rows.length === 0
        ? filtered
          ? <Empty title="Nenhuma pendência com esses filtros" action={<Button onClick={() => setParams(view === 'open' ? {} : { situacao: view }, { replace: true })}>Limpar filtros</Button>} />
          : view === 'resolved'
            ? <Empty title="Nenhuma pendência resolvida ainda">Quando alguém resolver uma, ela fica guardada aqui.</Empty>
            : <Empty title="Nenhuma pendência">Nada esperando sua decisão.</Empty>
        : (
          <DataTable
            rows={rows}
            rowKey={(item) => item.id}
            noun={['pendência', 'pendências']}
            onOpen={setOpen}
            columns={[
              {
                id: 'problem', label: 'O que aconteceu', sort: (item) => problem(problemCode(item)).title,
                search: (item) => `${problem(problemCode(item)).title} ${what(item)} ${problemCode(item)}`,
                render: (item) => (
                  <>
                    <strong>{problem(problemCode(item)).title}</strong>
                    <div className="soft small break">{what(item)}</div>
                  </>
                ),
              },
              {
                id: 'tag', label: 'Brinco', sort: (item) => item.visualTagNumber, search: (item) => item.visualTagNumber,
                render: (item) => item.visualTagNumber ? <EarTag number={item.visualTagNumber} size={36} /> : NONE,
              },
              {
                id: 'who', label: 'Quem', sort: who, search: (item) => `${who(item)} ${deviceName(item)}`,
                render: (item) => <>{who(item)}<div className="soft small">{deviceName(item)}</div></>,
              },
              { id: 'when', label: 'Chegou em', sort: (item) => item.created_at, search: (item) => date(item.created_at), render: (item) => dateTime(item.created_at) },
              {
                id: 'state', label: 'Situação', sort: (item) => item.status, search: (item) => item.resolvedByName,
                render: (item) => item.status === 'OPEN'
                  ? <Badge tone="warn">Aberta</Badge>
                  : <><Badge tone="ok">{OUTCOME[item.status] ?? 'Resolvida'}</Badge><div className="soft small">{item.resolvedByName}</div></>,
              },
            ]}
          />
        )}
      {open && (
        <Detail
          item={open}
          // Só conta as iguais entre as abertas que estão na lista.
          same={items.filter((item) => item.status === 'OPEN' && item.sameKey === open.sameKey).map((item) => item.id)}
          names={names}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

const Facts = ({ rows }: { rows: [string, ReactNode][] }) => (
  <dl className="facts">
    {rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
  </dl>
);

function systemRows(item: ConflictDetail): [string, ReactNode][] {
  const { animal, holder, shipment } = item.system;
  const rows: [string, ReactNode][] = [];
  if (holder) {
    rows.push(['Esse número está em', holder.animalId
      ? <Link to={`/rebanho/${holder.animalId}`}>{holder.visualTagNumber ? `Brinco ${holder.visualTagNumber}` : 'Abrir o animal'}</Link>
      : 'Outro animal']);
  }
  if (animal) {
    rows.push(['Animal', animal.visualTagNumber ? `Brinco ${animal.visualTagNumber}` : 'Sem brinco']);
    rows.push(['Situação', `${STATUS[animal.status] ?? animal.status}${animal.quarantined && animal.status !== 'QUARANTINED' ? ', em quarentena' : ''}`]);
    if (animal.withdrawalUntil && new Date(animal.withdrawalUntil) > new Date()) rows.push(['Carência até', date(animal.withdrawalUntil)]);
    rows.push(['Onde', [animal.propertyName, animal.paddockName, animal.herdLot && `lote ${animal.herdLot}`].filter(Boolean).join(', ') || NONE]);
    rows.push(['Último peso', animal.lastWeightKg === null ? NONE : `${kg(animal.lastWeightKg)} em ${date(animal.lastWeightAt)}`]);
  } else if (item.detail?.animalId) {
    rows.push(['Animal', 'O sistema não tem este animal nas suas fazendas']);
  }
  if (shipment) rows.push(['Embarque', <Link to={`/embarques/${shipment.id}`}>{SHIPMENT[shipment.status] ?? shipment.status}</Link>]);
  return rows.length ? rows : [['Registro', 'Não há nada gravado para comparar']];
}

function Detail({ item, same, names, onClose }: {
  item: Conflict;
  same: string[];
  names: Parameters<typeof describe>[2];
  onClose: () => void;
}) {
  const { user, hasRole } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const [outcome, setOutcome] = useState<'RESOLVED' | 'DISCARDED' | ''>('');
  const [note, setNote] = useState('');
  const [all, setAll] = useState(false);
  const query = useList<ConflictDetail>(['conflicts', 'one', item.id], `/sync/conflicts/${item.id}`);
  const code = problemCode(item);
  const { title, fix } = problem(code);
  const info = item.detail ?? {};
  const { effect, way } = outcomeOf(info.eventType, item.visualTagNumber ? info.animalId : null);
  const open = item.status === 'OPEN';
  const canResolve = open && hasRole('PROD', 'TECN', 'ADMO');
  const many = same.length > 1 && !oneByOne(info.eventType);
  const ready = outcome !== '' && note.trim().length >= 3;
  const line = describe(info.eventType ?? '', info.payload, names);

  const resolve = useMutation({
    mutationFn: () => all && many
      ? send('POST', '/sync/conflicts/resolve-many', { ids: same.slice(0, 100), outcome, note: note.trim() })
      : send('POST', `/sync/conflicts/${item.id}/resolve`, { outcome, note: note.trim() }),
    onSuccess: () => {
      for (const key of ['conflicts', 'dashboard', 'audit']) void client.invalidateQueries({ queryKey: [key] });
      toast(all && many ? `${number(Math.min(same.length, 100))} pendências resolvidas` : 'Pendência resolvida');
      onClose();
    },
    onError: (error) => {
      // 404: outra pessoa já resolveu; a lista precisa se atualizar.
      if (error instanceof ApiError && error.status === 404) void client.invalidateQueries({ queryKey: ['conflicts'] });
    },
  });

  return (
    <Dialog
      title={title}
      wide
      onClose={onClose}
      onSubmit={canResolve ? () => { if (ready && !resolve.isPending) resolve.mutate(); } : undefined}
      footer={(
        <>
          <Button onClick={onClose}>Fechar</Button>
          {canResolve && <Button type="submit" variant="primary" disabled={!ready} busy={resolve.isPending}>Resolver pendência</Button>}
        </>
      )}
    >
      <div className="form">
        {resolve.error && <Notice tone="warn">{messageOf(resolve.error)}</Notice>}
        <p><strong>{effect}</strong></p>
        <p>{fix}</p>
        {item.restricted && (
          <Notice tone="warn">Esta parte não aparece para você. O que foi anotado fica escondido; dá para ver quem, quando e encerrar.</Notice>
        )}
        <div className="conflict-sides">
          <section>
            <h3>{item.deviceKind === 'WEB' ? 'O que foi enviado' : 'O que o celular mandou'}</h3>
            <Facts rows={[
              ['Registro', label(EVENTS, info.eventType)],
              ['Anotado', line],
              ['Aconteceu em', info.occurredAt ? dateTime(info.occurredAt) : UNKNOWN],
              ['Quem', item.actorName ?? UNKNOWN],
              ['Aparelho', deviceName(item)],
              ['Fazenda', item.propertyName ?? UNKNOWN],
              ['Chegou ao sistema', dateTime(item.created_at)],
            ]}
            />
          </section>
          <section>
            <h3>O que o sistema tem agora</h3>
            <Loaded query={query}>{(full) => <Facts rows={systemRows(full)} />}</Loaded>
          </section>
        </div>
        {!open && (
          <Notice tone="ok">
            {OUTCOME[item.status] ?? 'Resolvida'} por {item.resolvedByName ?? UNKNOWN.toLowerCase()}
            {item.resolvedAt && ` em ${dateTime(item.resolvedAt)}`}. {item.note}
          </Notice>
        )}
        {open && way && !item.restricted && <p><Link className="btn" to={way.to}>{way.label}</Link></p>}
        {info.detail && <p className="soft small">Resposta do servidor: {info.detail.replace(ID, '').replace(/ {2,}/g, ' ')} <span className="mono">{code}</span></p>}
        {canResolve && (
          <>
            <Notice>
              Resolver não aceita o registro recusado. Ele só sai das abertas, e o que você escrever fica em{' '}
              {hasRole('PROD', 'AUDI', 'ADMO', 'ADMP') && !user.propertyIds ? <Link to="/auditoria">Quem mexeu</Link> : 'Quem mexeu'}.
            </Notice>
            <Choice
              label="O que foi feito?"
              value={outcome}
              onChange={setOutcome}
              options={[
                { value: 'RESOLVED', label: 'Registrei de novo do jeito certo' },
                { value: 'DISCARDED', label: 'Não vale, pode descartar' },
              ]}
            />
            <Field label="Anotação" hint="Pelo menos 3 letras">
              <textarea value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
            </Field>
            {many && (
              <label className="check">
                <input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} />
                <span>Resolver também as outras iguais ({plural(Math.min(same.length, 100) - 1, 'repetida', 'repetidas')})</span>
              </label>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
