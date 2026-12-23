import { Download, FolderOpen, Printer } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';

import { useAuth } from '../../lib/auth';
import { inPeriod, plate, shipmentIn, words } from '../../lib/find';
import { ago, date, dayOf, kg, NONE, number, plural } from '../../lib/format';
import { label, PURPOSES, SHIPMENT_STATUS } from '../../lib/labels';
import { usePageSearch, useSearchBox } from '../../lib/page-search';
import { inSupport } from '../../lib/support';
import type { Shipment } from '../../lib/types';
import { Badge, Button, Card, Empty, Field, Tabs } from '../../ui/kit';
import { DataTable, type Column } from '../../ui/table';
import { downloadCsv } from '../gta';
import { route, statusTone } from './parts';
import { MiniTrail } from './trail';

export type ListTab = 'draft' | 'open' | 'history';

export function ShipmentList({ shipments, tab, onTab, onOpen }: {
  shipments: Shipment[];
  /** Sem escolha, abre onde tem coisa para fazer. */
  tab: ListTab | null;
  onTab: (tab: ListTab) => void;
  onOpen: (id: string) => void;
}) {
  const drafts = shipments.filter((shipment) => shipment.status === 'DRAFT');
  const inTransit = shipments.filter((shipment) => shipment.status === 'DISPATCHED');
  // Pasta descartada nunca viajou: não é embarque encerrado.
  const ended = shipments.filter((shipment) => shipment.dispatchedAt && shipment.status !== 'DISPATCHED');
  const shown = tab ?? (drafts.length === 0 && inTransit.length > 0 ? 'open' : 'draft');
  // A busca do alto procura nas três abas; o número em cada uma diz onde achou.
  const listed = useMemo(() => shipments.filter((shipment) => shipment.status === 'DRAFT' || shipment.dispatchedAt), [shipments]);
  const text = useCallback((shipment: Shipment) => words(
    shipment.originName, shipment.originMunicipality, shipment.destinationName, shipment.destinationMunicipality,
    shipment.gtaNumber, shipment.gtaUf, plate(shipment.vehiclePlate), shipment.driverName, shipment.carrierName,
    shipment.purpose && label(PURPOSES, shipment.purpose), label(SHIPMENT_STATUS, shipment.status),
    shipment.dispatchedAt && date(shipment.dispatchedAt),
  ), []);
  const { rows: found, query, clear } = usePageSearch(listed, text);
  const of = (all: Shipment[]) => all.filter((shipment) => found.includes(shipment));
  const named = (name: string, all: Shipment[], always: boolean) => {
    const count = query ? of(all).length : all.length;
    return query || (always && count) ? `${name} (${number(count)})` : name;
  };
  return (
    <div className="stack ship-board">
      <Tabs
        value={shown}
        tabs={[
          { id: 'draft', label: named('Em preparo', drafts, true) },
          { id: 'open', label: named('Em viagem', inTransit, true) },
          { id: 'history', label: named('Encerrados', ended, false) },
        ]}
        onChange={onTab}
      />
      {shown === 'draft'
        ? <Folders drafts={of(drafts)} total={drafts.length} query={query} onClear={clear} />
        : (
          <Trips
            key={shown}
            history={shown === 'history'}
            all={shown === 'history' ? ended : inTransit}
            found={of(shown === 'history' ? ended : inTransit)}
            query={query}
            onClear={clear}
            onOpen={onOpen}
          />
        )}
    </div>
  );
}

function Folders({ drafts, total, query, onClear }: { drafts: Shipment[]; total: number; query: string; onClear: () => void }) {
  const { canRecord } = useAuth();
  if (drafts.length === 0 && total > 0) {
    return (
      <Card>
        <Empty title={`Nenhuma pasta em preparo com “${query}”`} action={<Button onClick={onClear}>Limpar busca</Button>}>
          O número ao lado do nome de cada aba diz onde a busca achou.
        </Empty>
      </Card>
    );
  }
  if (total === 0) {
    return (
      <Card>
        <Empty title="Nenhum embarque em preparo">
          {canRecord('SHIPMENT_DISPATCHED')
            ? 'Toque em Montar embarque para abrir uma pasta. Dá para ir juntando animais, guia e nota aos poucos: tudo fica salvo.'
            : 'Quando alguém da fazenda começar a montar um embarque, ele aparece aqui.'}
        </Empty>
      </Card>
    );
  }
  const recent = [...drafts].sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt));
  return (
    <ul className="folder-list">
      {recent.map((draft) => {
        const missing = draft.steps.at(-1)?.detail;
        const warning = draft.steps.find((step) => step.warning)?.warning;
        return (
          <li key={draft.shipmentId} data-guia="embarque-lista">
            <Link className="card folder-card" to={`/embarques?pasta=${draft.shipmentId}`} onClick={onClear}>
              <div className="folder-card-head">
                <FolderOpen size={22} aria-hidden />
                <strong className="break">{draft.destinationName ?? 'Destino a escolher'}</strong>
              </div>
              <span className="soft">
                {[
                  draft.animalCount ? plural(draft.animalCount, 'animal', 'animais') : 'nenhum animal ainda',
                  draft.purpose && label(PURPOSES, draft.purpose).toLowerCase(),
                  draft.vehiclePlate,
                ].filter(Boolean).join(', ')}
              </span>
              <MiniTrail steps={draft.steps} />
              <span className={missing || warning ? 'folder-card-note' : 'folder-card-note ready'}>{missing ?? warning ?? 'Pronta para sair.'}</span>
              <span className="soft small">Mexida {ago(draft.updatedAt ?? draft.createdAt)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Trips({ history, all, found, query, onClear, onOpen }: {
  history: boolean;
  /** Tudo da aba, para os números do resumo. */
  all: Shipment[];
  /** O que a busca do alto deixou. */
  found: Shipment[];
  query: string;
  onClear: () => void;
  onOpen: (id: string) => void;
}) {
  const { user } = useAuth();
  const { setQuery } = useSearchBox();
  const [params, setParams] = useSearchParams();
  const situation = params.get('situacao') ?? '';
  const from = params.get('de') ?? '';
  const to = params.get('ate') ?? '';
  const [printing, setPrinting] = useState(false);
  const setParam = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    // A aba aberta pode ter sido escolhida sozinha: fica marcada para o filtro não trocar de aba.
    next.set('aba', history ? 'encerrados' : 'viagem');
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  const rows = found.filter((shipment) =>
    shipmentIn(situation, shipment) && inPeriod(dayOf(shipment.dispatchedAt), from, to));
  const filtered = !!(situation || from || to);
  const clearAll = () => {
    onClear();
    setParams({ aba: history ? 'encerrados' : 'viagem' }, { replace: true });
  };
  // A busca é desta lista: dentro da pasta aberta ela esconderia os animais.
  const open = (id: string) => {
    setQuery('');
    onOpen(id);
  };

  const columns: Column<Shipment>[] = [
    {
      id: 'route',
      label: 'Rota',
      render: (row) => <>{route(row)} {row.late && <Badge tone="warn">Atrasado</Badge>}</>,
      sort: route,
    },
    { id: 'driver', label: 'Motorista', render: (row) => row.driverName ?? NONE, sort: (row) => row.driverName },
    { id: 'left', label: 'Saída', render: (row) => date(row.dispatchedAt), sort: (row) => row.dispatchedAt },
    { id: 'purpose', label: 'Finalidade', render: (row) => label(PURPOSES, row.purpose), sort: (row) => label(PURPOSES, row.purpose) },
    { id: 'plate', label: 'Placa', render: (row) => row.vehiclePlate ? <span className="mono">{row.vehiclePlate}</span> : NONE, sort: (row) => row.vehiclePlate },
    {
      id: 'gta',
      label: 'GTA',
      render: (row) => row.gtaNumber
        ? <span className="mono">{row.gtaNumber}{row.gtaUf && ` ${row.gtaUf}`}</span>
        : <Badge tone="warn">Sem GTA</Badge>,
      sort: (row) => row.gtaNumber,
    },
    { id: 'count', label: 'Animais', numeric: true, render: (row) => number(row.animalCount), sort: (row) => row.animalCount },
    { id: 'weight', label: 'Peso total', numeric: true, render: (row) => kg(row.totalWeightKg), sort: (row) => row.totalWeightKg === null ? null : Number(row.totalWeightKg) },
    {
      id: 'status',
      label: 'Situação',
      render: (row) => <Badge tone={statusTone(row.status)}>{label(SHIPMENT_STATUS, row.status)}</Badge>,
      sort: (row) => label(SHIPMENT_STATUS, row.status),
    },
  ];

  const print = () => {
    // Sem paginação na impressão: a barra de páginas não sai no papel.
    flushSync(() => setPrinting(true));
    window.print();
    setPrinting(false);
  };

  return (
    <div className="stack">
      {history
        ? (
          <section className="card stats" aria-label="Resumo dos embarques encerrados">
            <Stat title="Encerrados" value={all.length} note="Chegaram ou foram cancelados" />
            <Stat title="Com animal faltando" value={all.filter((shipment) => shipment.missingCount > 0).length} note="Não apareceu na chegada" />
          </section>
        )
        : (
          <section className="card stats" aria-label="Resumo dos embarques em viagem">
            <Stat title="Em viagem" value={all.length} note="Embarques abertos" />
            <Stat title="Atrasados" value={all.filter((shipment) => shipment.late).length} note="Passaram da previsão" />
            <Stat title="Sem GTA" value={all.filter((shipment) => !shipment.gtaNumber).length} note="Em viagem sem guia" />
            <Stat title="Animais em viagem" value={all.reduce((sum, shipment) => sum + shipment.animalCount, 0)} note="Somando os embarques abertos" />
          </section>
        )}

      <Card flush>
        <div className="filters">
          <Field label="Situação">
            <select value={situation} onChange={(event) => setParam('situacao', event.target.value)}>
              <option value="">Todas</option>
              {history
                ? (
                  <>
                    <option value="recebido">Recebido sem problema</option>
                    <option value="divergencia">Com animal faltando ou a mais</option>
                    <option value="cancelado">Cancelado</option>
                  </>
                )
                : (
                  <>
                    <option value="atrasado">Atrasado</option>
                    <option value="no-prazo">No prazo</option>
                    <option value="sem-gta">Sem GTA</option>
                  </>
                )}
            </select>
          </Field>
          <Field label="Saída de"><input type="date" value={from} max={to || undefined} onChange={(event) => setParam('de', event.target.value)} /></Field>
          <Field label="Saída até"><input type="date" value={to} min={from || undefined} onChange={(event) => setParam('ate', event.target.value)} /></Field>
          {filtered && <Button variant="quiet" onClick={clearAll}>Limpar filtros</Button>}
          {!inSupport(user) && <Button icon={Download} disabled={rows.length === 0} onClick={() => exportRows(rows)}>Baixar planilha</Button>}
          <Button icon={Printer} disabled={rows.length === 0} onClick={print}>Imprimir</Button>
        </div>
        {rows.length > 0 ? (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(row) => row.shipmentId}
            onOpen={(row) => open(row.shipmentId)}
            searchable={false}
            pageSize={printing ? rows.length : undefined}
            noun={['embarque', 'embarques']}
          />
        ) : all.length > 0 ? (
          <Empty
            title={query ? `Nenhum embarque com “${query}” aqui` : 'Nenhum embarque com esse filtro'}
            action={<Button onClick={clearAll}>{query ? 'Limpar busca e filtros' : 'Limpar filtros'}</Button>}
          />
        ) : history ? (
          <Empty title="Nenhum embarque encerrado">Os embarques aparecem aqui depois da chegada.</Empty>
        ) : (
          <Empty title="Nenhum embarque em viagem">Quando os animais saírem, a viagem aparece aqui.</Empty>
        )}
      </Card>
    </div>
  );
}

function Stat({ title, value, note }: { title: string; value: number; note: string }) {
  return (
    <div className="stat">
      <span>{title}</span>
      <strong>{number(value)}</strong>
      <small className="soft">{note}</small>
    </div>
  );
}

function exportRows(rows: Shipment[]) {
  const day = (value: string | null) => value ? date(value) : '';
  downloadCsv('embarques', [
    ['Origem', 'Destino', 'Saída', 'Finalidade', 'Transportadora', 'Placa', 'GTA', 'UF da GTA', 'Animais', 'Peso total (kg)', 'Situação', 'Previsão de chegada', 'Chegada'],
    ...rows.map((row) => [
      row.originName,
      row.destinationName ?? '',
      day(row.dispatchedAt),
      label(PURPOSES, row.purpose),
      row.carrierName ?? '',
      row.vehiclePlate ?? '',
      row.gtaNumber ?? '',
      row.gtaUf ?? '',
      String(row.animalCount),
      row.totalWeightKg === null ? '' : String(Number(row.totalWeightKg)).replace('.', ','),
      label(SHIPMENT_STATUS, row.status),
      day(row.expectedArrival),
      day(row.receivedAt),
    ]),
  ]);
}

