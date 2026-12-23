import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, LifeBuoy, Lock, LockOpen, MessageCircle, Pencil, Plus } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { words } from '../lib/find';
import { date, dateTime, NONE, number, today } from '../lib/format';
import { usePageSearch } from '../lib/page-search';
import { daysLeft, LIMITS, overLimit, type LimitKey } from '../lib/plan';
import { useList } from '../lib/queries';
import type { Client, ClientDetail } from '../lib/types';
import { Badge, Button, Card, Choice, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { ClientPlan } from '../ui/client-plan';
import { AppRelease, ClientBilling, ClientHealth, ClientSetup, paymentText } from '../ui/client-service';
import { DataTable } from '../ui/table';
import { useCatalog } from './plans';
import { SupportSessions } from './support';
import './clients.css';

const TYPES = [
  { value: 'PRODUCER' as const, label: 'Produtor' },
  { value: 'SLAUGHTERHOUSE' as const, label: 'Frigorífico' },
];
const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

const nameOf = (client: Client) => client.tradeName || client.legalName;
const place = (client: Client) => [client.municipality, client.uf].filter(Boolean).join(', ');

function Status({ client }: { client: Client }) {
  return client.status === 'ACTIVE' ? <Badge tone="ok">Ativo</Badge> : <Badge tone="warn" icon={Lock}>Suspenso</Badge>;
}

/** Toda mudança na plataforma atualiza lista e detalhe. */
function usePlatform<T, V = void>(change: (input: V) => Promise<T>, onDone: (result: T) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: (result) => {
      void client.invalidateQueries({ queryKey: ['platform'] });
      onDone(result);
    },
  });
}

/** Acesso entregue à pessoa: a senha vem da API e não volta a aparecer. */
type Handover = { name: string; email: string; phone: string; password: string };
type Created = Handover & { id: string };

export function ClientsPage() {
  const query = useList<Client[]>(['platform', 'clients'], '/platform/clients');
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  return (
    <>
      <PageHead title="Clientes" actions={<Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Cadastrar cliente</Button>}>
        Quem usa o sistema. Para ver os dados de um cliente, entre como suporte.
      </PageHead>
      <AppRelease />
      <Card flush>
        <Loaded query={query}>{(list) => list.length === 0
          ? <Empty title="Nenhum cliente cadastrado">Cadastre o primeiro para criar o acesso dele.</Empty>
          : <ClientList list={list} />}
        </Loaded>
      </Card>
      {adding && <ClientForm onClose={() => setAdding(false)} onCreated={(result) => { setAdding(false); setCreated(result); }} />}
      {created && <Access title="Cliente cadastrado" access={created} onClose={() => navigate(`/clientes/${created.id}`)} />}
    </>
  );
}

/** O que pede a atenção de quem cuida da plataforma. */
function warnings(client: Client): { key: string; text: string }[] {
  const over = overLimit(client.plan.limits, client.usage);
  const left = daysLeft(client.plan.expiresOn, today());
  return [
    over.length > 0 && { key: 'limite', text: 'Acima do limite' },
    client.plan.expired && { key: 'vence', text: 'Plano vencido' },
    !client.plan.expired && left !== null && left <= 15 && { key: 'vence', text: left === 0 ? 'Vence hoje' : `Vence em ${left} ${left === 1 ? 'dia' : 'dias'}` },
    client.pendingFarms > 0 && { key: 'pedido', text: 'Pediu fazenda' },
    (client.billing.state === 'DUE_SOON' || client.billing.state === 'OVERDUE')
      && { key: 'cobranca', text: paymentText(client.billing.state, client.billing.days!) },
    client.health.idlePhones > 0 && { key: 'saude', text: 'Celular parado' },
    client.health.openRefusals > 0 && { key: 'saude', text: 'Registro recusado' },
    client.health.outdatedPhones > 0 && { key: 'versao', text: 'Aplicativo antigo' },
  ].filter(Boolean) as { key: string; text: string }[];
}

const missing = (client: Client) => client.setup.filter((step) => !step.done);

const planName = (client: Client) => client.plan.name ?? 'Sem plano: tudo liberado';

const used = (client: Client, key: LimitKey) => {
  const limit = client.plan.limits[key];
  return limit === null ? number(client.usage[key]) : `${number(client.usage[key])}/${number(limit)}`;
};

function ClientList({ list }: { list: Client[] }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get('situacao') ?? '';
  const plan = params.get('plano') ?? '';
  const warning = params.get('aviso') ?? '';
  const setParam = (key: string, value: string) => setParams((current) => {
    if (value) current.set(key, value);
    else current.delete(key);
    return current;
  }, { replace: true });
  const plans = useMemo(() => [...new Set(list.map(planName))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [list]);
  const chosen = useMemo(() => list.filter((client) => (!status || client.status === status)
    && (!plan || planName(client) === plan)
    && (!warning || (warning === 'implantar' ? missing(client).length > 0
      : warnings(client).some((item) => item.key === warning)))), [list, status, plan, warning]);
  const text = useCallback((client: Client) => words(
    client.tradeName, client.legalName, client.cnpj, client.cnpj?.replace(/\D/g, ''), client.municipality, client.uf,
    client.phone, client.email, client.status === 'ACTIVE' ? 'Ativo' : 'Suspenso', planName(client),
  ), []);
  const { rows, query, clear } = usePageSearch(chosen, text);
  return (
    <>
      <div className="filters">
        <Field label="Situação">
          <select value={status} onChange={(event) => setParam('situacao', event.target.value)}>
            <option value="">Todos</option>
            <option value="ACTIVE">Ativos</option>
            <option value="SUSPENDED">Suspensos</option>
          </select>
        </Field>
        <Field label="Plano">
          <select value={plan} onChange={(event) => setParam('plano', event.target.value)}>
            <option value="">Todos</option>
            {plans.map((name) => <option key={name}>{name}</option>)}
          </select>
        </Field>
        <Field label="Precisa de atenção">
          <select value={warning} onChange={(event) => setParam('aviso', event.target.value)}>
            <option value="">Todos</option>
            <option value="limite">Acima do limite</option>
            <option value="vence">Vencendo ou vencido</option>
            <option value="pedido">Pediu fazenda</option>
            <option value="cobranca">Pagamento a vencer ou atrasado</option>
            <option value="implantar">Falta implantar</option>
            <option value="saude">Celular parado ou recusa</option>
            <option value="versao">Aplicativo antigo</option>
          </select>
        </Field>
      </div>
      {rows.length === 0
        ? (
          <Empty
            title={query ? `Nenhum cliente com “${query}”` : 'Nada com esse filtro'}
            action={<Button onClick={() => { clear(); setParams({}, { replace: true }); }}>Ver todos</Button>}
          />
        )
        : (
          <DataTable
            rows={rows}
            rowKey={(client) => client.id}
            searchable={false}
            noun={['cliente', 'clientes']}
            onOpen={(client) => navigate(`/clientes/${client.id}`)}
            columns={[
              {
                id: 'name',
                label: 'Cliente',
                sort: nameOf,
                render: (client) => <><strong>{nameOf(client)}</strong><div className="soft small">{place(client)}</div></>,
              },
              {
                id: 'status',
                label: 'Situação',
                sort: (client) => client.status,
                render: (client) => (
                  <div className="row">
                    <Status client={client} />
                    {warnings(client).map((item) => <Badge key={item.text} tone={item.key === 'pedido' ? 'tag' : 'warn'}>{item.text}</Badge>)}
                  </div>
                ),
              },
              {
                id: 'setup',
                label: 'Implantação',
                sort: (client) => missing(client).length,
                // Quais faltam está na ficha; aqui só o tanto, para a lista caber.
                render: (client) => missing(client).length === 0
                  ? 'Completa'
                  : missing(client).length === 1 ? 'Falta 1' : `Faltam ${missing(client).length}`,
              },
              { id: 'plan', label: 'Plano', sort: planName, render: planName },
              ...LIMITS.map(({ key, label }) => ({
                id: key,
                label: key === 'phones' ? 'Com celular' : label,
                numeric: true,
                sort: (client: Client) => client.usage[key],
                render: (client: Client) => used(client, key),
              })),
              { id: 'last', label: 'Último registro', sort: (client) => client.lastRecordAt, render: (client) => dateTime(client.lastRecordAt) },
            ]}
          />
        )}
    </>
  );
}

const BLANK = { legalName: '', tradeName: '', cnpj: '', phone: '', email: '', municipality: '', uf: '', note: '' };

function ClientForm({ client, onClose, onCreated }: { client?: Client; onClose: () => void; onCreated?: (created: Created) => void }) {
  const toast = useToast();
  const [form, setForm] = useState(() => {
    const values = { ...BLANK };
    if (client) for (const key of Object.keys(BLANK) as (keyof typeof BLANK)[]) values[key] = client[key] ?? '';
    return values;
  });
  const [type, setType] = useState<Client['type']>('PRODUCER');
  const [admin, setAdmin] = useState({ name: '', email: '', phone: '' });
  const [planId, setPlanId] = useState('');
  const [farm, setFarm] = useState({ name: '', municipality: '', uf: '' });
  const catalog = useCatalog();

  const save = usePlatform(async () => {
    if (client) {
      const changed = Object.entries(form).filter(([key, value]) => value !== (client[key as keyof typeof BLANK] ?? ''));
      if (changed.length) await send('PATCH', `/platform/clients/${client.id}`, Object.fromEntries(changed));
      return null;
    }
    const { data } = await send<{ data: Client & { admin: { name: string; email: string; temporaryPassword: string } } }>(
      'POST', '/platform/clients', { ...form, type, admin, planId, property: farm });
    return { id: data.id, name: data.admin.name, email: data.admin.email, phone: admin.phone, password: data.admin.temporaryPassword };
  }, (created) => {
    if (created) onCreated?.(created);
    else {
      toast('Dados salvos');
      onClose();
    }
  });

  const input = (key: keyof typeof BLANK, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}>
      <input {...props} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
    </Field>
  );

  return (
    <Dialog
      title={client ? 'Editar cliente' : 'Cadastrar cliente'}
      wide
      onClose={onClose}
      onSubmit={() => { if (!save.isPending) save.mutate(); }}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" busy={save.isPending}>{client ? 'Salvar dados' : 'Cadastrar cliente'}</Button>
      </>}
    >
      <div className="form">
        {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
        {!client && <Choice label="Tipo de cliente" value={type} options={TYPES} onChange={setType} />}
        <div className="form-row">
          {input('legalName', 'Nome do cliente', { required: true, minLength: 2, maxLength: 160 })}
          {input('tradeName', 'Nome da fazenda ou fantasia', { maxLength: 160 })}
        </div>
        <div className="form-row">
          {input('cnpj', 'CNPJ', { maxLength: 18 })}
          {input('phone', 'Telefone', { type: 'tel', maxLength: 20 })}
          {input('email', 'E-mail do cliente', { type: 'email', maxLength: 120 })}
        </div>
        <div className="form-row">
          {input('municipality', 'Município', { maxLength: 80 })}
          <Field label="UF">
            <select value={form.uf} onChange={(event) => setForm({ ...form, uf: event.target.value })}>
              <option value="">Escolha</option>
              {UFS.map((uf) => <option key={uf}>{uf}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Anotação" hint="Só a plataforma vê">
          <textarea maxLength={2000} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
        </Field>
        {!client && (
          <>
            <h3>Quem vai administrar a conta</h3>
            <div className="form-row">
              <Field label="Nome da pessoa">
                <input required minLength={2} maxLength={120} value={admin.name} onChange={(event) => setAdmin({ ...admin, name: event.target.value })} />
              </Field>
              <Field label="E-mail para entrar">
                <input type="email" required maxLength={120} value={admin.email} onChange={(event) => setAdmin({ ...admin, email: event.target.value })} />
              </Field>
              <Field label="Celular com DDD" hint="Para o WhatsApp">
                <input type="tel" maxLength={20} value={admin.phone} onChange={(event) => setAdmin({ ...admin, phone: event.target.value })} />
              </Field>
            </div>
            <h3>Plano</h3>
            {catalog.data?.data.length === 0 && <Notice>Nenhum plano criado. <Link to="/planos">Criar plano</Link></Notice>}
            <Field label="Plano do cliente">
              <select required value={planId} onChange={(event) => setPlanId(event.target.value)}>
                <option value="">Escolha o plano</option>
                {catalog.data?.data.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
              </select>
            </Field>
            <h3>Primeira fazenda</h3>
            <div className="form-row">
              <Field label="Nome da fazenda">
                <input required minLength={2} maxLength={120} value={farm.name} onChange={(event) => setFarm({ ...farm, name: event.target.value })} />
              </Field>
              <Field label="Município da fazenda">
                <input required minLength={2} maxLength={80} value={farm.municipality} onChange={(event) => setFarm({ ...farm, municipality: event.target.value })} />
              </Field>
              <Field label="UF da fazenda">
                <select required value={farm.uf} onChange={(event) => setFarm({ ...farm, uf: event.target.value })}>
                  <option value="">Escolha</option>
                  {UFS.map((uf) => <option key={uf}>{uf}</option>)}
                </select>
              </Field>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** A senha provisória aparece só aqui; o sistema não mostra de novo. */
function Access({ title, access, onClose }: { title: string; access: Handover; onClose: () => void }) {
  const toast = useToast();
  const site = window.location.origin;
  // Mesma limpeza da API: algarismos, sem o 55 digitado na frente.
  const phone = access.phone.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  // A senha fica fora do texto: endereço de link vai para o histórico.
  const message = `Olá, ${access.name}. Segue o seu acesso ao Soberano.\nEndereço: ${site}\nE-mail: ${access.email}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(access.password);
      toast('Senha copiada');
    } catch {
      toast('Não deu para copiar. Anote a senha.');
    }
  };
  return (
    <Dialog
      title={title}
      onClose={() => { if (window.confirm('A senha não aparece de novo. Fechar mesmo assim?')) onClose(); }}
      footer={<>
        {phone.length >= 10 && (
          <a className="btn" href={`https://wa.me/55${phone}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={18} aria-hidden />Enviar pelo WhatsApp
          </a>
        )}
        <Button variant="primary" onClick={onClose}>Já guardei a senha</Button>
      </>}
    >
      <div className="stack">
        <dl className="facts">
          <div><dt>Endereço do site</dt><dd>{site}</dd></div>
          <div><dt>E-mail</dt><dd>{access.email}</dd></div>
          <div>
            <dt>Senha provisória</dt>
            <dd className="client-password"><code>{access.password}</code><Button small icon={Copy} onClick={() => void copy()}>Copiar senha</Button></dd>
          </div>
        </dl>
        <Notice tone="warn">Esta senha aparece só agora. Ao entrar com ela, a pessoa cria a dela.</Notice>
        <p className="soft small">A mensagem do WhatsApp leva o endereço e o e-mail. A senha não vai nela, para não ficar no histórico. Passe a senha por ligação ou pessoalmente.</p>
      </div>
    </Dialog>
  );
}

export function ClientPage() {
  const { id = '' } = useParams();
  const query = useList<ClientDetail>(['platform', 'clients', id], `/platform/clients/${id}`);
  return (
    <>
      <p className="client-back"><Link to="/clientes">Voltar para Clientes</Link></p>
      <Loaded query={query}>{(client) => <Detail client={client} />}</Loaded>
    </>
  );
}

function Detail({ client }: { client: ClientDetail }) {
  const [open, setOpen] = useState<'support' | 'edit' | 'status' | null>(null);
  const close = () => setOpen(null);
  const [resetting, setResetting] = useState<Admin | null>(null);
  const [handover, setHandover] = useState<Handover | null>(null);
  const active = client.status === 'ACTIVE';
  const facts: [string, string][] = [
    ['Nome', client.legalName],
    ['Tipo', TYPES.find((type) => type.value === client.type)?.label ?? NONE],
    ['CNPJ', client.cnpj ?? NONE],
    ['Telefone', client.phone ?? NONE],
    ['E-mail', client.email ?? NONE],
    ['Município', place(client) || NONE],
    ['Cliente desde', date(client.createdAt)],
    ['Último registro', dateTime(client.lastRecordAt)],
    ['Anotação', client.note ?? NONE],
  ];
  return (
    <>
      <PageHead
        title={nameOf(client)}
        actions={<>
          {client.supportAllowed && <Button variant="primary" icon={LifeBuoy} onClick={() => setOpen('support')}>Entrar como suporte</Button>}
          <Button icon={Pencil} onClick={() => setOpen('edit')}>Editar dados</Button>
          <Button icon={active ? Lock : LockOpen} onClick={() => setOpen('status')}>{active ? 'Suspender acesso' : 'Reativar acesso'}</Button>
        </>}
      >
        <Status client={client} />
      </PageHead>
      <div className="stack">
        {!active && (
          <Notice tone="warn">
            Suspenso desde {dateTime(client.suspendedAt)}. Ninguém deste cliente entra.
            {client.suspendReason && ` Motivo: ${client.suspendReason}`}
          </Notice>
        )}
        {!client.supportAllowed && <Notice>Este cliente fechou o acesso do suporte. Para entrar, peça que abram em Organização.</Notice>}
        <ClientSetup client={client} />
        <ClientHealth client={client} />
        <ClientBilling client={client} />
        <ClientPlan client={client} />
        <div className="grid-2">
          <Card title="Dados">
            <dl className="facts">
              {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          </Card>
          <Card title="Quem administra a conta">
            {client.admins.length === 0
              ? <Empty title="Ninguém administra esta conta">Entre como suporte e dê esse papel a alguém em Pessoas.</Empty>
              : (
                <dl className="facts">
                  {client.admins.map((person) => (
                    <div key={person.id}>
                      <dt>{person.name}{person.status !== 'ACTIVE' && ' (acesso suspenso)'}</dt>
                      <dd>{[person.email, person.phone].filter(Boolean).join(' · ') || 'Entrada por código'}</dd>
                      {person.email && (
                        <dd style={{ marginTop: 6 }}><Button small icon={KeyRound} onClick={() => setResetting(person)}>Criar senha provisória</Button></dd>
                      )}
                    </div>
                  ))}
                </dl>
              )}
          </Card>
        </div>
        <Card title="Acessos do suporte" flush>
          {client.support.length === 0
            ? <Empty title="O suporte nunca entrou nesta conta" />
            : <SupportSessions rows={client.support} />}
        </Card>
      </div>
      {open === 'edit' && <ClientForm client={client} onClose={close} />}
      {open === 'support' && <SupportDialog clientId={client.id} clientName={nameOf(client)} onClose={close} />}
      {open === 'status' && <StatusDialog client={client} onClose={close} />}
      {resetting && (
        <ResetDialog
          clientId={client.id}
          person={resetting}
          onClose={() => setResetting(null)}
          onDone={(result) => { setResetting(null); setHandover(result); }}
        />
      )}
      {handover && <Access title="Senha provisória criada" access={handover} onClose={() => setHandover(null)} />}
    </>
  );
}

type Admin = ClientDetail['admins'][number];

/** Para quem administra a conta e perdeu a senha: não há outra pessoa lá dentro para criar. */
function ResetDialog({ clientId, person, onClose, onDone }: {
  clientId: string;
  person: Admin;
  onClose: () => void;
  onDone: (result: Handover) => void;
}) {
  const reset = usePlatform(
    () => send<{ data: { email: string; temporaryPassword: string } }>('POST', `/platform/clients/${clientId}/admins/${person.id}/reset-password`),
    ({ data }) => onDone({ name: person.name, email: data.email, phone: person.phone ?? '', password: data.temporaryPassword }),
  );
  return (
    <Dialog
      title="Criar senha provisória"
      onClose={onClose}
      onSubmit={() => { if (!reset.isPending) reset.mutate(); }}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" busy={reset.isPending}>Criar senha provisória</Button>
      </>}
    >
      <div className="form">
        {reset.error && <Notice tone="warn">{messageOf(reset.error)}</Notice>}
        <p>A senha atual de <strong>{person.name}</strong> deixa de valer.</p>
        <p>A pessoa troca na primeira entrada. O cliente vê que isto foi feito.</p>
      </div>
    </Dialog>
  );
}

export function SupportDialog({ clientId, clientName, request, onClose }: {
  clientId: string;
  clientName: string;
  /** Pedido de ajuda que motivou o acesso: fica ligado a ele. */
  request?: { id: string; subject: string };
  onClose: () => void;
}) {
  const { enterSupport } = useAuth();
  const [reason, setReason] = useState(request ? `Pedido de ajuda: ${request.subject}`.slice(0, 300) : '');
  const [minutes, setMinutes] = useState('60');
  const start = useMutation({
    mutationFn: () => send<{ data: { id: string } }>('POST', `/platform/clients/${clientId}/support`, {
      reason: reason.trim(), minutes: Number(minutes), helpRequestId: request?.id,
    }),
    onSuccess: ({ data }) => enterSupport(data.id),
  });
  return (
    <Dialog
      title="Entrar como suporte"
      onClose={onClose}
      onSubmit={() => { if (!start.isPending) start.mutate(); }}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" busy={start.isPending}>Entrar como suporte</Button>
      </>}
    >
      <div className="form">
        {start.error && <Notice tone="warn">{messageOf(start.error)}</Notice>}
        <p>Você vai ver a conta de <strong>{clientName}</strong>. O cliente vê seu nome, o motivo e o horário.</p>
        <Field label="Motivo">
          <textarea required minLength={5} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <Choice
          label="Por quanto tempo" value={minutes} onChange={setMinutes}
          options={[{ value: '30', label: '30 minutos' }, { value: '60', label: '1 hora' }, { value: '120', label: '2 horas' }]}
        />
      </div>
    </Dialog>
  );
}

function StatusDialog({ client, onClose }: { client: Client; onClose: () => void }) {
  const toast = useToast();
  const active = client.status === 'ACTIVE';
  const [reason, setReason] = useState('');
  const save = usePlatform(
    () => send('PATCH', `/platform/clients/${client.id}`, active ? { status: 'SUSPENDED', suspendReason: reason.trim() } : { status: 'ACTIVE' }),
    () => {
      toast(active ? 'Acesso suspenso' : 'Acesso reativado');
      onClose();
    },
  );
  const action = active ? 'Suspender acesso' : 'Reativar acesso';
  return (
    <Dialog
      title={action}
      onClose={onClose}
      onSubmit={() => { if (!save.isPending) save.mutate(); }}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant={active ? 'danger' : 'primary'} busy={save.isPending}>{action}</Button>
      </>}
    >
      <div className="form">
        {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
        {active ? (
          <>
            <p>Ninguém de <strong>{nameOf(client)}</strong> vai entrar, nem no site nem no celular.</p>
            <p>O que for anotado no campo fica guardado no aparelho. Nada é apagado.</p>
            <Field label="Motivo">
              <textarea required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>
          </>
        ) : <p>As pessoas de <strong>{nameOf(client)}</strong> voltam a entrar no site e no celular.</p>}
      </div>
    </Dialog>
  );
}
