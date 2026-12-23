/** Pedidos de ajuda: o cliente abre e acompanha; a plataforma responde e entra como suporte. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LifeBuoy, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime } from '../lib/format';
import { useList } from '../lib/queries';
import { inSupport } from '../lib/support';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';
import { SupportDialog } from './clients';
import './help-requests.css';
import './plans.css';

export type HelpRequest = {
  id: string; organizationId: string; organizationName: string; supportAllowed: boolean; subject: string;
  openedAt: string; openedBy: string; closedAt: string | null; lastAt: string;
  /** A última mensagem é da plataforma. */
  answered: boolean;
};

type Detail = HelpRequest & {
  messages: { id: number; author: string; fromPlatform: boolean; body: string; at: string }[];
  support: { id: string; adminName: string; startedAt: string; expiresAt: string; endedAt: string | null; open: boolean }[];
};

function Status({ request, platform }: { request: HelpRequest; platform?: boolean }) {
  if (request.closedAt) return <Badge>Encerrado</Badge>;
  if (request.answered) return <Badge tone={platform ? 'info' : 'ok'}>{platform ? 'Respondido' : 'O suporte respondeu'}</Badge>;
  return <Badge tone="tag">{platform ? 'Esperando resposta' : 'Aguardando o suporte'}</Badge>;
}

export function HelpList({ rows, platform }: { rows: HelpRequest[]; platform?: boolean }) {
  const navigate = useNavigate();
  const columns: Column<HelpRequest>[] = [
    { id: 'subject', label: 'Assunto', sort: (row) => row.subject, search: (row) => row.subject, render: (row) => <strong>{row.subject}</strong> },
    ...(platform ? [{ id: 'client', label: 'Cliente', sort: (row: HelpRequest) => row.organizationName, render: (row: HelpRequest) => row.organizationName }] : []),
    { id: 'status', label: 'Situação', render: (row) => <Status request={row} platform={platform} /> },
    { id: 'who', label: 'Quem abriu', sort: (row) => row.openedBy, render: (row) => row.openedBy },
    { id: 'last', label: 'Última mensagem', sort: (row) => row.lastAt, render: (row) => dateTime(row.lastAt) },
  ];
  return (
    <DataTable
      rows={rows}
      rowKey={(row) => row.id}
      noun={['pedido', 'pedidos']}
      onOpen={(row) => navigate(`${platform ? '/suporte' : '/ajuda'}/pedidos/${row.id}`)}
      columns={columns}
    />
  );
}

export function HelpRequestsPage() {
  const { user } = useAuth();
  const query = useList<HelpRequest[]>(['help-requests'], '/help-requests');
  const [writing, setWriting] = useState(false);
  const ask = inSupport(user) ? undefined : <Button variant="primary" icon={Plus} onClick={() => setWriting(true)}>Pedir ajuda</Button>;
  return (
    <>
      <p className="client-back"><Link to="/ajuda">Voltar para Ajuda</Link></p>
      <PageHead title="Falar com o suporte" actions={ask}>
        Escreva o que está acontecendo. A resposta aparece aqui.
      </PageHead>
      <Card flush>
        <Loaded query={query}>{(rows) => rows.length === 0
          ? <Empty title="Nenhum pedido ainda">Quando precisar, toque em Pedir ajuda.</Empty>
          : <HelpList rows={rows} />}
        </Loaded>
      </Card>
      {writing && <Write onClose={() => setWriting(false)} />}
    </>
  );
}

function Write({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState({ subject: '', body: '' });
  const open = useMutation({
    mutationFn: () => send<{ data: { id: string } }>('POST', '/help-requests', form),
    onSuccess: ({ data }) => {
      void client.invalidateQueries({ queryKey: ['help-requests'] });
      toast('Pedido enviado');
      navigate(`/ajuda/pedidos/${data.id}`);
    },
  });
  return (
    <Dialog
      title="Pedir ajuda"
      onClose={onClose}
      onSubmit={() => { if (!open.isPending) open.mutate(); }}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" busy={open.isPending}>Enviar pedido</Button>
      </>}
    >
      <div className="form">
        {open.error && <Notice tone="warn">{messageOf(open.error)}</Notice>}
        <Field label="Assunto">
          <input required minLength={3} maxLength={120} value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} />
        </Field>
        <Field label="O que aconteceu" hint="Não escreva senha nem CPF">
          <textarea required maxLength={2000} rows={5} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

export function HelpRequestPage() {
  const { requestId = '' } = useParams();
  const { user } = useAuth();
  const query = useList<Detail>(['help-requests', requestId], `/help-requests/${requestId}`);
  return (
    <>
      <p className="client-back"><Link to="/ajuda/pedidos">Voltar para os pedidos</Link></p>
      <Loaded query={query}>{(request) => <Thread request={request} base="/help-requests" readOnly={inSupport(user)} />}</Loaded>
    </>
  );
}

export function PlatformHelpRequestPage() {
  const { requestId = '' } = useParams();
  const query = useList<Detail>(['platform', 'help', requestId], `/platform/help-requests/${requestId}`);
  return (
    <>
      <p className="client-back"><Link to="/suporte">Voltar para Suporte</Link></p>
      <Loaded query={query}>{(request) => <Thread request={request} base="/platform/help-requests" platform />}</Loaded>
    </>
  );
}

function Thread({ request, base, platform, readOnly }: { request: Detail; base: string; platform?: boolean; readOnly?: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState('');
  const [entering, setEntering] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: platform ? ['platform'] : ['help-requests'] });
  const reply = useMutation({
    mutationFn: () => send('POST', `${base}/${request.id}/messages`, { body }),
    onSuccess: () => { setBody(''); void refresh(); toast('Mensagem enviada'); },
  });
  const close = useMutation({
    mutationFn: () => send('POST', `${base}/${request.id}/close`),
    onSuccess: () => { void refresh(); toast('Pedido encerrado'); },
  });
  const open = !request.closedAt && !readOnly;
  const error = reply.error ?? close.error;
  return (
    <>
      <PageHead
        title={request.subject}
        actions={<>
          {platform && open && request.supportAllowed && <Button variant="primary" icon={LifeBuoy} onClick={() => setEntering(true)}>Entrar como suporte</Button>}
          {open && (
            <Button busy={close.isPending} onClick={() => { if (window.confirm('Encerrar este pedido? O suporte aberto por ele também termina.')) close.mutate(); }}>
              Encerrar pedido
            </Button>
          )}
        </>}
      >
        {platform ? `${request.organizationName}. ` : ''}Aberto por {request.openedBy} em {dateTime(request.openedAt)}.
      </PageHead>
      <div className="stack">
        <div><Status request={request} platform={platform} /></div>
        {platform && !request.supportAllowed && !request.closedAt && <Notice>Este cliente fechou o acesso do suporte. O pedido não abre essa porta.</Notice>}
        {error && <Notice tone="warn">{messageOf(error)}</Notice>}
        <ul className="help-thread">
          {request.messages.map((message) => (
            <li key={message.id} data-mine={message.fromPlatform === !!platform || undefined}>
              <strong>{message.author}</strong> <span className="soft small">{message.fromPlatform ? 'suporte · ' : ''}{dateTime(message.at)}</span>
              <p>{message.body}</p>
            </li>
          ))}
        </ul>
        {request.support.length > 0 && (
          <Card title="Acessos do suporte neste pedido">
            <ul className="plan-list">
              {request.support.map((session) => (
                <li key={session.id}>
                  <span>{session.adminName}, {dateTime(session.startedAt)}</span>
                  {session.open
                    ? <Badge tone="info">Aberto até {dateTime(session.expiresAt)}</Badge>
                    : <span className="soft small">saiu {dateTime(session.endedAt ?? session.expiresAt)}</span>}
                </li>
              ))}
            </ul>
          </Card>
        )}
        {open && (
          <form className="form" onSubmit={(event) => { event.preventDefault(); if (!reply.isPending) reply.mutate(); }}>
            <Field label="Sua mensagem">
              <textarea required maxLength={2000} rows={3} value={body} onChange={(event) => setBody(event.target.value)} />
            </Field>
            <div><Button type="submit" variant="primary" busy={reply.isPending}>Enviar mensagem</Button></div>
          </form>
        )}
      </div>
      {entering && (
        <SupportDialog
          clientId={request.organizationId}
          clientName={request.organizationName}
          request={{ id: request.id, subject: request.subject }}
          onClose={() => setEntering(false)}
        />
      )}
    </>
  );
}
