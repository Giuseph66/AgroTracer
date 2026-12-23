/** Plano de um cliente, na ficha da plataforma (Doc 26). */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { send } from '../lib/api';
import { date, dateTime } from '../lib/format';
import {
  LIMITS, limitText, STATE_LABEL,
  type LimitKey, type Limits, type Plan, type ResourceInfo, type State,
} from '../lib/plan';
import type { ClientDetail } from '../lib/types';
import { RequestTable, useCatalog, useFarmRequests } from '../pages/plans';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, useToast } from './kit';
import { PlanUse } from './plan-use';

export function ClientPlan({ client }: { client: ClientDetail }) {
  const [changing, setChanging] = useState(false);
  const catalog = useCatalog();
  const requests = useFarmRequests();
  const { plan, usage } = client;
  const mine = requests.data?.filter((item) => item.organizationId === client.id) ?? [];
  return (
    <>
      <Card
        title={plan.name ? `Plano ${plan.name}` : 'Sem plano: tudo liberado'}
        action={<Button variant="primary" onClick={() => setChanging(true)}>Mudar plano</Button>}
      >
        <div className="stack">
          {plan.expired && <Notice tone="warn">Venceu em {date(plan.expiresOn)}. O cliente só consulta e não cadastra gente nem fazenda.</Notice>}
          {!plan.expired && plan.expiresOn && <p className="soft">Vale até {date(plan.expiresOn)}.</p>}
          {client.reason && <p className="soft small">Motivo da última mudança: {client.reason}</p>}
          <PlanUse limits={plan.limits} usage={usage} />
        </div>
      </Card>
      {mine.length > 0 && (
        <Card title="Pedidos de fazenda" flush><RequestTable rows={mine} /></Card>
      )}
      <div className="grid-2">
        <Card title="O que este cliente vê">
          <ul className="plan-list">
            {client.resources.map((resource) => (
              <li key={resource.key}>
                <span>
                  {resource.label}
                  {resource.open && <span className="soft small"> (ainda aparece: há coisa aberta)</span>}
                </span>
                <Badge tone={resource.state === 'USE' ? 'ok' : resource.state === 'VIEW' ? 'info' : 'warn'}>
                  {STATE_LABEL[resource.state]}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
        <div className="stack">
          {client.outside.length > 0 && (
            <Card title="Chegou do celular fora do plano">
              <p className="soft small">Últimos 30 dias. Nada se perde: fica guardado e contado aqui.</p>
              <ul className="plan-list">
                {client.outside.map((item) => <li key={item.resource}><span>{item.label}</span><strong>{item.count}</strong></li>)}
              </ul>
            </Card>
          )}
          <Card title="Mudanças de plano">
            {client.history.length === 0
              ? <Empty title="Nunca teve plano" />
              : (
                <ul className="plan-list">
                  {client.history.map((entry) => (
                    <li key={entry.from}>
                      <span><strong>{entry.plan ?? 'Sem plano'}</strong>{entry.expiresOn && ` até ${date(entry.expiresOn)}`}</span>
                      <span className="soft small">{dateTime(entry.from)}, {entry.by}</span>
                      {entry.reason && <span className="soft small">{entry.reason}</span>}
                    </li>
                  ))}
                </ul>
              )}
          </Card>
        </div>
      </div>
      {changing && (
        <Loaded query={catalog}>
          {({ data, resources }) => <AssignDialog client={client} plans={data} resources={resources} onClose={() => setChanging(false)} />}
        </Loaded>
      )}
    </>
  );
}

type Choice = 'inherit' | 'none' | 'number';

function AssignDialog({ client, plans, resources, onClose }: {
  client: ClientDetail; plans: Plan[]; resources: ResourceInfo[]; onClose: () => void;
}) {
  const query = useQueryClient();
  const toast = useToast();
  const [planId, setPlanId] = useState(client.planId ?? '');
  const [expiresOn, setExpiresOn] = useState(client.plan.expiresOn ?? '');
  const [reason, setReason] = useState('');
  const [features, setFeatures] = useState<Partial<Record<string, State>>>(client.overrides.features ?? {});
  const [limits, setLimits] = useState(() => Object.fromEntries(LIMITS.map(({ key }) => {
    const own = client.overrides.limits?.[key];
    return [key, own === undefined ? { how: 'inherit', value: '' } : own === null ? { how: 'none', value: '' } : { how: 'number', value: String(own) }];
  })) as Record<LimitKey, { how: Choice; value: string }>);
  const plan = plans.find((item) => item.id === planId);
  const none = planId === 'none';

  const save = useMutation({
    mutationFn: () => {
      const own: Partial<Limits> = Object.fromEntries(LIMITS.flatMap(({ key }) => {
        const { how, value } = limits[key];
        return how === 'inherit' ? [] : [[key, how === 'none' ? null : Number(value)]];
      }));
      return send('PUT', `/platform/clients/${client.id}/plan`, {
        planId: none ? null : planId,
        overrides: none ? {} : { features, limits: own },
        expiresOn: none ? null : expiresOn || null,
        reason: reason.trim() || null,
        confirmNoPlan: none || undefined,
      });
    },
    onSuccess: () => {
      void query.invalidateQueries({ queryKey: ['platform'] });
      toast('Plano salvo');
      onClose();
    },
  });

  const submit = () => {
    if (save.isPending) return;
    if (none && !window.confirm('Sem plano, este cliente fica com tudo liberado e sem limite. Confirmar?')) return;
    save.mutate();
  };
  const exceptions = Object.keys(features).length + LIMITS.filter(({ key }) => limits[key].how !== 'inherit').length;

  return (
    <Dialog
      title="Mudar plano"
      wide
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button type="submit" variant="primary" busy={save.isPending}>Salvar plano</Button>
      </>}
    >
      <div className="form">
        {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
        {plans.length === 0 && <Notice>Nenhum plano criado. <Link to="/planos">Criar plano</Link></Notice>}
        <div className="form-row">
          <Field label="Plano">
            <select required value={planId} onChange={(event) => setPlanId(event.target.value)}>
              <option value="">Escolha o plano</option>
              {plans.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              <option value="none">Sem plano: tudo liberado</option>
            </select>
          </Field>
          {!none && (
            <Field label="Vale até" hint="Vazio: sem data para vencer">
              <input type="date" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} />
            </Field>
          )}
        </div>
        <Field label="Motivo da mudança" hint="Fica no histórico">
          <input maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        {plan && (
          <details open={exceptions > 0}>
            <summary>Exceções só para este cliente{exceptions > 0 && ` (${exceptions})`}</summary>
            <div className="form">
              <h3>Quanto pode</h3>
              {LIMITS.map(({ key, label }) => (
                <div className="form-row" key={key}>
                  <Field label={label}>
                    <select value={limits[key].how} onChange={(event) => setLimits({ ...limits, [key]: { ...limits[key], how: event.target.value as Choice } })}>
                      <option value="inherit">Como no plano ({limitText(plan.limits[key])})</option>
                      <option value="none">Sem limite</option>
                      <option value="number">Outro número</option>
                    </select>
                  </Field>
                  {limits[key].how === 'number' && (
                    <Field label={`Número de ${label.toLowerCase()}`}>
                      <input
                        type="number" inputMode="numeric" required min={key === 'phones' || key === 'heads' ? 0 : 1} step={1}
                        value={limits[key].value} onChange={(event) => setLimits({ ...limits, [key]: { how: 'number', value: event.target.value } })}
                      />
                    </Field>
                  )}
                </div>
              ))}
              <h3>O que pode usar</h3>
              <div className="plan-limits">
                {resources.map((resource) => (
                  <Field key={resource.key} label={resource.label}>
                    <select
                      value={features[resource.key] ?? ''}
                      onChange={(event) => setFeatures((current) => {
                        const next = { ...current };
                        if (event.target.value) next[resource.key] = event.target.value as State;
                        else delete next[resource.key];
                        return next;
                      })}
                    >
                      <option value="">Como no plano ({STATE_LABEL[plan.features[resource.key] ?? 'USE']})</option>
                      {(Object.keys(STATE_LABEL) as State[]).map((state) => <option key={state} value={state}>{STATE_LABEL[state]}</option>)}
                    </select>
                  </Field>
                ))}
              </div>
            </div>
          </details>
        )}
      </div>
    </Dialog>
  );
}
