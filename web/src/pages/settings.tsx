import './settings.css';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, Minus, Plus, RotateCcw, ShieldCheck, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { DEFAULTS, setAppearance, SIZE, useAppearance, type Ink, type Theme } from '../lib/appearance';
import { get, send, session } from '../lib/api';
import { useAuth } from '../lib/auth';
import { onlyDrives } from '../lib/driver';
import { label, ROLES } from '../lib/labels';
import { useProperties } from '../lib/queries';
import type { Principal } from '../lib/types';
import { Badge, Button, Card, Choice, Field, Loaded, messageOf, Notice, PageHead, Tabs, useToast } from '../ui/kit';
import { PasswordForm } from '../ui/password';
import { QrCode } from '../ui/qr';

const THEMES: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Escuro' },
  { value: 'system', label: 'Igual ao computador' },
];

const INKS: { value: Ink; label: string }[] = [
  { value: 'padrao', label: 'Padrão' },
  { value: 'preto', label: 'Preto' },
  { value: 'mata', label: 'Verde-mata' },
  { value: 'marrom', label: 'Marrom' },
];

/** O que `/auth/me` responde além do que o resto do site usa. */
type Me = Principal & {
  phone: string | null;
  organizationName: string;
  propertyIds: string[] | null;
  twoStep: boolean;
  support: { organizationName: string } | null;
};

type Tab = 'aparencia' | 'dados' | 'seguranca';
const TABS: { id: Tab; label: string }[] = [
  { id: 'aparencia', label: 'Aparência' },
  { id: 'dados', label: 'Meus dados' },
  { id: 'seguranca', label: 'Segurança' },
];

export function SettingsPage() {
  const { user } = useAuth();
  const me = user as Me;
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((item) => item.id === params.get('aba'))?.id ?? 'aparencia';
  return (
    <>
      <PageHead title="Ajustes">Como o site aparece para você, seus dados e a segurança da sua conta.</PageHead>
      <div className="stack settings">
        <Tabs<Tab> value={tab} tabs={TABS} onChange={(next) => setParams(next === 'aparencia' ? {} : { aba: next }, { replace: true })} />
        {tab !== 'aparencia' && me.support && (
          <Notice tone="warn">Você está em suporte na conta de {me.support.organizationName}. Seus dados e sua senha não mudam por aqui.</Notice>
        )}
        {tab === 'aparencia' && <Appearance />}
        {tab === 'dados' && <Profile me={me} />}
        {tab === 'seguranca' && <Security me={me} />}
      </div>
    </>
  );
}

function Appearance() {
  const { prefs, stored } = useAppearance();
  const resize = (size: number) => setAppearance({ size });
  // No tema escuro "Preto" vira branco: o nome segue o que a pessoa vê.
  const dark = document.documentElement.dataset.theme === 'dark';
  return (
    <Card title="Aparência">
      <div className="options">
        <p className="soft">Vale só neste navegador.</p>
        {!stored && <Notice tone="warn">O navegador não deixou guardar. A escolha vale até fechar esta aba.</Notice>}
        <div className="field">
          <span id="size-label">Tamanho da letra: {prefs.size}</span>
          <div className="size-control">
            <Button icon={Minus} aria-label="Diminuir a letra" disabled={prefs.size <= SIZE.min} onClick={() => resize(prefs.size - 1)}>A</Button>
            <input type="range" aria-labelledby="size-label" min={SIZE.min} max={SIZE.max} step={1} value={prefs.size} onChange={(event) => resize(Number(event.target.value))} />
            <Button icon={Plus} aria-label="Aumentar a letra" disabled={prefs.size >= SIZE.max} onClick={() => resize(prefs.size + 1)}>A</Button>
          </div>
        </div>
        <Choice label="Cor da letra" value={prefs.ink} onChange={(ink) => setAppearance({ ink })} options={dark ? INKS.map((ink) => ink.value === 'preto' ? { ...ink, label: 'Branco' } : ink) : INKS} />
        <Choice label="Tema" value={prefs.theme} onChange={(theme) => setAppearance({ theme })} options={THEMES} />
        <div className="preview" aria-label="Prévia" role="group">
          <h2>Assim fica um título</h2>
          <p>Assim fica o texto das telas.</p>
          <p className="soft small">E assim ficam as observações.</p>
          <Badge tone="ok">Situação em dia</Badge>
        </div>
        <div>
          <Button icon={RotateCcw} onClick={() => setAppearance(DEFAULTS)}>Voltar ao padrão</Button>
        </div>
      </div>
    </Card>
  );
}

const digits = (value: string) => value.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');

function Profile({ me }: { me: Me }) {
  const { can, hasRole } = useAuth();
  const restricted = !!me.propertyIds;
  // A API não mostra fazendas a quem só dirige.
  const drives = onlyDrives(me.roles);
  const properties = useProperties();
  return (
    <>
      <Card title="Meus dados">
        {me.support
          ? (
            <dl className="facts">
              <div><dt>Nome</dt><dd>{me.name}</dd></div>
              <div><dt>Telefone</dt><dd>{me.phone ?? '—'}</dd></div>
              <div><dt>E-mail</dt><dd>{me.email ?? 'Entrada por código'}</dd></div>
            </dl>
          )
          // A chave refaz o formulário quando o servidor devolve o telefone já arrumado.
          : <ProfileForm key={`${me.name}|${me.phone ?? ''}`} me={me} />}
      </Card>
      <Card title="Meu acesso">
        <div className="options">
          <dl className="facts">
            <div><dt>Papéis</dt><dd>{me.roles.map((role) => label(ROLES, role)).join(', ') || '—'}</dd></div>
            <div><dt>Organização</dt><dd>{me.organizationName}</dd></div>
            {!drives && (
              <div>
                <dt>Fazendas em que trabalho</dt>
                <dd>{!restricted ? 'Todas' : properties.data?.map((item) => item.name).join(', ') || '—'}</dd>
              </div>
            )}
          </dl>
          <div className="row">
            {hasRole('ADMO', 'ADMP') && can('users.manage') && <Link className="btn" to="/pessoas">Abrir Pessoas</Link>}
            {!drives && <Link className="btn" to="/propriedades">Abrir Propriedades</Link>}
          </div>
        </div>
      </Card>
    </>
  );
}

function ProfileForm({ me }: { me: Me }) {
  const { can } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(me.name);
  const [phone, setPhone] = useState(me.phone ?? '');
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

function Security({ me }: { me: Me }) {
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
              <input type="password" required autoFocus maxLength={200} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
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
