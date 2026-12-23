import './invoice.css';

import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, FilePlus2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { download, get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, dateTime, NONE } from '../lib/format';
import { money, totals } from '../lib/invoice';
import { Badge, Button, Card, Empty, Field, Loaded, messageOf, Notice, PageHead, Tabs, useToast } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';
import { INVOICE_WRITERS, type Draft } from './invoice-draft';

type Stored = {
  id: string; title: string; mimeType: string; createdAt: string;
  number: string | null; series: string | null; accessKey: string | null; recipientName: string | null;
  totalValue: number | null; authorized: boolean | null; issuedOn: string | null;
  shipments: { shipmentId: string; destinationName: string | null }[];
};

type Which = 'guardadas' | 'rascunhos';

export function InvoicesPage() {
  const { hasRole, sees } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const which: Which = search.get('aba') === 'rascunhos' ? 'rascunhos' : 'guardadas';
  return (
    <>
      <PageHead
        title="Nota fiscal"
        actions={hasRole(...INVOICE_WRITERS) && (
          <Button variant="primary" icon={FilePlus2} onClick={() => navigate('/nota-fiscal/rascunho/nova')}>
            Nova nota (rascunho)
          </Button>
        )}
      >
        As notas que você já guardou e os rascunhos para conferir antes de emitir.
      </PageHead>
      <div className="stack">
        <Notice tone="warn">
          <strong>Este sistema não emite nota fiscal.</strong> A nota é emitida fora. Rascunho não tem validade e não conta
          como a nota do embarque.
        </Notice>
        <Tabs<Which>
          value={which}
          onChange={(id) => setSearch(id === 'rascunhos' ? { aba: id } : {}, { replace: true })}
          tabs={[{ id: 'guardadas', label: 'Notas guardadas' }, { id: 'rascunhos', label: 'Rascunhos' }]}
        />
        {which === 'rascunhos' ? <Drafts /> : sees('DOCUMENTS') ? <StoredNotes />
          : <Empty title="Fora do seu acesso">As notas guardadas ficam em Documentos, que seu papel não inclui.</Empty>}
      </div>
    </>
  );
}

const shipmentText = (row: Stored) => row.shipments.map((trip) => trip.destinationName ?? 'Sem destino').join(', ');

function StoredNotes() {
  const toast = useToast();
  const query = useQuery({ queryKey: ['documents', 'invoices'], queryFn: async () => (await get<{ data: Stored[] }>('/invoices')).data });
  const file = useMutation({
    mutationFn: (row: Stored) => download(`/documents/${row.id}/content`, `nota-fiscal-${row.number?.replace(/\W+/g, '-') ?? ''}`),
    onError: (error) => toast(messageOf(error)),
  });
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const columns: Column<Stored>[] = [
    {
      id: 'number', label: 'Número',
      render: (row) => (row.number ? <span className="nf-nowrap">{row.number}{row.series ? ` / ${row.series}` : ''}</span> : NONE),
      search: (row) => row.number,
      sort: (row) => row.number,
    },
    { id: 'recipient', label: 'Destinatário', wide: true, render: (row) => row.recipientName ?? NONE, sort: (row) => row.recipientName },
    { id: 'issued', label: 'Emitida em', render: (row) => date(row.issuedOn), sort: (row) => row.issuedOn, search: (row) => date(row.issuedOn) },
    {
      id: 'shipment', label: 'Embarque', search: shipmentText,
      render: (row) => (row.shipments.length ? (
        <div className="nf-links">
          {row.shipments.map((trip) => (
            <Link key={trip.shipmentId} to={`/embarques?pasta=${trip.shipmentId}`}>{trip.destinationName ?? 'Sem destino'}</Link>
          ))}
        </div>
      ) : NONE),
    },
    {
      id: 'key', label: 'Chave', minor: true, search: (row) => row.accessKey,
      render: (row) => (row.accessKey ? <span className="mono nf-nowrap" title={row.accessKey}>…{row.accessKey.slice(-12)}</span> : NONE),
    },
    {
      id: 'total', label: 'Valor', numeric: true, sort: (row) => row.totalValue,
      render: (row) => (row.totalValue === null ? NONE : `R$ ${money(Math.round(row.totalValue * 100))}`),
    },
    {
      id: 'situation', label: 'O que há',
      render: (row) => (row.authorized === null ? <Badge>Só o arquivo</Badge>
        : row.authorized ? <Badge tone="ok">XML com autorização</Badge> : <Badge tone="warn">XML sem autorização</Badge>),
    },
    {
      id: 'action', label: '',
      render: (row) => (
        <Button small icon={Download} aria-label={`Baixar ${row.title}`} onClick={() => file.mutate(row)}>Baixar</Button>
      ),
    },
  ];

  return (
    <Loaded query={query}>
      {(all) => {
        if (!all.length) {
          return (
            <Card>
              <Empty title="Nenhuma nota guardada" action={<Link className="btn" to="/embarques">Abrir embarques</Link>}>
                Guarde o XML, o PDF ou a foto da nota na pasta do embarque ou em Documentos.
              </Empty>
            </Card>
          );
        }
        // Com filtro de data, nota sem data de emissão fica de fora.
        const rows = all.filter((row) => (!from && !to)
          || (!!row.issuedOn && (!from || row.issuedOn >= from) && (!to || row.issuedOn <= to)));
        return (
          <Card flush>
            <div className="filters">
              <Field label="Emitida de"><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
              <Field label="Até"><input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field>
            </div>
            {rows.length ? <DataTable rows={rows} columns={columns} rowKey={(row) => row.id} noun={['nota', 'notas']} />
              : <Empty title="Nenhuma nota nestas datas" />}
          </Card>
        );
      }}
    </Loaded>
  );
}

function Drafts() {
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['invoice-drafts'], queryFn: async () => (await get<{ data: Draft[] }>('/invoices/drafts')).data });
  const value = (row: Draft) => totals(row.data).invoice;
  const columns: Column<Draft>[] = [
    {
      id: 'recipient', label: 'Destinatário', wide: true,
      render: (row) => <strong>{row.data.recipient.name || 'Sem destinatário'}</strong>,
      sort: (row) => row.data.recipient.name || null,
    },
    { id: 'number', label: 'Número', render: (row) => row.data.number || NONE, sort: (row) => row.data.number || null },
    { id: 'issued', label: 'Emissão', render: (row) => date(row.data.issuedOn), sort: (row) => row.data.issuedOn || null, search: (row) => date(row.data.issuedOn) },
    { id: 'shipment', label: 'Embarque', render: (row) => row.destinationName ?? (row.shipmentId ? 'Sem destino' : NONE) },
    { id: 'total', label: 'Total', numeric: true, render: (row) => (value(row) === null ? NONE : `R$ ${money(value(row))}`), sort: value },
    {
      id: 'saved', label: 'Salvo em', sort: (row) => row.updatedAt,
      render: (row) => <span>{dateTime(row.updatedAt)}<span className="soft small"> · {row.updatedByName}</span></span>,
    },
    {
      id: 'open', label: '',
      render: (row) => <Link className="btn small" to={`/nota-fiscal/rascunho/${row.id}`}>Abrir</Link>,
    },
  ];
  return (
    <Loaded query={query}>
      {(rows) => (
        <Card flush>
          {rows.length ? (
            <DataTable
              rows={rows} columns={columns} rowKey={(row) => row.id} noun={['rascunho', 'rascunhos']}
              onOpen={(row) => navigate(`/nota-fiscal/rascunho/${row.id}`)}
            />
          ) : <Empty title="Nenhum rascunho">Comece por “Nova nota” e escolha o embarque.</Empty>}
        </Card>
      )}
    </Loaded>
  );
}
