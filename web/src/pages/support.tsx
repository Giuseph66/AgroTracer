import { useNavigate } from 'react-router-dom';

import { dateTime } from '../lib/format';
import { useList } from '../lib/queries';
import type { SupportSession } from '../lib/types';
import { Badge, Card, Empty, Loaded, PageHead } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';
import { HelpList, type HelpRequest } from './help-requests';

const columns: Column<SupportSession>[] = [
  { id: 'start', label: 'Entrou', render: (row) => dateTime(row.startedAt), sort: (row) => row.startedAt },
  {
    id: 'end',
    label: 'Saiu',
    // Sem saída marcada, o acesso termina sozinho no prazo.
    render: (row) => row.open ? <Badge tone="info">Aberto até {dateTime(row.expiresAt)}</Badge> : dateTime(row.endedAt ?? row.expiresAt),
  },
  { id: 'who', label: 'Quem', render: (row) => row.adminName, sort: (row) => row.adminName },
  { id: 'reason', wide: true, label: 'Motivo', render: (row) => <div className="break" style={{ minWidth: '14em' }}>{row.reason}</div> },
];

export function SupportSessions({ rows, byClient }: { rows: SupportSession[]; byClient?: boolean }) {
  const navigate = useNavigate();
  return (
    <DataTable
      rows={rows}
      rowKey={(row) => row.id}
      noun={['acesso', 'acessos']}
      onOpen={byClient ? (row) => navigate(`/clientes/${row.organizationId}`) : undefined}
      columns={byClient
        ? [{ id: 'client', label: 'Cliente', render: (row) => <strong>{row.organizationName}</strong>, sort: (row) => row.organizationName }, ...columns]
        : columns}
    />
  );
}

export function SupportPage() {
  const requests = useList<HelpRequest[]>(['platform', 'help'], '/platform/help-requests');
  const query = useList<SupportSession[]>(['platform', 'support'], '/platform/support');
  return (
    <>
      <PageHead title="Suporte">Os pedidos de ajuda dos clientes e quem entrou na conta de cada um.</PageHead>
      <div className="stack">
      <Card title="Pedidos de ajuda" flush>
        <Loaded query={requests}>{(rows) => rows.length === 0
          ? <Empty title="Nenhum pedido de ajuda">Quando um cliente pedir ajuda, o pedido aparece aqui.</Empty>
          : <HelpList rows={rows} platform />}
        </Loaded>
      </Card>
      <Card title="Acessos do suporte" flush>
        <Loaded query={query}>{(rows) => rows.length === 0
          ? <Empty title="Nenhum acesso ainda">Para entrar na conta de um cliente, abra o cliente em Clientes.</Empty>
          : <SupportSessions rows={rows} byClient />}
        </Loaded>
      </Card>
      </div>
    </>
  );
}
