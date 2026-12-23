import { Download, FolderOpen, Printer } from 'lucide-react';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';

import { useAuth } from '../../lib/auth';
import { ago, date, kg, NONE, number, plural } from '../../lib/format';
import { label, PURPOSES, SHIPMENT_STATUS } from '../../lib/labels';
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
  const named = (text: string, count: number) => count ? `${text} (${number(count)})` : text;
  return (
    <div className="stack ship-board">
      <Tabs
        value={shown}
        tabs={[
          { id: 'draft', label: named('Em preparo', drafts.length) },
          { id: 'open', label: named('Em viagem', inTransit.length) },
          { id: 'history', label: 'Encerrados' },
        ]}
        onChange={onTab}
      />
      {shown === 'draft'
        ? <Folders drafts={drafts} />
        : <Trips key={shown} history={shown === 'history'} rows={shown === 'history' ? ended : inTransit} onOpen={onOpen} />}
    </div>
  );
}

function Folders({ drafts }: { drafts: Shipment[] }) {
  const { canRecord } = useAuth();
  if (drafts.length === 0) {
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
            <Link className="card folder-card" to={`/embarques?pasta=${draft.shipmentId}`}>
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

function Trips({ history, rows: tabRows, onOpen }: { history: boolean; rows: Shipment[]; onOpen: (id: string) => void }) {
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [printing, setPrinting] = useState(false);

  const term = text.trim().toLowerCase();
  const plateTerm = term.replace(/[^a-z0-9]/g, '');
  const start = history && from ? new Date(`${from}T00:00:00-03:00`).getTime() : null;
  const end = history && to ? new Date(`${to}T23:59:59.999-03:00`).getTime() : null;
  const rows = tabRows.filter((shipment) => {
    if (term && ![shipment.originName, shipment.destinationName, shipment.gtaNumber, shipment.vehiclePlate, shipment.carrierName]
      .some((value) => value?.toLowerCase().includes(term))
      && !(plateTerm && shipment.vehiclePlate?.toLowerCase().replace(/[^a-z0-9]/g, '').includes(plateTerm))) return false;
    if (start === null && end === null) return true;
    if (!shipment.dispatchedAt) return false;
    const left = new Date(shipment.dispatchedAt).getTime();
    return (start === null || left >= start) && (end === null || left <= end);
  });

  const columns: Column<Shipment>[] = [
    {
      id: 'route',
      label: 'Rota',
      render: (row) => <>{route(row)} {row.late && <Badge tone="warn">Atrasado</Badge>}</>,
      sort: route,
    },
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
            <Stat title="Encerrados" value={tabRows.length} note="Chegaram ou foram cancelados" />
            <Stat title="Com animal faltando" value={tabRows.filter((shipment) => shipment.missingCount > 0).length} note="Não apareceu na chegada" />
          </section>
        )
        : (
          <section className="card stats" aria-label="Resumo dos embarques em viagem">
            <Stat title="Em viagem" value={tabRows.length} note="Embarques abertos" />
            <Stat title="Atrasados" value={tabRows.filter((shipment) => shipment.late).length} note="Passaram da previsão" />
            <Stat title="Sem GTA" value={tabRows.filter((shipment) => !shipment.gtaNumber).length} note="Em viagem sem guia" />
            <Stat title="Animais em viagem" value={tabRows.reduce((sum, shipment) => sum + shipment.animalCount, 0)} note="Somando os embarques abertos" />
          </section>
        )}

      <Card flush>
        <div className="filters">
          <Field label="Procurar" className="grow">
            <input value={text} placeholder="Placa, destino ou GTA" onChange={(event) => setText(event.target.value)} />
          </Field>
          {history && (
            <>
              <Field label="Saída de"><input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></Field>
              <Field label="Saída até"><input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></Field>
            </>
          )}
          {!inSupport(user) && <Button icon={Download} disabled={rows.length === 0} onClick={() => exportRows(rows)}>Baixar planilha</Button>}
          <Button icon={Printer} disabled={rows.length === 0} onClick={print}>Imprimir</Button>
        </div>
        {rows.length > 0 ? (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(row) => row.shipmentId}
            onOpen={(row) => onOpen(row.shipmentId)}
            pageSize={printing ? rows.length : undefined}
            noun={['embarque', 'embarques']}
          />
        ) : tabRows.length > 0 ? (
          <Empty title="Nenhum embarque com esse filtro">Mude a busca ou as datas.</Empty>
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

