import './settings.css';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Bell, Building2, ChevronLeft, ChevronRight, CircleHelp, House, KeyRound, Palette, Save, ShieldQuestion, Undo2, User, Users, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, useParams, useSearchParams } from 'react-router-dom';

import { send } from '../lib/api';
import { rolesIn } from '../lib/areas';
import { PageArea, useAuth } from '../lib/auth';
import { onlyDrives } from '../lib/driver';
import { plural } from '../lib/format';
import { useLeaveGuard } from '../lib/leave';
import { useSettings, type Settings, type SettingsAnswer } from '../lib/settings';
import { Trough, Truck } from '../ui/field-icons';
import { Button, Dialog, Loaded, messageOf, Notice, useToast } from '../ui/kit';
import type { Page } from '../ui/sidebar';
import { OrganizationPart, OutsidePart, type OrganizationForm } from './organization';
import { AppearancePart, StartPart } from './settings-personal';
import { AlertsPart, ShipmentPart, TroughPart, troughProblem } from './settings-rules';

type Part = {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  /** Para quem vale: é a primeira coisa que a pessoa precisa saber. */
  mine: boolean;
  /** Quem muda, quando vale para todos. */
  who?: string;
  canEdit?: boolean;
  screen: ReactNode;
};

type Draft = { settings: Partial<Settings>; organization: Partial<OrganizationForm> };
const CLEAN: Draft = { settings: {}, organization: {} };

/** Trocar de fazenda remonta a tela inteira: o que a pessoa já escreveu continua aqui. */
let kept: { owner: string; draft: Draft } | null = null;

const FARM = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];

export function SettingsPage({ pages }: { pages: Page[] }) {
  // Endereço antigo das abas que viraram o perfil.
  const [params] = useSearchParams();
  const { tab } = useParams();
  const { user, hasRole } = useAuth();
  const settings = useSettings();
  const owner = `${user.actorId}:${user.organizationId}`;
  const [draft, setDraft] = useState<Draft>(() => kept?.owner === owner ? kept.draft : CLEAN);
  useEffect(() => { kept = { owner, draft }; }, [owner, draft]);

  const count = Object.keys(draft.settings).length + Object.keys(draft.organization).length;
  const guard = useLeaveGuard(count > 0, (path) => path === '/ajustes' || path.startsWith('/ajustes/'));

  const platform = user.organizationType === 'FOUNDATION' && !user.support;
  const driver = onlyDrives(user.roles);
  const farm = !platform && hasRole(...FARM);
  // Dados da conta seguem a área de organização do papel.
  const inOrganization = (level: 'READ' | 'WRITE', ...roles: string[]) =>
    rolesIn(user.grants, 'ORGANIZATION', level).some((role) => roles.includes(role));

  /** Valor igual ao que já está salvo deixa de ser mudança. */
  const change = (values: Partial<Settings>) => setDraft((current) => {
    const next = { ...current.settings, ...values };
    for (const key of Object.keys(values) as (keyof Settings)[]) {
      if (JSON.stringify(next[key]) === JSON.stringify(settings.data?.values[key])) delete next[key];
    }
    return { ...current, settings: next };
  });
  const rules = (screen: (answer: SettingsAnswer) => ReactNode) => (
    <Loaded query={settings}>{(answer) => screen({ ...answer, values: { ...answer.values, ...draft.settings } })}</Loaded>
  );
  const canEdit = !!settings.data?.canEdit;
  const managers = 'Quem muda: gestor ou administrador';

  const parts = ([
    { id: 'aparencia', label: 'Aparência', hint: 'Tema, letra e animações', icon: Palette, mine: true, show: true, screen: <AppearancePart /> },
    // Em suporte a pessoa é da plataforma: o começo e o sino dela não são os do cliente.
    {
      id: 'comeco', label: driver || platform ? 'Meu começo' : 'Meu começo e avisos',
      hint: driver || platform ? 'A página que abre primeiro' : 'Primeira página e o sino',
      icon: House, mine: true, show: !user.support, screen: <StartPart pages={pages} bell={!driver && !platform} />,
    },
    {
      id: 'avisos', label: 'Avisos e prazos', hint: 'Quando o site avisa', icon: Bell, mine: false, who: managers, canEdit, show: farm,
      screen: rules((answer) => <AlertsPart {...answer} onChange={change} />),
    },
    {
      id: 'embarque', label: 'Embarque e rastreio', hint: 'O que pedir antes de sair', icon: Truck, mine: false, who: managers, canEdit,
      show: farm || (!platform && hasRole('FRIG')), screen: rules((answer) => <ShipmentPart {...answer} onChange={change} />),
    },
    {
      id: 'cocho', label: 'Cocho', hint: 'Notas e mudança do trato', icon: Trough, mine: false, who: managers, canEdit, show: farm,
      screen: rules((answer) => <TroughPart {...answer} onChange={change} />),
    },
    {
      id: 'organizacao', label: 'Organização', hint: 'Nome, CNPJ e contato', icon: Building2, mine: false, who: 'Quem muda: administrador',
      canEdit: inOrganization('WRITE', 'ADMO', 'ADMP'), show: !platform && inOrganization('READ', 'PROD', 'ADMO', 'ADMP'),
      screen: (
        <PageArea value="ORGANIZATION">
          <OrganizationPart
            draft={draft.organization}
            onChange={(organization) => setDraft((current) => ({ ...current, organization }))}
          />
        </PageArea>
      ),
    },
    {
      id: 'suporte', label: 'Suporte e integrações', hint: 'Quem de fora vê os dados', icon: KeyRound, mine: false,
      who: managers, canEdit: !user.support && inOrganization('WRITE', 'PROD', 'ADMO'), show: !platform && inOrganization('READ', 'PROD', 'ADMO', 'AUDI'),
      screen: <PageArea value="ORGANIZATION"><OutsidePart /></PageArea>,
    },
  ] satisfies (Part & { show: boolean })[]).filter((part) => part.show) as Part[];

  const current = parts.find((part) => part.id === tab) ?? parts[0]!;
  useEffect(() => { document.title = `${tab ? `${current.label} · ` : ''}Ajustes · Soberano`; }, [tab, current.label]);

  if (params.has('aba')) return <Navigate to="/perfil" replace />;
  if (tab && current.id !== tab) return <Navigate to="/ajustes" replace />;

  const elsewhere = pages.filter((page) => ['/pessoas', '/papeis', '/aparelhos'].includes(page.path));
  const group = (title: string, icon: LucideIcon, items: Part[]) => items.length > 0 && <PartLinks title={title} icon={icon} items={items} current={current.id} />;

  return (
    <div className={`set ${tab ? 'set-open' : ''}`}>
      <nav className="set-nav" aria-label="Partes dos ajustes">
        <div className="set-title">
          <h1>Ajustes</h1>
          <Link className="btn quiet set-help" to="/ajuda" aria-label="Ajuda" title="Ajuda"><CircleHelp size={22} aria-hidden /></Link>
        </div>
        {group('Só para você', User, parts.filter((part) => part.mine))}
        {group('Para toda a organização', Users, parts.filter((part) => !part.mine))}
        <div className="set-group">
            <h2>Ficam em outra página</h2>
            {[...elsewhere, { path: '/privacidade', label: 'Termos e privacidade', icon: ShieldQuestion }].map((page) => (
              <Link key={page.path} to={page.path} className="set-link plain">
                <page.icon size={20} aria-hidden /><strong>{page.label}</strong><ArrowUpRight size={17} aria-hidden />
              </Link>
            ))}
        </div>
      </nav>
      {/* A chave refaz a entrada a cada aba. */}
      <section className="set-part" key={current.id} aria-labelledby="set-title">
        <header className="set-head">
          <Link className="set-back" to="/ajustes"><ChevronLeft size={20} aria-hidden />Ajustes</Link>
          <div>
            <h2 id="set-title">{current.label}</h2>
            <p>{current.hint}</p>
          </div>
          <Seal part={current} />
        </header>
        {current.screen}
        {count > 0 && <SaveBar draft={draft} count={count} onDone={setDraft} />}
      </section>
      {guard.asking && (
        <Dialog
          title="Sair sem salvar?"
          onClose={guard.stay}
          footer={(
            <>
              <Button onClick={() => { kept = null; setDraft(CLEAN); guard.leave(); }}>Sair sem salvar</Button>
              <Button variant="primary" onClick={guard.stay}>Continuar nos ajustes</Button>
            </>
          )}
        >
          <p>Você tem {plural(count, 'mudança que ainda não foi salva', 'mudanças que ainda não foram salvas')}. Se sair agora, {count === 1 ? 'ela se perde' : 'elas se perdem'}.</p>
        </Dialog>
      )}
    </div>
  );
}

function PartLinks({ title, icon: Icon, items, current }: { title: string; icon: LucideIcon; items: Part[]; current: string }) {
  return (
    <div className="set-group" data-guia={items[0]!.mine ? 'ajustes-abas' : 'ajustes-todos'}>
      <h2><Icon size={16} aria-hidden />{title}</h2>
      {items.map((part) => (
        <NavLink key={part.id} to={`/ajustes/${part.id}`} className={`set-link ${part.id === current ? 'on' : ''}`} aria-current={part.id === current ? 'page' : undefined}>
          <i><part.icon size={21} aria-hidden /></i>
          <span><strong>{part.label}</strong><small>{part.hint}</small></span>
          <ChevronRight size={18} aria-hidden />
        </NavLink>
      ))}
    </div>
  );
}

/** Para quem vale. Fica no alto de toda aba. */
function Seal({ part }: { part: Part }) {
  const Icon = part.mine ? User : Users;
  return (
    <div className={`seal ${part.mine ? 'mine' : ''}`}>
      <Icon size={22} aria-hidden />
      <div>
        <strong>{part.mine ? 'Só para você' : 'Para toda a organização'}</strong>
        <span>{part.mine ? 'Vale em qualquer computador em que você entrar' : part.canEdit ? part.who : 'Quem muda é o administrador'}</span>
      </div>
    </div>
  );
}

function SaveBar({ draft, count, onDone }: { draft: Draft; count: number; onDone: (draft: Draft) => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const problem = useMemo(() => troughProblem(draft.settings['trough.scale']), [draft.settings]);
  const save = useMutation({
    mutationFn: async () => {
      if (Object.keys(draft.settings).length > 0) {
        const { data } = await send<{ data: SettingsAnswer }>('PATCH', '/settings', { values: draft.settings });
        client.setQueryData(['settings'], data);
        // Se a outra parte falhar, esta já está salva e sai da lista.
        onDone({ ...draft, settings: {} });
      }
      if (Object.keys(draft.organization).length > 0) {
        await send('PATCH', '/organization', draft.organization);
        await client.invalidateQueries({ queryKey: ['organization'] });
        void client.invalidateQueries({ queryKey: ['me'] });
      }
    },
    onSuccess: () => {
      onDone(CLEAN);
      // Os avisos são contados com os prazos novos.
      void client.invalidateQueries({ queryKey: ['dashboard'] });
      void client.invalidateQueries({ queryKey: ['alert-kinds'] });
      toast('Ajustes salvos');
    },
  });
  return (
    <div className="save-bar" role="region" aria-label="Mudanças sem salvar">
      {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
      <div className="save-row">
        <p role="status">{problem || plural(count, 'mudança para salvar', 'mudanças para salvar')}</p>
        <Button icon={Undo2} disabled={save.isPending} onClick={() => onDone(CLEAN)}>Desfazer</Button>
        <Button variant="primary" icon={Save} busy={save.isPending} disabled={!!problem} onClick={() => save.mutate()}>Salvar ajustes</Button>
      </div>
    </div>
  );
}
