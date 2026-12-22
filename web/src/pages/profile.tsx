import './settings.css';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, Settings, ShieldCheck, ShieldOff, Users } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { get, send, session } from '../lib/api';
import { useAuth } from '../lib/auth';
import { describe } from '../lib/describe';
import { onlyDrives } from '../lib/driver';
import { dateTime, number, phoneText } from '../lib/format';
import { EVENTS, label, ROLES } from '../lib/labels';
import { usePaddocks, useProducts, useProperties } from '../lib/queries';
import type { JournalEvent, Principal } from '../lib/types';
import { Avatar, Badge, Button, Card, Empty, Field, Loaded, messageOf, Notice, PageHead, PasswordInput, useToast } from '../ui/kit';
import { PasswordForm } from '../ui/password';
import { QrCode } from '../ui/qr';

const digits = (value: string) => value.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');

export function ProfilePage() {
  const { user: me, hasRole } = useAuth();
  const drives = onlyDrives(me.roles);
  // Quem é da plataforma, fora do suporte, não tem fazenda; em suporte os registros não são da pessoa.
  const records = hasRole('OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP') && !me.support && me.organizationType !== 'FOUNDATION';
  return (
    <>
      <PageHead title="Meu perfil">Seus dados, seu acesso e a segurança da sua conta.</PageHead>
      {me.support && (
        <Notice tone="warn">Você está em suporte na conta de {me.support.organizationName}. Seus dados e sua senha não mudam por aqui.</Notice>
      )}
      <div className="profile">
        <div className="stack">
          <Identity me={me} drives={drives} />
          {records && <MyRecords />}
        </div>
        <div className="stack">
          {!me.support && (
            // A chave refaz o formulário quando o servidor devolve o telefone já arrumado.
            <Card title="Meus dados"><ProfileForm key={`${me.name}|${me.phone ?? ''}`} me={me} /></Card>
          )}
          <Security me={me} />
        </div>
      </div>
    </>
  );
}

function Identity({ me, drives }: { me: Principal; drives: boolean }) {
  const { can, hasRole, signOut } = useAuth();
  // A API não mostra fazendas a quem só dirige.
  const farms = !drives && (me.organizationType !== 'FOUNDATION' || !!me.support);
  const properties = useProperties();
  return (
    <section className="card">
      <div className="profile-face">
        <Avatar name={me.name} size={96} />
        <h2>{me.name}</h2>
        <p className="row">{me.roles.map((role) => <Badge key={role} tone="tag">{label(ROLES, role)}</Badge>)}</p>
      </div>
      <dl className="profile-facts">
        <div><dt>Organização</dt><dd>{me.organizationName}</dd></div>
        {farms && (
          <div>
            <dt>Fazendas</dt>
            <dd>{!me.propertyIds ? 'Todas' : properties.data?.map((item) => item.name).join(', ') || '—'}</dd>
          </div>
        )}
        <div><dt>Entra com</dt><dd>{me.email ?? 'Código do celular'}</dd></div>
        {me.phone && <div><dt>Telefone</dt><dd>{phoneText(me.phone)}</dd></div>}
      </dl>
      <div className="profile-links">
        {hasRole('ADMO', 'ADMP') && can('users.manage') && <Link className="btn" to="/pessoas"><Users size={18} aria-hidden />Abrir Pessoas</Link>}
        <Link className="btn" to="/ajustes"><Settings size={18} aria-hidden />Letra e cores</Link>
        <Button icon={LogOut} onClick={signOut}>Sair da conta</Button>
      </div>
    </section>
  );
}

/** Os últimos registros da pessoa na fazenda aberta. */
function MyRecords() {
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
    <Card title="O que eu registrei" flush>
      <Loaded query={query}>
        {({ data, total }) => data.length === 0
          ? <Empty title="Nenhum registro seu ainda">O que você anotar em {user.propertyName} aparece aqui.</Empty>
          : (
            <>
              <ul className="profile-records">
                {data.slice(0, 6).map((row) => (
                  <li key={row.eventId}>
                    <strong>{label(EVENTS, row.eventType)}</strong>
                    <span>{[row.visualTagNumber && `Brinco ${row.visualTagNumber}`, describe(row.eventType, row.payload, names)].filter(Boolean).join(', ')}</span>
                    <small>{dateTime(row.occurredAt)}</small>
                  </li>
                ))}
              </ul>
              <div className="pager">
                <span>{number(total)} {total === 1 ? 'registro seu' : 'registros seus'} em {user.propertyName}</span>
                <Link to="/registros">Ver todos da fazenda</Link>
              </div>
            </>
          )}
      </Loaded>
    </Card>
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
      <Field label="E-mail" hint={can('users.manage') ? 'O e-mail muda em Pessoas.' : 'Quem muda o e-mail é o administrador da sua organização.'}>
        <input type="email" readOnly value={me.email ?? ''} placeholder="Entrada por código" />
      </Field>
      <div>
        <Button type="submit" variant="primary" busy={save.isPending} disabled={!Object.keys(changes).length}>Salvar dados</Button>
      </div>
    </form>
  );
}

function Security({ me }: { me: Principal }) {
  const query = useQuery({
    queryKey: ['password'],
    queryFn: async () => (await get<{ data: { canChange: boolean } }>('/auth/password')).data,
  });
  // Em suporte a API responde pela conta do administrador: aqui não se mexe nela.
  if (me.support) return null;
  // Sem senha não há outra sessão para derrubar: celular que entrou por código se bloqueia em Aparelhos.
  return (
    <Loaded query={query}>
      {({ canChange }) => canChange
        ? (
          <div className="stack">
            <Card title="Trocar senha">
              <div className="stack">
                <p className="soft">Ao trocar, os outros aparelhos que entraram com e-mail e senha saem da sua conta.</p>
                <PasswordForm />
              </div>
            </Card>
            <TwoStep on={me.twoStep} />
            <OtherDevices />
          </div>
        )
        : (
          <Card title="Senha">
            <div className="stack">
              <p>Sua conta não tem senha para trocar aqui. Quem entra com o código do celular não usa senha.</p>
              <p>Perdeu o celular? Peça ao administrador para bloquear em Aparelhos.</p>
            </div>
          </Card>
        )}
    </Loaded>
  );
}

function TwoStep({ on }: { on: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  // O segredo vive só neste estado: nunca no cache de consultas.
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const done = async (message: string) => {
    await client.invalidateQueries({ queryKey: ['me'] });
    setAsking(false);
    setSetup(null);
    setPassword('');
    setCode('');
    toast(message);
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
  const cancel = () => {
    setAsking(false);
    setSetup(null);
    setPassword('');
    setCode('');
    start.reset();
    confirm.reset();
    disable.reset();
  };
  const action = on ? 'Desligar verificação' : 'Ligar verificação';

  return (
    <Card title="Verificação em duas etapas" action={on ? <Badge tone="ok" icon={ShieldCheck}>Ligada</Badge> : <Badge>Desligada</Badge>}>
      <div className="stack">
        <p className="soft">Além da senha, o site pede 6 números que aparecem no seu celular. Quem descobrir sua senha não entra.</p>
        {setup && !on ? (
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
              <Button onClick={cancel}>Cancelar</Button>
            </div>
          </form>
        ) : asking ? (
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
              <Button onClick={cancel}>Cancelar</Button>
            </div>
          </form>
        ) : (
          <div>
            <Button variant={on ? undefined : 'primary'} icon={on ? ShieldOff : ShieldCheck} onClick={() => setAsking(true)}>{action}</Button>
          </div>
        )}
      </div>
    </Card>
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
    <Card title="Outros aparelhos">
      <div className="stack">
        <p>Este continua aberto. Os outros computadores e celulares que entraram com e-mail e senha pedem para entrar de novo.</p>
        <p className="soft">O celular que entrou por código continua. Ele se bloqueia em Aparelhos.</p>
        {end.error && <Notice tone="warn">{messageOf(end.error)}</Notice>}
        <div><Button icon={LogOut} busy={end.isPending} onClick={() => end.mutate()}>Sair dos outros aparelhos</Button></div>
      </div>
    </Card>
  );
}
