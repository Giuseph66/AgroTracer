import './profile.css';

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import {
  ChevronRight, CircleHelp, ClipboardList, House, KeyRound, LogOut, MonitorSmartphone, Palette, Shield, ShieldCheck, Smartphone, Users, type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { get, send, session } from '../lib/api';
import { useAuth } from '../lib/auth';
import { describe } from '../lib/describe';
import { onlyDrives } from '../lib/driver';
import { ago, date, dateTime, NONE, number, phoneText } from '../lib/format';
import { EVENTS, label } from '../lib/labels';
import { usePaddocks, useProducts, useProperties } from '../lib/queries';
import type { JournalEvent, Principal } from '../lib/types';
import { Bars, DayBars } from '../ui/charts';
import { FarmMap } from '../ui/farm-map';
import { Truck } from '../ui/field-icons';
import { Avatar, Badge, Button, Card, Field, Loaded, messageOf, Notice, PasswordInput, useToast } from '../ui/kit';
import { PasswordForm } from '../ui/password';
import { QrCode } from '../ui/qr';

const digits = (value: string) => value.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');

type Summary = {
  since: string;
  passwordChangedAt: string | null;
  phones: { id: string; name: string | null; lastSeenAt: string | null }[];
  types: { type: string; count: number }[];
  days: { day: string; count: number }[];
};

const FARM = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];

export function ProfilePage() {
  const { user: me, hasRole } = useAuth();
  const drives = onlyDrives(me.roles);
  const platform = me.organizationType === 'FOUNDATION';
  // Quem é da plataforma, fora do suporte, não tem fazenda; em suporte os registros não são da pessoa.
  const farm = hasRole(...FARM) && !me.support && !platform;
  const summary = useQuery({
    queryKey: ['me-summary'],
    queryFn: async () => (await get<{ data: Summary }>('/me/summary')).data,
  });
  useEffect(() => { document.title = 'Meu perfil · Soberano'; }, []);
  return (
    <div className="stack">
      <Face me={me} drives={drives} since={summary.data?.since} />
      <Shortcuts drives={drives} farm={farm} platform={platform} />
      {me.support ? <SupportFacts support={me.support} /> : (
        <div className={`me-grid ${!farm && !drives ? 'pair' : summary.data?.types.length ? '' : drives ? 'pair lead' : 'few'}`}>
          {(farm || drives) && <MyRecords query={summary} list={farm} />}
          <Security me={me} summary={summary.data} />
          {/* A chave refaz o formulário quando o servidor devolve o telefone já arrumado. */}
          <Card title="Meus dados"><ProfileForm key={`${me.name}|${me.phone ?? ''}`} me={me} /></Card>
        </div>
      )}
    </div>
  );
}

/** A pessoa na fazenda dela: o mesmo desenho da tela de entrada. */
function Face({ me, drives, since }: { me: Principal; drives: boolean; since: string | undefined }) {
  const { signOut } = useAuth();
  // A API não mostra fazendas a quem só dirige.
  const farms = !drives && (me.organizationType !== 'FOUNDATION' || !!me.support);
  const properties = useProperties().data;
  const names = properties?.map((item) => item.name) ?? [];
  const facts: [string, string | undefined][] = [
    ['Organização', me.organizationName],
    ['Fazendas', farms ? (!me.propertyIds && names.length !== 1 ? 'Todas' : names.join(', ') || NONE) : undefined],
    ['Aqui desde', since && date(since)],
    ['Entra com', me.email ?? 'Código do celular'],
  ];
  return (
    <section className="me-land">
      <FarmMap />
      <div className="me-who">
        <Avatar name={me.name} size={112} />
        <div>
          <h1>{me.name}</h1>
          <p className="row">
            {me.support ? <Badge tone="tag">Suporte da plataforma</Badge>
              : me.roleNames.map((name) => <Badge key={name} tone="tag">{name}</Badge>)}
          </p>
        </div>
        <div className="me-actions">
          <Link className="btn" to="/ajuda" aria-label="Ajuda" title="Ajuda"><CircleHelp size={20} aria-hidden /></Link>
          <Link className="btn" to="/privacidade">Termos</Link>
          <Button icon={LogOut} onClick={signOut}>Sair da conta</Button>
        </div>
      </div>
      <dl>{facts.map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    </section>
  );
}

function Shortcuts({ drives, farm, platform }: { drives: boolean; farm: boolean; platform: boolean }) {
  const { user, can, hasRole } = useAuth();
  const links: { to: string; name: string; icon: LucideIcon; show: boolean }[] = [
    { to: '/ajustes/aparencia', name: 'Tema e letra', icon: Palette, show: true },
    { to: '/ajustes/comeco', name: drives || platform ? 'Meu começo' : 'Meu começo e avisos', icon: House, show: !user.support },
    { to: '/viagens', name: 'Minhas viagens', icon: Truck, show: drives },
    { to: '/registros', name: 'Registros do campo', icon: ClipboardList, show: farm },
    { to: '/pessoas', name: platform && !user.support ? 'Equipe' : 'Pessoas', icon: Users, show: hasRole('ADMO', 'ADMP') && can('users.manage') },
  ];
  return (
    <nav className="me-links" aria-label="Atalhos">
      {links.filter((link) => link.show).map(({ to, name, icon: Icon }) => (
        <Link key={to} to={to}><Icon size={22} aria-hidden /><strong>{name}</strong><ChevronRight size={18} aria-hidden /></Link>
      ))}
    </nav>
  );
}

function SupportFacts({ support }: { support: NonNullable<Principal['support']> }) {
  return (
    <Card title={`Você está em suporte na conta de ${support.organizationName}`}>
      <div className="stack">
        <dl className="facts me-support">
          <div><dt>Motivo</dt><dd>{support.reason}</dd></div>
          <div><dt>Pode ficar até</dt><dd>{dateTime(support.expiresAt)}</dd></div>
        </dl>
        <p className="soft">Seus dados e sua senha não mudam por aqui. Saia do suporte para mexer na sua conta.</p>
      </div>
    </Card>
  );
}

/** Contagem de 30 dias em todas as fazendas; a lista é da fazenda aberta. */
function MyRecords({ query, list }: { query: UseQueryResult<Summary>; list: boolean }) {
  return (
    <Card title="O que eu registrei" flush action={list ? <Link className="btn small" to="/registros">Ver os da fazenda</Link> : undefined}>
      <Loaded query={query}>
        {({ days, types }) => {
          const total = days.reduce((sum, day) => sum + day.count, 0);
          return (
            <>
              <div className="me-count">
                <p><strong>{number(total)}</strong> {total === 1 ? 'registro' : 'registros'} em 30 dias</p>
                {total > 0 && (
                  <div>
                    <DayBars days={days} />
                    <Bars rows={types.slice(0, 5).map((item) => ({ label: label(EVENTS, item.type), value: item.count }))} />
                  </div>
                )}
                {total === 0 && <p className="soft">{list ? 'O que você anotar aparece aqui, dia por dia.' : 'Os avisos que você mandar da viagem aparecem aqui.'}</p>}
              </div>
              {list && <LastRecords />}
            </>
          );
        }}
      </Loaded>
    </Card>
  );
}

function LastRecords() {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['events', 'mine'],
    queryFn: () => get<{ data: JournalEvent[]; total: number }>('/events?mine=1'),
  });
  const paddocks = usePaddocks().data;
  const products = useProducts(true).data;
  const names = {
    paddock: (id: string) => paddocks?.find((paddock) => paddock.id === id)?.name,
    product: (code: string) => products?.find((product) => product.code === code)?.name,
  };
  return (
    <div className="me-last">
      <h3>Últimos em {user.propertyName}</h3>
      <Loaded query={query}>
        {({ data }) => data.length === 0
          ? <p className="soft">Nenhum registro seu nesta fazenda ainda.</p>
          : (
            <ul>
              {data.slice(0, 11).map((row) => (
                <li key={row.eventId}>
                  <span><strong>{label(EVENTS, row.eventType)}</strong> {[row.visualTagNumber && `Brinco ${row.visualTagNumber}`, describe(row.eventType, row.payload, names)].filter(Boolean).join(', ')}</span>
                  <small>{dateTime(row.occurredAt)}</small>
                </li>
              ))}
            </ul>
          )}
      </Loaded>
    </div>
  );
}

function ProfileForm({ me }: { me: Principal }) {
  const { can } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(me.name);
  const [phone, setPhone] = useState(me.phone ? phoneText(me.phone) : '');
  const changes = {
    ...(name.trim() !== me.name ? { name: name.trim() } : {}),
    ...(digits(phone) !== (me.phone ?? '') ? { phone: phone.trim() || null } : {}),
  };
  const save = useMutation({
    mutationFn: () => send('PATCH', '/auth/me', changes),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['me'] });
      void client.invalidateQueries({ queryKey: ['people'] });
      toast('Dados salvos');
    },
  });
  return (
    <form
      className="form"
      data-guia="perfil-dados"
      onSubmit={(event) => {
        event.preventDefault();
        if (!save.isPending && Object.keys(changes).length) save.mutate();
      }}
    >
      {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
      <Field label="Nome">
        <input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field label="Telefone" hint="Com DDD. É por ele que mandam o código do celular.">
        <input type="tel" maxLength={30} autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
      </Field>
      <Field label="E-mail" hint={can('users.manage') ? `O e-mail muda em ${me.organizationType === 'FOUNDATION' ? 'Equipe' : 'Pessoas'}.` : 'Quem muda o e-mail é o administrador da sua organização.'}>
        <input type="email" readOnly value={me.email ?? ''} placeholder="Entrada por código" />
      </Field>
      <div>
        <Button type="submit" variant="primary" busy={save.isPending} disabled={!Object.keys(changes).length}>Salvar dados</Button>
      </div>
    </form>
  );
}

function Security({ me, summary }: { me: Principal; summary: Summary | undefined }) {
  const query = useQuery({
    queryKey: ['password'],
    queryFn: async () => (await get<{ data: { canChange: boolean } }>('/auth/password')).data,
  });
  const [open, setOpen] = useState<'password' | 'two-step' | null>(null);
  const flip = (part: 'password' | 'two-step') => setOpen(open === part ? null : part);
  return (
    <Card title="Proteção da conta" flush>
      <Loaded query={query}>
        {({ canChange }) => (
          <>
            {canChange && (
              <div className={`guard ${me.twoStep ? 'full' : ''}`}>
                {me.twoStep ? <ShieldCheck size={34} aria-hidden /> : <Shield size={34} aria-hidden />}
                <div>
                  <strong>{me.twoStep ? 'Bem protegida' : 'Dá para proteger mais'}</strong>
                  <p>{me.twoStep ? 'Quem descobrir sua senha ainda precisa do seu celular.' : 'Hoje quem descobrir sua senha entra. Ligue as duas etapas.'}</p>
                  {/* Uma travessa para cada proteção ligada. */}
                  <span aria-hidden><i /><i /></span>
                </div>
              </div>
            )}
            <ul className="me-safe">
              {canChange ? (
                <>
                  <li data-guia="perfil-senha">
                    <SafeRow icon={KeyRound} title="Senha" text={summary?.passwordChangedAt ? `Você trocou em ${date(summary.passwordChangedAt)}` : 'Troque se alguém souber a sua'}>
                      <Button small aria-expanded={open === 'password'} onClick={() => flip('password')}>{open === 'password' ? 'Deixar para depois' : 'Trocar senha'}</Button>
                    </SafeRow>
                    {open === 'password' && (
                      <div className="me-open">
                        <p className="soft">Ao trocar, os outros aparelhos que entraram com e-mail e senha saem da sua conta.</p>
                        <PasswordForm onDone={() => setOpen(null)} />
                      </div>
                    )}
                  </li>
                  <li data-guia="perfil-duas-etapas">
                    <SafeRow icon={ShieldCheck} title="Duas etapas" text={me.twoStep ? 'Ligada: além da senha, 6 números do seu celular' : 'Desligada'}>
                      <Button small variant={me.twoStep || open === 'two-step' ? undefined : 'primary'} aria-expanded={open === 'two-step'} onClick={() => flip('two-step')}>
                        {open === 'two-step' ? 'Deixar para depois' : me.twoStep ? 'Desligar' : 'Ligar'}
                      </Button>
                    </SafeRow>
                    {open === 'two-step' && <div className="me-open"><TwoStep on={me.twoStep} onDone={() => setOpen(null)} /></div>}
                  </li>
                  <li data-guia="perfil-aparelhos"><OtherDevices /></li>
                </>
              ) : (
                <li>
                  <SafeRow icon={KeyRound} title="Sem senha" text="Você entra com o código do celular. Não há senha para trocar." />
                </li>
              )}
              <li>
                <SafeRow
                  icon={Smartphone} title="Meus celulares"
                  text={!summary ? NONE : summary.phones.length === 0 ? 'Nenhum celular entrou com o seu código'
                    : summary.phones.slice(0, 3).map((phone) => `${phone.name ?? 'Celular'}, ${phone.lastSeenAt ? `visto ${ago(phone.lastSeenAt)}` : 'ainda sem sinal'}`)
                      .concat(summary.phones.length > 3 ? `e mais ${summary.phones.length - 3}` : []).join('\n')}
                />
                {!!summary?.phones.length && <p className="soft small me-note">Perdeu um deles? {me.roles.includes('ADMO') ? <>Bloqueie em <Link to="/aparelhos">Aparelhos</Link>.</> : 'Peça ao administrador para bloquear.'}</p>}
              </li>
            </ul>
          </>
        )}
      </Loaded>
    </Card>
  );
}

function SafeRow({ icon: Icon, title, text, children }: { icon: LucideIcon; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="me-row">
      <i><Icon size={21} aria-hidden /></i>
      <span><strong>{title}</strong><small>{text}</small></span>
      {children}
    </div>
  );
}

function TwoStep({ on, onDone }: { on: boolean; onDone: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  // O segredo vive só neste estado: nunca no cache de consultas.
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const done = (message: string) => {
    // Fecha antes: a resposta nova trocaria este quadro pelo de desligar.
    onDone();
    toast(message);
    return client.invalidateQueries({ queryKey: ['me'] });
  };
  const start = useMutation({
    mutationFn: async () => (await send<{ data: { secret: string; uri: string } }>('POST', '/auth/two-step/start', { password })).data,
    onSuccess: (data) => {
      setSetup(data);
      setPassword('');
    },
  });
  const confirm = useMutation({
    mutationFn: () => send('POST', '/auth/two-step/confirm', { code }),
    onSuccess: () => done('Verificação em duas etapas ligada'),
  });
  const disable = useMutation({
    mutationFn: () => send('POST', '/auth/two-step/disable', { password }),
    onSuccess: () => done('Verificação em duas etapas desligada'),
  });
  const request = on ? disable : start;
  const action = on ? 'Desligar verificação' : 'Ligar verificação';

  if (setup && !on) {
    return (
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!confirm.isPending) confirm.mutate();
        }}
      >
        {confirm.error && <Notice tone="warn">{messageOf(confirm.error)}</Notice>}
        <p>1. No celular, abra um aplicativo autenticador, como o Google Authenticator, e leia o desenho.</p>
        {new TextEncoder().encode(setup.uri).length <= 213 && (
          <div className="two-step-qr"><QrCode value={setup.uri} label="Desenho para o aplicativo autenticador" size={220} /></div>
        )}
        <p>Se não der para ler, digite este código no aplicativo:</p>
        <code className="mono two-step-secret">{setup.secret.match(/.{1,4}/g)!.join(' ')}</code>
        <Field label="2. Digite os 6 números que o aplicativo mostra">
          <input className="mono" inputMode="numeric" autoComplete="one-time-code" required pattern="\d{6}" maxLength={6}
            value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
        </Field>
        <div className="row">
          <Button type="submit" variant="primary" busy={confirm.isPending}>Ligar verificação</Button>
        </div>
      </form>
    );
  }
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!request.isPending) request.mutate();
      }}
    >
      {request.error && <Notice tone="warn">{messageOf(request.error)}</Notice>}
      <Field label="Digite sua senha para continuar">
        <PasswordInput required autoFocus maxLength={200} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
      </Field>
      <div className="row">
        <Button type="submit" variant={on ? 'danger' : 'primary'} busy={request.isPending}>{action}</Button>
      </div>
    </form>
  );
}

function OtherDevices() {
  const toast = useToast();
  const end = useMutation({
    mutationFn: async () => {
      const result = await send<{ data: { accessToken: string } }>('POST', '/auth/sessions/end');
      session.open(result.data.accessToken);
    },
    onSuccess: () => toast('Os outros aparelhos saíram da sua conta'),
  });
  return (
    <>
      <SafeRow icon={MonitorSmartphone} title="Outros aparelhos" text="Quem entrou com o seu e-mail precisa entrar de novo; este continua aberto">
        <Button small busy={end.isPending} onClick={() => end.mutate()}>Tirar os outros</Button>
      </SafeRow>
      {end.error && <Notice tone="warn">{messageOf(end.error)}</Notice>}
    </>
  );
}
