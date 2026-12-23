import './organization.css';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Download, KeyRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError, upload, download, get, send, API_BASE } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, dateTime, NONE, plural, today } from '../lib/format';
import { STATE_LABEL, type LimitKey, type Limits, type Resource, type State } from '../lib/plan';
import { PlanUse } from '../ui/plan-use';
import { useProperties } from '../lib/queries';
import { Barn } from '../ui/field-icons';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, useToast } from '../ui/kit';
import { useBrand } from '../ui/print-brand';

type Organization = {
  legalName: string;
  tradeName: string | null;
  cnpj: string | null;
  phone: string | null;
  email: string | null;
  municipality: string | null;
  uf: string | null;
};

type OwnPlan = {
  name: string | null;
  expiresOn: string | null;
  expired: boolean;
  limits: Limits;
  usage: Record<LimitKey, number>;
  resources: { key: Resource; label: string; state: State }[];
};

type SupportAccess = {
  allowed: boolean;
  sessions: { id: string; adminName: string; reason: string; startedAt: string; endsAt: string; open: boolean; changes: number }[];
};

type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  createdBy: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

const STATES = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

/** Quem de fora alcança os dados. Cada quadro só para quem a API atende. */
export function OutsidePart() {
  const { user, hasRole, allows } = useAuth();
  const { support, propertyIds } = user;
  const integrations = hasRole('ADMO');
  // A cópia leva todas as fazendas: não sai para o suporte nem para quem só alcança algumas.
  const copy = !support && !propertyIds && hasRole('PROD', 'ADMO');
  return (
    <div className={integrations || copy ? 'grid-2' : ''}>
      <Support canChange={!support && hasRole('PROD', 'ADMO')} />
      {(integrations || copy) && (
        <div className="stack">
          {integrations && <Integrations canCreate={!support && allows('API')} />}
          {copy && <Backup />}
        </div>
      )}
    </div>
  );
}

export type OrganizationForm = Record<keyof Organization, string>;

/** Os campos mostram o que está salvo mais o que falta salvar; quem grava é a barra dos Ajustes. */
export function OrganizationPart({ draft, onChange }: { draft: Partial<OrganizationForm>; onChange: (draft: Partial<OrganizationForm>) => void }) {
  const query = useQuery({
    queryKey: ['organization'],
    queryFn: async () => (await get<{ data: Organization }>('/organization')).data,
  });
  const farms = useProperties();
  const { hasRole } = useAuth();
  return (
    <div className="org-part">
      <Card title="Dados">
        <Loaded query={query}>{(organization) => <OrganizationFields organization={organization} draft={draft} onChange={onChange} />}</Loaded>
      </Card>
      <div className="stack">
      <Logo canEdit={hasRole('ADMO', 'ADMP')} />
      {hasRole('ADMO', 'PROD', 'AUDI') && <YourPlan />}
      <Card title="Fazendas" flush action={<Link className="btn small" to="/propriedades">Abrir Propriedades</Link>}>
        <Loaded query={farms}>
          {(list) => list.length === 0
            ? <Empty title="Nenhuma fazenda cadastrada" />
            : (
              <ul className="org-farms">
                {list.map((farm) => (
                  <li key={farm.id}>
                    <i><Barn size={24} aria-hidden /></i>
                    <span><strong>{farm.name}</strong><small>{[farm.municipality, farm.uf].filter(Boolean).join(', ') || NONE}</small></span>
                    {farm.active ? <span className="soft small">{plural(farm.animalCount, 'animal', 'animais')}</span> : <Badge>Desativada</Badge>}
                  </li>
                ))}
              </ul>
            )}
        </Loaded>
      </Card>
      </div>
    </div>
  );
}

function OrganizationFields({ organization, draft, onChange }: { organization: Organization; draft: Partial<OrganizationForm>; onChange: (draft: Partial<OrganizationForm>) => void }) {
  const { hasRole } = useAuth();
  const canEdit = hasRole('ADMO', 'ADMP');
  const saved = (field: keyof Organization) => organization[field] ?? '';
  const bind = (field: keyof Organization) => ({
    disabled: !canEdit,
    value: draft[field] ?? saved(field),
    onChange: (event: { target: { value: string } }) => {
      const { [field]: _, ...rest } = draft;
      onChange(event.target.value === saved(field) ? rest : { ...rest, [field]: event.target.value });
    },
  });
  if (!canEdit) {
    return (
      <dl className="facts org-facts" data-guia="organizacao-dados">
        {([['Nome', 'legalName'], ['Nome fantasia', 'tradeName'], ['CNPJ', 'cnpj'], ['Telefone', 'phone'], ['E-mail', 'email'], ['Município', 'municipality'], ['UF', 'uf']] as const)
          .map(([name, field]) => <div key={field}><dt>{name}</dt><dd>{saved(field) || NONE}</dd></div>)}
      </dl>
    );
  }
  return (
    <div className="form" data-guia="organizacao-dados">
      <Field label="Nome"><input maxLength={160} {...bind('legalName')} /></Field>
      <Field label="Nome fantasia" hint="Se tiver"><input maxLength={160} {...bind('tradeName')} /></Field>
      <div className="form-row">
        <Field label="CNPJ" hint="Se tiver"><input className="mono" maxLength={18} {...bind('cnpj')} /></Field>
        <Field label="Telefone"><input type="tel" maxLength={30} {...bind('phone')} /></Field>
      </div>
      <Field label="E-mail"><input type="email" maxLength={120} {...bind('email')} /></Field>
      <div className="form-row">
        <Field label="Município"><input maxLength={80} {...bind('municipality')} /></Field>
        <Field label="UF">
          <select {...bind('uf')}>
            <option value="">Escolha</option>
            {STATES.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
          </select>
        </Field>
      </div>
    </div>
  );
}

function Logo({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const client = useQueryClient();
  const brand = useBrand();
  const done = (message: string) => () => {
    void client.invalidateQueries({ queryKey: ['logo'] });
    toast(message);
  };
  const sending = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 300 * 1024) throw new ApiError(413, 'o logotipo passa de 300 KB; salve em tamanho menor');
      return upload('/organization/logo', file, {});
    },
    onSuccess: done('Logotipo guardado'),
  });
  const remove = useMutation({ mutationFn: () => send('DELETE', '/organization/logo'), onSuccess: done('Logotipo tirado') });
  const error = sending.error ?? remove.error;
  return (
    <Card title="Logotipo">
      <div className="stack">
        <p className="soft">Sai com o nome da fazenda nos relatórios e impressos. PNG ou JPG, até 300 KB.</p>
        {error && <Notice tone="warn">{messageOf(error)}</Notice>}
        <Loaded query={brand}>{({ logo }) => (
          <>
            {logo ? <img className="org-logo" src={logo} alt="Logotipo atual" /> : <p>Nenhum logotipo ainda.</p>}
            {canEdit && (
              <div className="row">
                <label className="btn org-logo-pick">
                  {sending.isPending ? 'Enviando…' : logo ? 'Trocar logotipo' : 'Escolher logotipo'}
                  <input
                    type="file" accept="image/png,image/jpeg" className="sr-only" disabled={sending.isPending}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) { remove.reset(); sending.mutate(file); }
                      event.target.value = '';
                    }}
                  />
                </label>
                {logo && <Button variant="quiet" busy={remove.isPending} onClick={() => { sending.reset(); remove.mutate(); }}>Tirar logotipo</Button>}
              </div>
            )}
          </>
        )}
        </Loaded>
      </div>
    </Card>
  );
}

function Backup() {
  const copy = useMutation({
    mutationFn: () => download('/organization/backup', `copia-${today()}.json`),
  });
  return (
    <Card title="Cópia dos dados">
      <div className="options" data-guia="organizacao-copia">
        <p>Um arquivo com os cadastros, os animais, o histórico, os embarques e a lista de documentos da organização.</p>
        <p className="soft">É uma cópia para guardar. Ela não devolve os dados sozinha e não leva os arquivos anexados nem senhas.</p>
        <p className="soft">O arquivo tem nomes e telefones. Guarde em lugar seguro.</p>
        {copy.error && (
          <Notice tone="warn">
            {copy.error instanceof ApiError ? copy.error.message : 'A cópia não chegou inteira. Tente de novo.'}
          </Notice>
        )}
        {copy.isSuccess && <Notice tone="ok">Cópia baixada. Confira a pasta de downloads.</Notice>}
        <div>
          <Button icon={Download} busy={copy.isPending} onClick={() => copy.mutate()}>Baixar cópia dos dados</Button>
        </div>
      </div>
    </Card>
  );
}

function Support({ canChange }: { canChange: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const query = useQuery({
    queryKey: ['organization', 'support'],
    queryFn: async () => (await get<{ data: SupportAccess }>('/organization/support')).data,
  });
  const change = useMutation({
    mutationFn: (allowed: boolean) => send('PATCH', '/organization/support', { allowed }),
    onSuccess: async (_, allowed) => {
      await client.invalidateQueries({ queryKey: ['organization', 'support'] });
      toast(allowed ? 'Suporte liberado' : 'Suporte fechado');
    },
  });
  return (
    <Card title="Acesso do suporte">
      <Loaded query={query}>
        {({ allowed, sessions }) => (
          <div className="stack" data-guia="organizacao-suporte">
            <div className="row">
              {allowed ? <Badge tone="info">O suporte pode entrar</Badge> : <Badge tone="warn">O suporte não entra</Badge>}
            </div>
            <p>O suporte vê os dados e arruma cadastros, como pessoas e fazendas. Não registra vacina, peso ou embarque e não baixa a cópia dos dados.</p>
            <p className="soft small">Cada entrada aparece aqui, com nome e motivo. O que ele mudar e os documentos que abrir ficam em Quem mexeu.</p>
            {change.error && <Notice tone="warn">{messageOf(change.error)}</Notice>}
            {canChange && (
              <div className="stack" style={{ gap: 6 }}>
                <div>
                  <Button variant={allowed ? 'danger' : 'primary'} busy={change.isPending} onClick={() => change.mutate(!allowed)}>
                    {allowed ? 'Fechar acesso do suporte' : 'Liberar acesso do suporte'}
                  </Button>
                </div>
                {allowed && <p className="soft small">Ao fechar, quem estiver dentro sai na hora.</p>}
              </div>
            )}
            <div>
              <h3>Quem já entrou</h3>
              {sessions.length === 0
                ? <p className="soft">O suporte nunca entrou nesta conta.</p>
                : (
                  <ul className="org-list">
                    {sessions.map((item) => (
                      <li key={item.id}>
                        <div className="row">
                          <strong>{item.adminName}</strong>
                          {item.open && <Badge tone="tag">Dentro agora</Badge>}
                        </div>
                        <span className="soft small">{dateTime(item.startedAt)}{item.open ? `, pode ficar até ${dateTime(item.endsAt)}` : ''}</span>
                        <span>Motivo: {item.reason}</span>
                        <span className="soft small">{item.changes === 0 ? 'Não mudou nada' : plural(item.changes, 'mudança anotada', 'mudanças anotadas')}</span>
                      </li>
                    ))}
                  </ul>
                )}
            </div>
          </div>
        )}
      </Loaded>
    </Card>
  );
}

/** O que o plano desta conta inclui e quanto já se usa (Doc 26). */
function YourPlan() {
  const query = useQuery({
    queryKey: ['organization', 'plan'],
    queryFn: async () => (await get<{ data: OwnPlan }>('/organization/plan')).data,
  });
  return (
    <Card title="Seu plano">
      <Loaded query={query}>{(plan) => {
        const off = plan.resources.filter((resource) => resource.state !== 'USE');
        return (
          <div className="stack">
            <p>
              <strong>{plan.name ?? 'Sem plano: tudo liberado'}</strong>
              {plan.expiresOn && !plan.expired && <span className="soft"> · vale até {date(plan.expiresOn)}</span>}
            </p>
            {plan.expired && <Notice tone="warn">O plano venceu em {date(plan.expiresOn)}. Você ainda vê tudo; fale com quem cuida do sistema para renovar.</Notice>}
            <PlanUse limits={plan.limits} usage={plan.usage} />
            {off.length > 0 && (
              <ul className="plan-list">
                {off.map((resource) => (
                  <li key={resource.key}>
                    <span>{resource.label}</span>
                    <Badge tone={resource.state === 'VIEW' ? 'info' : 'warn'}>{STATE_LABEL[resource.state]}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      }}</Loaded>
    </Card>
  );
}

function Integrations({ canCreate }: { canCreate: boolean }) {
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const query = useQuery({
    queryKey: ['organization', 'api-keys'],
    queryFn: async () => (await get<{ data: ApiKey[] }>('/organization/api-keys')).data,
  });
  return (
    <Card title="Integrações">
      <div className="stack">
        <p>Uma chave deixa outro sistema seu ler os dados daqui. Com ela nada se grava.</p>
        <div>
          <p className="soft small">Quem cuida do outro sistema usa assim, trocando SUA_CHAVE:</p>
          <code className="mono small org-code">curl -H "Authorization: Bearer SUA_CHAVE" {API_BASE || window.location.origin}/v1/animals</code>
        </div>
        {canCreate && (
          <div><Button variant="primary" icon={KeyRound} onClick={() => setCreating(true)}>Criar chave</Button></div>
        )}
        <Loaded query={query}>
          {(keys) => keys.length === 0
            ? <Empty title="Nenhuma chave criada" />
            : (
              <ul className="org-list">
                {keys.map((key) => (
                  <li key={key.id}>
                    <div className="row">
                      <strong style={{ flex: 1, minWidth: 0 }}>{key.name} <span className="mono soft small">{key.prefix}…</span></strong>
                      {key.revokedAt
                        ? <Badge tone="warn">Cancelada</Badge>
                        : <Button small aria-label={`Cancelar chave ${key.name}`} onClick={() => setRevoking(key)}>Cancelar chave</Button>}
                    </div>
                    <span className="soft small">Criada em {date(key.createdAt)} por {key.createdBy}</span>
                    <span className="small">{key.lastUsedAt ? `Último uso em ${dateTime(key.lastUsedAt)}` : 'Nunca usada'}</span>
                  </li>
                ))}
              </ul>
            )}
        </Loaded>
      </div>
      {creating && <NewKey onClose={() => setCreating(false)} />}
      {revoking && <RevokeKey apiKey={revoking} onClose={() => setRevoking(null)} />}
    </Card>
  );
}

function NewKey({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState('');
  // A chave é uma credencial: vive só neste estado e some ao fechar.
  const [key, setKey] = useState('');
  const [copied, setCopied] = useState('');
  const create = useMutation({
    mutationFn: async () => {
      const made = await send<{ data: { key: string } }>('POST', '/organization/api-keys', { name: name.trim() });
      setKey(made.data.key);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ['organization', 'api-keys'] }),
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(key);
      setCopied('Chave copiada.');
    } catch {
      setCopied('Não deu para copiar. Selecione a chave e copie.');
    }
  };
  return (
    <Dialog
      title="Criar chave"
      onClose={onClose}
      onSubmit={() => {
        if (key) onClose();
        else if (!create.isPending) create.mutate();
      }}
      footer={key
        ? (
          <>
            <Button icon={Copy} onClick={() => void copy()}>Copiar chave</Button>
            <Button type="submit" variant="primary">Fechar chave</Button>
          </>
        )
        : (
          <>
            <Button onClick={onClose}>Cancelar</Button>
            <Button type="submit" variant="primary" busy={create.isPending}>Criar chave</Button>
          </>
        )}
    >
      <div className="form">
        {create.error && <Notice tone="warn">{messageOf(create.error)}</Notice>}
        {key ? (
          <>
            <Notice tone="warn">Copie agora. A chave não aparece de novo.</Notice>
            <code className="mono org-code">{key}</code>
            {copied && <p className="soft small" role="status">{copied}</p>}
          </>
        ) : (
          <Field label="Nome da chave" hint="Diga para qual sistema é.">
            <input required minLength={2} maxLength={60} autoFocus autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function RevokeKey({ apiKey, onClose }: { apiKey: ApiKey; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const revoke = useMutation({
    mutationFn: () => send('POST', `/organization/api-keys/${apiKey.id}/revoke`),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['organization', 'api-keys'] });
      toast('Chave cancelada');
      onClose();
    },
  });
  return (
    <Dialog
      title={`Cancelar a chave ${apiKey.name}?`}
      onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>Manter chave</Button>
          <Button variant="danger" busy={revoke.isPending} onClick={() => revoke.mutate()}>Cancelar chave</Button>
        </>
      )}
    >
      <div className="stack">
        {revoke.error && <Notice tone="warn">{messageOf(revoke.error)}</Notice>}
        <p>O sistema que usa esta chave para de ler os dados na hora. Não dá para desfazer.</p>
      </div>
    </Dialog>
  );
}
