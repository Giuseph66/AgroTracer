/** Planos que a plataforma vende e pedidos de fazenda (Doc 26). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { get, send } from '../lib/api';
import { dateTime } from '../lib/format';
import {
  LIMITS, limitText, offSummary, REQUEST_STATUS, requestText, STATE_LABEL,
  type FarmRequest, type LimitKey, type Plan, type ResourceInfo, type State,
} from '../lib/plan';
import { Badge, Button, Card, Choice, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';
import './plans.css';

export const useCatalog = () => useQuery({
  queryKey: ['platform', 'plans'],
  queryFn: () => get<{ data: Plan[]; resources: ResourceInfo[] }>('/platform/plans'),
});

const STATE_OPTIONS = (Object.keys(STATE_LABEL) as State[]).map((value) => ({ value, label: STATE_LABEL[value] }));

export function PlansPage() {
  const query = useCatalog();
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);
  return (
    <>
      <PageHead title="Planos" actions={<Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>Criar plano</Button>}>
        O que cada cliente pode usar e quanto. O plano de um cliente se escolhe na ficha dele.
      </PageHead>
      <Card flush>
        <Loaded query={query}>{({ data, resources }) => data.length === 0
          ? <Empty title="Nenhum plano criado">Crie o primeiro para cadastrar clientes.</Empty>
          : (
            <DataTable
              rows={data}
              rowKey={(plan) => plan.id}
              noun={['plano', 'planos']}
              onOpen={setEditing}
              columns={[
                { id: 'name', label: 'Plano', sort: (plan) => plan.name, render: (plan) => <strong>{plan.name}</strong> },
                { id: 'clients', label: 'Clientes', numeric: true, sort: (plan) => plan.clients, render: (plan) => plan.clients },
                ...LIMITS.map(({ key, label }) => ({
                  id: key, label, numeric: true, sort: (plan: Plan) => plan.limits[key],
                  render: (plan: Plan) => limitText(plan.limits[key]),
                })),
                { id: 'off', label: 'Recursos', wide: true, render: (plan) => <span className="soft small">{offSummary(plan.features, resources)}</span> },
              ]}
            />
          )}
        </Loaded>
      </Card>
      {editing && query.data && (
        <PlanDialog plan={editing === 'new' ? null : editing} resources={query.data.resources} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function PlanDialog({ plan, resources, onClose }: { plan: Plan | null; resources: ResourceInfo[]; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(plan?.name ?? '');
  const [features, setFeatures] = useState<Plan['features']>(plan?.features ?? {});
  const [limits, setLimits] = useState(() => Object.fromEntries(
    LIMITS.map(({ key }) => [key, plan?.limits[key]?.toString() ?? ''])) as Record<LimitKey, string>);
  const done = (message: string) => {
    void client.invalidateQueries({ queryKey: ['platform'] });
    toast(message);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        features,
        limits: Object.fromEntries(LIMITS.map(({ key }) => [key, limits[key] === '' ? null : Number(limits[key])])),
      };
      return plan ? send('PATCH', `/platform/plans/${plan.id}`, body) : send('POST', '/platform/plans', body);
    },
    onSuccess: () => done(plan ? 'Plano salvo' : 'Plano criado'),
  });
  const archive = useMutation({
    mutationFn: () => send('POST', `/platform/plans/${plan!.id}/archive`),
    onSuccess: () => done('Plano guardado fora da lista'),
  });
  const submit = () => {
    if (save.isPending) return;
    if (plan?.clients && !window.confirm(
      `Isto muda o que ${plan.clients === 1 ? '1 cliente usa' : `${plan.clients} clientes usam`}. Salvar?`)) return;
    save.mutate();
  };
  const error = save.error ?? archive.error;
  return (
    <Dialog
      title={plan ? `Editar ${plan.name}` : 'Criar plano'}
      wide
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" busy={save.isPending}>{plan ? 'Salvar plano' : 'Criar plano'}</Button>
      </>}
    >
      <div className="form">
        {error && <Notice tone="warn">{messageOf(error)}</Notice>}
        {!!plan?.clients && (
          <Notice>{plan.clients === 1 ? '1 cliente está' : `${plan.clients} clientes estão`} neste plano. Mudar aqui muda para todos.</Notice>
        )}
        <Field label="Nome do plano">
          <input required minLength={2} maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <h3>Quanto pode</h3>
        <div className="plan-limits">
          {LIMITS.map(({ key, label, hint }) => (
            <Field key={key} label={label} hint={hint}>
              <input
                type="number" inputMode="numeric" min={key === 'phones' || key === 'heads' ? 0 : 1} step={1} placeholder="Sem limite"
                value={limits[key]} onChange={(event) => setLimits({ ...limits, [key]: event.target.value })}
              />
            </Field>
          ))}
        </div>
        <h3>O que pode usar</h3>
        <p className="soft small">
          Só consulta: vê o que já tem, não cria nada novo. Não aparece: some das telas, sem apagar nada.
          Animais, peso, nascimento, entrada, morte e avisos todo plano tem.
        </p>
        {resources.map((resource) => (
          <div key={resource.key} className="plan-resource">
            <Choice
              label={resource.label}
              value={features[resource.key] ?? 'USE'}
              options={STATE_OPTIONS}
              onChange={(state) => setFeatures({ ...features, [resource.key]: state })}
            />
            <p className="soft small">
              {resource.hint}
              {resource.needs && `. Segue ${resources.find((item) => item.key === resource.needs)?.label}.`}
            </p>
          </div>
        ))}
        {plan && (
          <div>
            <Button
              variant="danger" busy={archive.isPending} disabled={plan.clients > 0}
              onClick={() => { if (window.confirm(`Tirar o plano ${plan.name} da lista?`)) archive.mutate(); }}
            >
              Tirar plano da lista
            </Button>
            {plan.clients > 0 && <p className="soft small">Passe os clientes para outro plano antes.</p>}
          </div>
        )}
      </div>
    </Dialog>
  );
}

export const useFarmRequests = () => useQuery({
  queryKey: ['platform', 'requests'],
  queryFn: async () => (await get<{ data: FarmRequest[] }>('/platform/property-requests')).data,
});

export function FarmRequestsPage() {
  const query = useFarmRequests();
  const [params, setParams] = useSearchParams();
  const status = params.get('situacao') ?? 'PENDING';
  return (
    <>
      <PageHead title="Pedidos de fazenda">Fazenda nova, ou mudança que troca a identidade dela, só vale depois que você autoriza.</PageHead>
      <Card flush>
        <div className="filters">
          <Field label="Situação">
            <select value={status} onChange={(event) => setParams({ situacao: event.target.value }, { replace: true })}>
              <option value="PENDING">Esperando</option>
              <option value="APPROVED">Autorizadas</option>
              <option value="DENIED">Recusadas</option>
              <option value="">Todas</option>
            </select>
          </Field>
        </div>
        <Loaded query={query}>{(list) => {
          const rows = list.filter((item) => !status || item.status === status);
          return rows.length === 0
            ? <Empty title={status === 'PENDING' ? 'Nenhum pedido esperando' : 'Nenhum pedido nesta situação'} />
            : <RequestTable rows={rows} withClient />;
        }}</Loaded>
      </Card>
    </>
  );
}

export function RequestTable({ rows, withClient }: { rows: FarmRequest[]; withClient?: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const [denying, setDenying] = useState<FarmRequest | null>(null);
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      send('POST', `/platform/property-requests/${id}/decide`, { approve, note: approve ? undefined : note.trim() }),
    onSuccess: (_, { approve }) => {
      void client.invalidateQueries({ queryKey: ['platform'] });
      toast(approve ? 'Fazenda autorizada' : 'Pedido recusado');
      setDenying(null);
    },
  });
  return (
    <>
      {decide.error && !denying && <div className="card-body"><Notice tone="warn">{messageOf(decide.error)}</Notice></div>}
      <DataTable
        rows={rows}
        rowKey={(row) => row.id}
        noun={['pedido', 'pedidos']}
        columns={[
          ...(withClient ? [{
            id: 'client', label: 'Cliente', sort: (row: FarmRequest) => row.organizationName ?? '',
            render: (row: FarmRequest) => <Link to={`/clientes/${row.organizationId}`}><strong>{row.organizationName}</strong></Link>,
          }] : []),
          { id: 'what', label: 'Pedido', wide: true, search: requestText, render: requestText },
          {
            id: 'who', label: 'Quem pediu', sort: (row) => row.requestedAt,
            render: (row) => <>{row.requestedBy}<div className="soft small">{dateTime(row.requestedAt)}</div></>,
          },
          {
            id: 'status', label: 'Situação', sort: (row) => REQUEST_STATUS[row.status],
            render: (row) => (
              <>
                <Badge tone={row.status === 'APPROVED' ? 'ok' : row.status === 'DENIED' ? 'warn' : 'tag'}>{REQUEST_STATUS[row.status]}</Badge>
                {row.note && <div className="soft small">{row.note}</div>}
              </>
            ),
          },
          {
            id: 'actions', label: '',
            render: (row) => row.status === 'PENDING' && (
              <div className="row">
                <Button
                  small variant="primary" icon={Check} busy={decide.isPending && decide.variables?.id === row.id && !denying}
                  onClick={() => { if (window.confirm(`Autorizar? ${requestText(row)}`)) decide.mutate({ id: row.id, approve: true }); }}
                >
                  Autorizar
                </Button>
                <Button small icon={X} onClick={() => { decide.reset(); setNote(''); setDenying(row); }}>Recusar</Button>
              </div>
            ),
          },
        ]}
      />
      {denying && (
        <Dialog
          title="Recusar pedido"
          onClose={() => setDenying(null)}
          onSubmit={() => { if (!decide.isPending) decide.mutate({ id: denying.id, approve: false }); }}
          footer={<>
            <Button onClick={() => setDenying(null)}>Cancelar</Button>
            <Button type="submit" variant="danger" busy={decide.isPending}>Recusar pedido</Button>
          </>}
        >
          <div className="form">
            {decide.error && <Notice tone="warn">{messageOf(decide.error)}</Notice>}
            <p>{requestText(denying)}</p>
            <Field label="Por que está recusando" hint="O cliente lê isto">
              <textarea required maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} />
            </Field>
          </div>
        </Dialog>
      )}
    </>
  );
}
