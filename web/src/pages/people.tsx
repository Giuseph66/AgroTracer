import { useQueryClient, useMutation } from '@tanstack/react-query';
import { Copy, KeyRound, MessageCircle, Printer, ShieldCheck, ShieldOff, UserPlus } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { send } from '../lib/api';
import { isAdmin, isFullAdmin } from '../lib/areas';
import { useAuth } from '../lib/auth';
import { dateTime, plural, phoneText } from '../lib/format';
import { useList, useProperties } from '../lib/queries';
import { ROLE_GROUPS, uiModesFor } from '../lib/roles';
import { label, ROLES } from '../lib/labels';
import { pageResource, stateOf } from '../lib/plan';
import { inSupport } from '../lib/support';
import type { Person, Principal, Role, UiMode } from '../lib/types';
import { Badge, Button, Card, Choice, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, PasswordInput, useToast } from '../ui/kit';
import { PickerField } from '../ui/picker';
import { DataTable } from '../ui/table';
import {
  driverCounts, LinkPersonDialog, LinkRecordDialog, missingInFleet, RecordField, useDriverAccess,
  useUnlinkedDrivers, type DriverPerson, type UnlinkedDriver,
} from '../ui/driver-link';
import { similarName } from '../lib/similar';

export type Member = DriverPerson & {
  /** Só algarismos, com DDD. */
  phone: string | null;
  twoStep: boolean;
  /** Celulares ligados e liberados. */
  deviceCount: number;
  /** Ocupa uma vaga de celular do plano, mesmo sem nenhum ligado hoje. */
  holdsPhone: boolean;
  /** Vazio = trabalha em todas. */
  propertyIds: string[];
};
type Code = { code: string; expiresAt: string };
type Issued = { person: Member; code?: Code; error?: string };

const digits = (value: string) => value.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((item) => b.includes(item));
const isPlatform = (user: Principal) => user.organizationType === 'FOUNDATION';

const keyOf = (role: Role) => role.id ?? role.code!;

/** Papel de administrador da organização sem corte: não se marca fazenda. */
export const seesAllFarms = (ready: string[], customIds: string[], roles: Role[] = []) => ready.includes('ADMO') ||
  roles.some((role) => customIds.includes(role.id ?? '') && role.baseRoles.includes('ADMO') && Object.keys(role.limits).length === 0);

export function PeoplePage() {
  const { user, hasRole, writes } = useAuth();
  const people = useList<Member[]>(['people'], '/admin/users');
  const roles = useList<Role[]>(['roles'], '/admin/roles');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const request = useRef(0);

  // O código é uma credencial: vive só neste estado, nunca no cache de consultas.
  // O pedido parte do clique, porque cada pedido cancela o código anterior.
  const generate = async (person: Member) => {
    const current = ++request.current;
    setIssued({ person });
    try {
      const result = await send<{ data: Code }>('POST', `/admin/users/${person.id}/pairing-code`);
      if (current === request.current) setIssued({ person, code: result.data });
    } catch (error) {
      if (current === request.current) setIssued({ person, error: messageOf(error) });
    }
  };
  const closeCode = () => {
    request.current++;
    setIssued(null);
  };

  const properties = useProperties();
  const platform = isPlatform(user);
  const support = inSupport(user);
  const manages = writes('PEOPLE');
  // Mesmas condições do menu de Papéis e acessos.
  const seesRoles = !platform && hasRole('ADMO') && stateOf(user.plan, pageResource('/papeis')) !== 'HIDE';
  const toast = useToast();
  const unlinked = useUnlinkedDrivers(manages && !platform);
  const [recording, setRecording] = useState<Member | null>(null);
  const full = isFullAdmin(user.grants);
  const several = (properties.data?.filter((item) => item.active).length ?? 0) > 1;
  const onlyDriver = (person: Member) => person.roles.every((role) => role === 'TRAN' || role === 'PUBL');
  /** Com mais de uma fazenda, a lista diz em quais cada um entra. Quem administra vê tudo; quem dirige, só a viagem. */
  const farms = (person: Member) => {
    if (person.propertyIds.length === 0 && several && !onlyDriver(person) && !seesAllFarms(person.readyRoles, person.customRoleIds, roles.data)) return 'Vê todas as fazendas';
    if (person.propertyIds.length === 0 || seesAllFarms(person.readyRoles, person.customRoleIds, roles.data)) return '';
    const names = person.propertyIds.map((id) => properties.data?.find((item) => item.id === id)?.name);
    return names.length <= 2 && names.every(Boolean) ? `Só em ${names.join(' e ')}` : `Só em ${plural(names.length, 'fazenda', 'fazendas')}`;
  };

  const locked = (person: Member) => isAdmin(person.roles) && !full;
  const open = (person: Member) => {
    if (locked(person)) toast('Só um administrador com acesso completo muda esta conta.');
    else setEditing(person);
  };

  return (
    <>
      <div className="people-content">
        <PageHead
          title={platform ? 'Equipe' : 'Pessoas'}
          actions={manages && <Button variant="primary" icon={UserPlus} onClick={() => setCreating(true)}>Cadastrar pessoa</Button>}
        >
          {platform ? 'Quem da plataforma entra no sistema.'
            : support ? 'Em suporte, o código do celular e a senha de cada pessoa ficam com a fazenda.'
              : 'Quem usa o celular no campo não precisa de e-mail nem senha, só de um código.'}
        </PageHead>
        <Card flush>
          <Loaded query={people}>{(rows) => rows.length === 0
            ? <Empty title="Ninguém cadastrado">Cadastre a primeira pessoa que vai registrar no campo.</Empty>
            : (
              <Filtered rows={rows} farms={properties.data ?? []} roles={roles.data}>{(shown) => (
                <DataTable
                  rows={shown}
                  rowKey={(person) => person.id}
                  noun={['pessoa', 'pessoas']}
                  onOpen={manages ? open : undefined}
                  columns={[
                    {
                      id: 'name',
                      label: 'Nome',
                      sort: (person) => person.name,
                      search: (person) => `${person.email ?? ''} ${person.phone ?? ''} ${person.driver?.name ?? ''}`,
                      render: (person) => (
                        <>
                          <strong data-guia="pessoa-mudar">{person.name}</strong>
                          {person.phone && <div className="soft small">{phoneText(person.phone)}</div>}
                        </>
                      ),
                    },
                    {
                      id: 'roles',
                      label: 'Papéis',
                      // A busca acha pelos papéis escondidos no "+N".
                      search: (person) => person.roleNames.join(' '),
                      render: (person) => (
                        <>
                          <span title={person.roleNames.join(', ')}>
                            {person.roleNames[0] ?? '—'}
                            {person.roleNames.length > 1 && <span className="soft"> +{person.roleNames.length - 1}</span>}
                          </span>
                          {farms(person) && <div className="soft small">{farms(person)}</div>}
                          {manages && !platform && missingInFleet(person) && <div><Badge tone="warn">Fora da frota</Badge></div>}
                        </>
                      ),
                    },
                    {
                      id: 'access',
                      label: 'Entra pelo',
                      sort: (person) => person.email ?? '',
                      render: (person) => (
                        <>
                          {person.email ? 'Site e celular' : 'Celular'}
                          <div className="soft small">
                            {person.deviceCount === 0 ? 'Nenhum ligado' : plural(person.deviceCount, 'celular ligado', 'celulares ligados')}
                          </div>
                        </>
                      ),
                    },
                    {
                      id: 'status',
                      label: 'Situação',
                      sort: (person) => person.status,
                      render: (person) => person.status === 'ACTIVE' ? <Badge tone="ok">Ativa</Badge> : <Badge tone="warn">Suspensa</Badge>,
                    },
                    ...((manages && !support) || seesRoles ? [{
                      id: 'actions',
                      label: '',
                      render: (person: Member) => (
                        <div className="row">
                          {/* Com duas etapas a API não dá código: o celular entra com a senha. */}
                          {manages && !support && person.status === 'ACTIVE' && !person.twoStep && !locked(person) &&
                            <Button small icon={KeyRound} onClick={() => void generate(person)}>Gerar código</Button>}
                          {seesRoles && (
                            <Link className="btn small quiet" to={`/papeis?pessoa=${person.id}`} aria-label={`Ver os acessos de ${person.name}`}>
                              <ShieldCheck size={16} aria-hidden />Ver acessos
                            </Link>
                          )}
                        </div>
                      ),
                    }] : []),
                  ]}
                />
              )}</Filtered>
            )}
          </Loaded>
        </Card>
        {manages && !platform && (
          <NoAccessDrivers people={people.data} unlinked={unlinked.data} />
        )}
      </div>

      {recording && <LinkRecordDialog person={recording} drivers={unlinked.data ?? []} onClose={() => setRecording(null)} />}
      {creating && (
        <PersonDialog
          roles={roles}
          onClose={() => setCreating(false)}
          onSaved={(person) => {
            setCreating(false);
            if (!person.email && !support) void generate(person);
          }}
        />
      )}
      {editing && (
        <PersonDialog
          person={editing}
          self={editing.id === user.actorId}
          roles={roles}
          onClose={() => setEditing(null)}
          onSaved={() => setEditing(null)}
          onFleet={!platform && missingInFleet(editing) ? () => { setEditing(null); setRecording(editing); } : undefined}
        />
      )}
      {issued && <CodeDialog issued={issued} onClose={closeCode} onRetry={() => void generate(issued.person)} />}
    </>
  );
}

/** Filtros de escolha da lista, guardados no endereço. O texto quem procura é o campo do alto. */
function Filtered({ rows, farms, roles, children }: {
  rows: Member[];
  farms: { id: string; name: string; active: boolean }[];
  roles: Role[] | undefined;
  children: (rows: Member[]) => ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const role = params.get('papel') ?? '';
  const status = params.get('situacao') ?? '';
  const farm = params.get('fazenda') ?? '';
  const entry = params.get('entra') ?? '';
  const set = (key: string) => (value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  // Só os papéis que alguém da lista tem, prontos e da fazenda.
  const names = [...new Set(rows.flatMap((person) => person.roleNames))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const shown = rows.filter((person) =>
    (!role || person.roleNames.includes(role)) &&
    (!status || person.status === status) &&
    // Quem não tem fazenda marcada, e quem administra tudo, trabalha em todas.
    (!farm || person.propertyIds.length === 0 || person.propertyIds.includes(farm) ||
      seesAllFarms(person.readyRoles, person.customRoleIds, roles)) &&
    (!entry || (entry === 'site' ? !!person.email : entry === 'codigo' ? !person.email
      : entry === 'com-celular' ? person.deviceCount > 0 : person.deviceCount === 0)));
  const filtered = !!(role || status || farm || entry);
  const clear = () => setParams({}, { replace: true });

  return (
    <>
      <div className="filters">
        <PickerField
          label="Papel" value={role} onChange={set('papel')}
          options={[{ value: '', label: 'Todos' }, ...(role && !names.includes(role) ? [role, ...names] : names).map((name) => ({ value: name, label: name }))]}
        />
        <PickerField
          label="Situação" value={status} onChange={set('situacao')}
          options={[{ value: '', label: 'Todas' }, { value: 'ACTIVE', label: 'Pode entrar' }, { value: 'SUSPENDED', label: 'Suspensa' }]}
        />
        {farms.length > 1 && (
          <PickerField
            label="Fazenda" value={farm} onChange={set('fazenda')}
            options={[{ value: '', label: 'Todas' }, ...farms.map((item) => ({ value: item.id, label: item.name }))]}
          />
        )}
        <PickerField
          label="Como entra" value={entry} onChange={set('entra')}
          options={[
            { value: '', label: 'Todos' }, { value: 'site', label: 'Entra pelo site' }, { value: 'codigo', label: 'Só com código no celular' },
            { value: 'com-celular', label: 'Com celular ligado' }, { value: 'sem-celular', label: 'Sem celular ligado' },
          ]}
        />
        {filtered && shown.length > 0 && <Button onClick={clear}>Limpar filtros</Button>}
      </div>
      {shown.length === 0
        ? <Empty title="Ninguém com esses filtros" action={<Button onClick={clear}>Limpar filtros</Button>} />
        : <div>{children(shown)}</div>}
    </>
  );
}

/** Motoristas da frota que não entram no sistema: aparecem aqui para os números baterem. */
function NoAccessDrivers({ people, unlinked }: { people: Member[] | undefined; unlinked: UnlinkedDriver[] | undefined }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const { give, dialogs } = useDriverAccess(people);
  const [linking, setLinking] = useState<UnlinkedDriver | null>(null);
  const role = params.get('papel') ?? '';
  // Sem papel, situação nem fazenda, só aparecem quando o filtro não fala disso.
  const filteredOut = (role && role !== label(ROLES, 'TRAN')) || ['situacao', 'fazenda', 'entra'].some((key) => params.get(key));
  if (!people || !unlinked?.length || filteredOut) return null;
  const linked = people.filter((person) => person.driver?.active).length;

  return (
    <section style={{ marginTop: 18 }}>
      <h2>Motoristas sem acesso ao aplicativo</h2>
      <p className="soft small" style={{ margin: '4px 0 10px' }}>
        {driverCounts(linked + unlinked.length, linked)} <Link to="/frota?aba=motoristas">Ver a frota</Link>
      </p>
      <Card flush>
        <DataTable
          rows={unlinked}
          rowKey={(driver) => driver.id}
          noun={['motorista', 'motoristas']}
          columns={[
            {
              id: 'name',
              label: 'Nome',
              sort: (driver) => driver.name,
              render: (driver) => (
                <>
                  <strong>{driver.name}</strong>
                  {driver.phone && <div className="soft small">{driver.phone}</div>}
                  {people.some((person) => similarName(person.name, driver.name)) && <div className="soft small">Há uma pessoa com nome parecido</div>}
                </>
              ),
            },
            {
              id: 'from',
              label: 'De onde',
              render: (driver) => driver.carrierName ?? (driver.autonomous ? 'Autônomo' : 'Sem transportadora'),
            },
            { id: 'access', label: 'Situação', render: () => <Badge tone="info">Sem acesso ao aplicativo</Badge> },
            {
              id: 'actions',
              label: 'Ações',
              render: (driver) => (
                <div className="row">
                  {!inSupport(user) && <Button small variant="primary" icon={KeyRound} onClick={() => give(driver, false)}>Dar acesso</Button>}
                  <Button small onClick={() => setLinking(driver)}>Ligar a uma pessoa</Button>
                </div>
              ),
            },
          ]}
        />
      </Card>
      {dialogs}
      {linking && <LinkPersonDialog driver={linking} people={people} onClose={() => setLinking(null)} />}
    </section>
  );
}

export function PersonDialog({ person, self, roles, onClose, onSaved, onFleet }: {
  person?: Member;
  self?: boolean;
  roles: ReturnType<typeof useList<Role[]>>;
  onClose: () => void;
  onSaved: (person: Member) => void;
  /** Motorista que ainda não tem cadastro na frota. */
  onFleet?: () => void;
}) {
  const { user } = useAuth();
  const platform = isPlatform(user);
  // A API também recusa: papel de administração só passa pela mão de quem administra tudo.
  const full = isFullAdmin(user.grants);
  // Em suporte não se mexe em entrada de ninguém nem no papel de administrador.
  const support = inSupport(user);
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(person?.name ?? '');
  const [phone, setPhone] = useState(person?.phone ? phoneText(person.phone) : '');
  const [use, setUse] = useState<'phone' | 'site'>(platform && !support ? 'site' : 'phone');
  const [email, setEmail] = useState(person?.email ?? '');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<Person['status']>(person?.status ?? 'ACTIVE');
  const [chosen, setChosen] = useState<string[]>(person ? [...person.readyRoles, ...person.customRoleIds] : platform ? [] : ['OPER']);
  const [some, setSome] = useState(!person || person.propertyIds.length > 0);
  // Pessoa nova começa na fazenda aberta; ver todas é escolha de quem cadastra.
  const [farmIds, setFarmIds] = useState<string[]>(person?.propertyIds ?? (user.propertyId ? [user.propertyId] : []));
  const [uiMode, setUiMode] = useState<UiMode | ''>(person?.uiMode ?? '');
  const [invalid, setInvalid] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const unlinked = useUnlinkedDrivers(!platform).data ?? [];

  const site = person ? email.trim() !== '' || password !== '' : use === 'site';
  // Papel fora da lista (só outro administrador da plataforma vê) seria perdido ao salvar.
  const locked = !!roles.data && chosen.some((key) => !roles.data.some((role) => keyOf(role) === key));
  const ready = chosen.filter((key) => !roles.data?.some((role) => role.id === key));
  const customRoleIds = chosen.filter((key) => !ready.includes(key));
  const properties = useProperties();
  // A desativada em que a pessoa já está continua na lista, para não sumir ao salvar.
  const farms = properties.data?.filter((item) => item.active || person?.propertyIds.includes(item.id)) ?? [];
  const admin = seesAllFarms(ready, customRoleIds, roles.data);
  const pickFarms = !platform && (farms.length > 1 || !!person?.propertyIds.length);
  const propertyIds = some ? farmIds : [];
  // O papel próprio vale pelo que ele reúne; o motorista tem uma tela só.
  const reached = [...ready, ...customRoleIds.flatMap((id) => roles.data?.find((role) => role.id === id)?.baseRoles ?? [])];
  const pickMode = !platform && reached.some((code) => code !== 'TRAN' && code !== 'PUBL');
  const modes = uiModesFor(reached);
  // Motorista sem cadastro na frota: pergunta se algum que sobrou é esta pessoa.
  const asksRecord = !person?.driver && reached.includes('TRAN') && unlinked.length > 0;
  const similar = unlinked.some((driver) => similarName(driver.name, name));
  const record = picked ?? (similar ? '' : 'new');
  const driverId = asksRecord && record !== 'new' && record !== '' ? record : undefined;
  const mode = modes.find((item) => item.value === uiMode)?.value ?? null;

  const save = useMutation({
    mutationFn: async () => {
      // Quem administra alcança todas: nada a gravar sobre fazendas.
      const farmsChanged = pickFarms && !admin && !sameSet(propertyIds, person?.propertyIds ?? []);
      if (!person) {
        const body = {
          name: name.trim(),
          roles: ready,
          ...(customRoleIds.length ? { customRoleIds } : {}),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          ...(site ? { email: email.trim(), password } : {}),
          ...(pickFarms && !admin ? { propertyIds } : {}),
          ...(pickMode && mode ? { uiMode: mode } : {}),
          ...(driverId ? { driverId } : {}),
        };
        return (await send<{ data: Member }>('POST', '/admin/users', body)).data;
      }
      const body = {
        ...(name.trim() !== person.name ? { name: name.trim() } : {}),
        ...(email.trim() && email.trim() !== person.email ? { email: email.trim() } : {}),
        ...(password ? { password } : {}),
        ...(status !== person.status ? { status } : {}),
        ...(sameSet(ready, person.readyRoles) ? {} : { roles: ready }),
        ...(sameSet(customRoleIds, person.customRoleIds) ? {} : { customRoleIds }),
        ...(digits(phone) !== (person.phone ?? '') ? { phone: phone.trim() || null } : {}),
        ...(farmsChanged ? { propertyIds } : {}),
        ...(pickMode && roles.data && mode !== person.uiMode ? { uiMode: mode } : {}),
        ...(driverId ? { driverId } : {}),
      };
      if (Object.keys(body).length === 0) return person;
      return (await send<{ data: Member }>('PATCH', `/admin/users/${person.id}`, body)).data;
    },
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: ['people'] });
      void client.invalidateQueries({ queryKey: ['roles'] });
      void client.invalidateQueries({ queryKey: ['drivers'] });
      if (self) void client.invalidateQueries({ queryKey: ['me'] });
      toast(person ? 'Acesso salvo.' : 'Pessoa cadastrada.');
      onSaved(saved);
    },
  });

  const submit = () => {
    if (save.isPending) return;
    let problem = '';
    if (name.trim().length < 2) problem = 'Escreva o nome.';
    else if (chosen.length === 0) problem = 'Marque pelo menos um papel.';
    else if (phone.trim() && !/^[1-9]\d{9,10}$/.test(digits(phone))) problem = 'Escreva o telefone com DDD, 10 ou 11 números.';
    else if (pickFarms && !admin && some && farmIds.length === 0) problem = 'Marque pelo menos uma fazenda ou escolha Todas, até as novas.';
    else if (asksRecord && !record) problem = 'Diga se esta pessoa já está na frota.';
    else if (site && !email.trim()) problem = 'Escreva o e-mail.';
    else if (password && password.length < 8) problem = 'A senha precisa de 8 letras ou números, no mínimo.';
    else if (site && !self && !person?.email && !password) problem = 'Crie uma senha para o site.';
    setInvalid(problem);
    if (!problem) save.mutate();
  };

  const title = person ? `Mudar acesso de ${person.name}` : 'Cadastrar pessoa';
  const action = person ? 'Salvar acesso' : 'Cadastrar pessoa';

  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={save.isPending} disabled={!roles.data}>{action}</Button>
        </>
      )}
    >
      <div className="form">
        {(invalid || save.error) && <Notice tone="warn">{invalid || messageOf(save.error)}</Notice>}
        <Field label="Nome">
          <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" />
        </Field>
        <Field label="Telefone" hint="Com DDD. Serve para mandar o código pelo WhatsApp.">
          <input type="tel" maxLength={30} value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="off" />
        </Field>
        {!person && !support && (
          <Choice
            label="Vai usar"
            value={use}
            onChange={setUse}
            options={[{ value: 'phone', label: 'Só o celular' }, { value: 'site', label: 'Celular e site' }]}
          />
        )}
        {person && !person.email && !support && (
          <p className="soft small">Hoje entra com código no celular. Para entrar também no site, preencha e-mail e senha.</p>
        )}
        {person && support && (
          <p className="soft small">
            {person.email ? <>Entra com <strong className="break">{person.email}</strong>. </> : 'Entra com o código do celular. '}
            E-mail e senha quem muda é a fazenda.
          </p>
        )}
        {!support && (person || use === 'site') && (
          <div className="form-row">
            <Field label="E-mail">
              <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="off" />
            </Field>
            {!self && (
              <Field
                label={person?.email ? 'Nova senha provisória' : 'Senha provisória'}
                hint={`${person?.email ? 'Vazio mantém a atual.' : 'No mínimo 8.'} A pessoa troca na primeira entrada.`}
              >
                <PasswordInput value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
              </Field>
            )}
          </div>
        )}
        {self && (
          <p className="soft small">Sua senha e a verificação em duas etapas mudam em <Link to="/perfil">Meu perfil</Link>.</p>
        )}
        <Loaded query={roles}>{(list) => {
          const grouped = ROLE_GROUPS.flatMap((group) => Object.keys(group.roles));
          const groups = [
            ...ROLE_GROUPS.map((group) => ({ title: group.title, roles: list.filter((role) => role.code && role.code in group.roles).map((role) => ({ ...role, description: group.roles[role.code!]! })) })),
            { title: 'Outros', roles: list.filter((role) => role.code && !grouped.includes(role.code)) },
          ].filter((group) => group.roles.length > 0);
          // O papel feito para esta fazenda é o que mais se usa: vem primeiro.
          const custom = list.filter((role) => role.custom);
          if (custom.length) groups.unshift({ title: 'Papéis da fazenda', roles: custom });
          return (
            <fieldset style={{ border: 0, padding: 0, margin: 0 }} disabled={locked}>
              <legend style={{ fontWeight: 600, fontSize: 'calc(14px * var(--fs))', padding: 0 }}>Papéis</legend>
              {groups.map((group) => (
                <div key={group.title} role="group" aria-label={group.title}>
                  <h3 className="soft" style={{ marginTop: 10 }}>{group.title}</h3>
                  {group.roles.map((role) => {
                    const key = keyOf(role);
                    const barred = isAdmin(role.baseRoles) && (support || !full);
                    return (
                      <label key={key} className="check">
                        <input
                          type="checkbox"
                          disabled={barred}
                          checked={chosen.includes(key)}
                          onChange={(event) => setChosen(event.target.checked ? [...chosen, key] : chosen.filter((item) => item !== key))}
                        />
                        <div>
                          {role.name}
                          <small>
                            {role.description || (role.custom && `Parte de ${role.baseRoles.map((code) => label(ROLES, code)).join(' e ')}.`)}
                            {barred && (support ? ' O suporte não dá nem tira este papel.' : ' Só um administrador com acesso completo dá ou tira este papel.')}
                          </small>
                        </div>
                      </label>
                    );
                  })}
                </div>
              ))}
            </fieldset>
          );
        }}</Loaded>
        {onFleet && !asksRecord && (
          <div><Button small onClick={onFleet}>Colocar na frota</Button></div>
        )}
        {person?.driver && !person.driver.active && <p className="soft small">Motorista desativado na frota.</p>}
        {person?.driver?.active && !person.roles.includes('TRAN') && <p className="soft small">Está na frota sem o papel Transportador.</p>}
        {person?.driver && person.driver.name !== person.name && <p className="soft small">Na frota: {person.driver.name}.</p>}
        {asksRecord && <RecordField name={name} drivers={unlinked} value={record} onChange={setPicked} />}
        {!platform && !support && <p className="soft small">Nenhum serve? Crie o seu em <Link to="/papeis">Papéis e acessos</Link>.</p>}
        {locked && <p className="soft small">Só um administrador da plataforma muda os papéis desta pessoa.</p>}
        {!platform && admin && pickFarms && (
          <p className="soft small">Quem é administrador da organização sempre alcança todas as fazendas.</p>
        )}
        {!admin && pickFarms && (
          <>
            <Choice
              label="Fazendas em que trabalha"
              value={some ? 'some' : 'all'}
              onChange={(value) => setSome(value === 'some')}
              options={[{ value: 'some', label: 'Só as marcadas' }, { value: 'all', label: 'Todas, até as novas' }]}
            />
            {some && (
              <div role="group" aria-label="Fazendas marcadas">
                {farms.map((farm) => (
                  <label key={farm.id} className="check">
                    <input
                      type="checkbox"
                      checked={farmIds.includes(farm.id)}
                      onChange={(event) => setFarmIds(event.target.checked ? [...farmIds, farm.id] : farmIds.filter((id) => id !== farm.id))}
                    />
                    <div>{farm.name}{!farm.active && <small>Desativada</small>}</div>
                  </label>
                ))}
              </div>
            )}
          </>
        )}
        {pickMode && (
          <Field label="Como o aplicativo aparece" hint="Só organiza a tela do celular. O que a pessoa pode fazer vem dos papéis.">
            <select value={mode ?? ''} onChange={(event) => setUiMode(event.target.value as UiMode | '')}>
              <option value="">A pessoa escolhe</option>
              {modes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
        )}
        {person?.holdsPhone && !platform && <ReleasePhone person={person} />}
        {person?.twoStep && !self && <ResetTwoStep person={person} />}
        {person && !self && (
          <>
            <Choice
              label="Situação"
              value={status}
              onChange={setStatus}
              options={[{ value: 'ACTIVE', label: 'Pode entrar' }, { value: 'SUSPENDED', label: 'Suspensa' }]}
            />
            <p className="soft small">Quem está suspenso é barrado já na próxima ação, no celular e no site. Dá para reativar depois.</p>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Devolve a vaga de celular do plano sem suspender a pessoa. */
function ReleasePhone({ person }: { person: Member }) {
  const client = useQueryClient();
  const [sure, setSure] = useState(false);
  const release = useMutation({
    mutationFn: () => send('POST', `/admin/users/${person.id}/release-phone`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['people'] });
      void client.invalidateQueries({ queryKey: ['devices'] });
    },
  });
  if (release.isSuccess) return <Notice tone="ok">Vaga liberada. {person.name} continua com o acesso.</Notice>;
  return (
    <div className="field">
      <span>Celular no plano: ocupa uma vaga</span>
      <small>
        Liberar desliga os celulares de {person.name} e devolve a vaga. A pessoa não é suspensa: entra de novo com um código, se couber no plano.
        O que ainda não foi enviado fica guardado no celular até ela voltar.
      </small>
      {release.error && <Notice tone="warn">{messageOf(release.error)}</Notice>}
      {sure ? (
        <div className="row">
          <Button variant="danger" busy={release.isPending} onClick={() => release.mutate()}>Sim, liberar a vaga</Button>
          <Button onClick={() => setSure(false)}>Deixar como está</Button>
        </div>
      ) : (
        <div><Button onClick={() => setSure(true)}>Liberar a vaga de celular</Button></div>
      )}
    </div>
  );
}

/** Perdeu o celular da verificação: a pessoa volta a entrar só com a senha. */
function ResetTwoStep({ person }: { person: Member }) {
  const client = useQueryClient();
  const [sure, setSure] = useState(false);
  const reset = useMutation({
    mutationFn: () => send('PATCH', `/admin/users/${person.id}`, { resetTwoStep: true }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['people'] }),
  });
  if (reset.isSuccess) return <Notice tone="ok">Verificação tirada. {person.name} entra só com a senha.</Notice>;
  return (
    <div className="field">
      <span>Verificação em duas etapas: ligada</span>
      <small>Se a pessoa perdeu o celular, tire para ela entrar só com a senha.</small>
      {reset.error && <Notice tone="warn">{messageOf(reset.error)}</Notice>}
      {sure ? (
        <div className="row">
          <Button variant="danger" busy={reset.isPending} onClick={() => reset.mutate()}>Sim, tirar a verificação</Button>
          <Button onClick={() => setSure(false)}>Deixar ligada</Button>
        </div>
      ) : (
        <div><Button icon={ShieldOff} onClick={() => setSure(true)}>Tirar a verificação em duas etapas</Button></div>
      )}
    </div>
  );
}

const PRINT = `@media print {
  .people-content, .side, .topbar, .toasts { display: none !important; }
  dialog::backdrop { display: none; }
  dialog[open] { position: static; max-height: none; box-shadow: none; margin: 0 auto; }
  dialog .dialog-head button, dialog .dialog-foot { display: none; }
}`;

function CodeDialog({ issued, onClose, onRetry }: { issued: Issued; onClose: () => void; onRetry: () => void }) {
  const { person, code, error } = issued;
  const [copied, setCopied] = useState('');
  const grouped = code ? `${code.code.slice(0, 4)} ${code.code.slice(4)}` : '';
  // Abre a conversa com o texto pronto; quem envia é a pessoa que clicou.
  const whatsapp = code && person.phone && `https://wa.me/55${person.phone}?text=${encodeURIComponent(
    `${person.name}, este é o seu código do Soberano: ${grouped}\nAbra o Soberano no celular e digite os 8 números.\nVale uma vez só, por 24 horas. Não passe para ninguém.`,
  )}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code!.code);
      setCopied('Código copiado.');
    } catch {
      setCopied('Não deu para copiar. Anote os números.');
    }
  };

  return (
    <Dialog
      title={`Código de ${person.name}`}
      onClose={onClose}
      footer={code && (
        <>
          {whatsapp && (
            <a className="btn" href={whatsapp} target="_blank" rel="noreferrer">
              <MessageCircle size={18} aria-hidden />Enviar pelo WhatsApp
            </a>
          )}
          <Button icon={Copy} onClick={() => void copy()}>Copiar</Button>
          <Button icon={Printer} onClick={() => window.print()}>Imprimir</Button>
          <Button variant="primary" onClick={onClose}>Fechar código</Button>
        </>
      )}
    >
      <style>{PRINT}</style>
      {error && (
        <div className="stack">
          <Notice tone="warn">{error}</Notice>
          <div className="row"><Button onClick={onRetry}>Tentar de novo</Button></div>
        </div>
      )}
      {!code && !error && <p className="soft" role="status">Gerando o código…</p>}
      {code && (
        <div className="stack">
          <p style={{ font: '400 clamp(36px, 12vw, 64px)/1.2 var(--display)', textAlign: 'center', whiteSpace: 'nowrap' }}>{grouped}</p>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>Abra o Soberano no celular.</li>
            <li>Digite os 8 números.</li>
          </ol>
          <Notice>
            Vale uma vez só e por 24 horas, até {dateTime(code.expiresAt)}. Gerar outro código cancela este.
            Entregue apenas a {person.name}.
          </Notice>
          {!person.phone && <p className="soft small">Para mandar pelo WhatsApp, cadastre o telefone tocando na pessoa.</p>}
          {copied && <p className="soft small" role="status">{copied}</p>}
        </div>
      )}
    </Dialog>
  );
}
