import {
  Baby, Beef, Boxes, Building2, CalendarDays, ChevronDown, ClipboardList, Drumstick, FileSpreadsheet, FileText, FlaskConical, Handshake, History, MapPinned, Megaphone, ScrollText, FileBarChart, Fence, House, LayoutDashboard, LogOut, Menu, Search, Settings, ShieldCheck,
  Smartphone, Syringe, TriangleAlert, Truck, UserRoundCog, Users, X, type LucideIcon,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

import { AuthGate, useAuth } from './lib/auth';
import { kg, time } from './lib/format';
import { useAnimals, useConflicts, useNotices, useProperties } from './lib/queries';
import { LoginPage } from './pages/login';
import { useAppearanceOwner } from './lib/appearance';
import { NoticeBell } from './ui/attention';
import { Entrance } from './ui/entrance';
import { Avatar, Button, Card, EarTag, Empty, messageOf } from './ui/kit';
import { PasswordForm } from './ui/password';

type Page = {
  path: string;
  label: string;
  /** Nome curto, para a barra de baixo do celular. */
  short?: string;
  icon: LucideIcon;
  group: string;
  /** Papéis que enxergam (Doc 7 §3 e o que a API deixa ler). */
  roles: string[];
  screen: ComponentType;
};

const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(async () => ({ default: (await load())[name] }));

const DashboardPage = page(() => import('./pages/dashboard'), 'DashboardPage');
const HerdPage = page(() => import('./pages/herd'), 'HerdPage');
const AnimalPage = page(() => import('./pages/animal'), 'AnimalPage');
const PaddocksPage = page(() => import('./pages/paddocks'), 'PaddocksPage');
const LotsPage = page(() => import('./pages/lots'), 'LotsPage');
const HealthPage = page(() => import('./pages/health'), 'HealthPage');
const ShipmentsPage = page(() => import('./pages/shipments'), 'ShipmentsPage');
const JournalPage = page(() => import('./pages/journal'), 'JournalPage');
const ConflictsPage = page(() => import('./pages/conflicts'), 'ConflictsPage');
const NoticesPage = page(() => import('./pages/notices'), 'NoticesPage');
const PeoplePage = page(() => import('./pages/people'), 'PeoplePage');
const DevicesPage = page(() => import('./pages/devices'), 'DevicesPage');
const PropertiesPage = page(() => import('./pages/properties'), 'PropertiesPage');
const ReportsPage = page(() => import('./pages/reports'), 'ReportsPage');
const ProofsPage = page(() => import('./pages/proofs'), 'ProofsPage');
const AuditPage = page(() => import('./pages/audit'), 'AuditPage');

const DocumentsPage = page(() => import('./pages/documents'), 'DocumentsPage');
const PartnersPage = page(() => import('./pages/partners'), 'PartnersPage');
const FleetPage = page(() => import('./pages/fleet'), 'FleetPage');
const GtaPage = page(() => import('./pages/gta'), 'GtaPage');
const RoutesPage = page(() => import('./pages/routes'), 'RoutesPage');
const ExamsPage = page(() => import('./pages/exams'), 'ExamsPage');
const CalendarPage = page(() => import('./pages/calendar'), 'CalendarPage');
const ReproductionPage = page(() => import('./pages/reproduction'), 'ReproductionPage');
const SlaughterPage = page(() => import('./pages/slaughter'), 'SlaughterPage');
const PublicLotPage = page(() => import('./pages/public-lot'), 'PublicLotPage');
const ImportPage = page(() => import('./pages/import'), 'ImportPage');
const OrganizationPage = page(() => import('./pages/organization'), 'OrganizationPage');

const ProfilePage = page(() => import('./pages/profile'), 'ProfilePage');
const SettingsPage = page(() => import('./pages/settings'), 'SettingsPage');
const ClientsPage = page(() => import('./pages/clients'), 'ClientsPage');
const ClientPage = page(() => import('./pages/clients'), 'ClientPage');
const SupportPage = page(() => import('./pages/support'), 'SupportPage');

const HERD = 'Rebanho e sanidade';
const MOVE = 'Embarque e operação';
const BASE = 'Cadastros';
const PROOF = 'Comprovação';

/** Gente de dentro da fazenda; o transportador só vê as viagens dele. */
const STAFF = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'FRIG', 'AUDI', 'ADMO', 'ADMP'];
const FARM = STAFF.filter((role) => role !== 'FRIG');
const ROAD = [...STAFF, 'TRAN'];

const PAGES: Page[] = [
  { path: '/', label: 'Painel', icon: LayoutDashboard, group: '', roles: STAFF, screen: DashboardPage },
  { path: '/rebanho', label: 'Animais', icon: Beef, group: HERD, roles: STAFF, screen: HerdPage },
  { path: '/pastos', label: 'Pastos', icon: Fence, group: HERD, roles: FARM, screen: PaddocksPage },
  { path: '/lotes', label: 'Lotes', icon: Boxes, group: HERD, roles: FARM, screen: LotsPage },
  { path: '/sanidade', label: 'Vacinas e remédios', icon: Syringe, group: HERD, roles: FARM, screen: HealthPage },
  { path: '/calendario', label: 'Calendário', icon: CalendarDays, group: HERD, roles: FARM, screen: CalendarPage },
  { path: '/exames', label: 'Exames', icon: FlaskConical, group: HERD, roles: FARM, screen: ExamsPage },
  { path: '/reproducao', label: 'Reprodução', icon: Baby, group: HERD, roles: FARM, screen: ReproductionPage },
  { path: '/embarques', label: 'Embarques', icon: Truck, group: MOVE, roles: STAFF, screen: ShipmentsPage },
  { path: '/viagens', label: 'Viagens', icon: MapPinned, group: MOVE, roles: ROAD, screen: RoutesPage },
  { path: '/gta', label: 'GTA', icon: ScrollText, group: MOVE, roles: ROAD, screen: GtaPage },
  { path: '/abate', label: 'Abate', icon: Drumstick, group: MOVE, roles: ['PROD', 'TECN', 'VETE', 'FRIG', 'CERT', 'AUDI', 'ADMO', 'ADMP'], screen: SlaughterPage },
  { path: '/registros', label: 'Registros do campo', icon: ClipboardList, group: MOVE, roles: FARM, screen: JournalPage },
  { path: '/avisos', label: 'Avisos do campo', short: 'Avisos', icon: Megaphone, group: MOVE, roles: STAFF, screen: NoticesPage },
  { path: '/pendencias', label: 'Pendências', icon: TriangleAlert, group: MOVE, roles: STAFF.filter((role) => role !== 'CERT'), screen: ConflictsPage },
  { path: '/pessoas', label: 'Pessoas', icon: Users, group: BASE, roles: ['ADMO', 'ADMP'], screen: PeoplePage },
  { path: '/aparelhos', label: 'Aparelhos', icon: Smartphone, group: BASE, roles: ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'], screen: DevicesPage },
  { path: '/propriedades', label: 'Propriedades', icon: House, group: BASE, roles: STAFF, screen: PropertiesPage },
  { path: '/parceiros', label: 'Parceiros', icon: Handshake, group: BASE, roles: STAFF, screen: PartnersPage },
  { path: '/frota', label: 'Frota', icon: Truck, group: BASE, roles: STAFF, screen: FleetPage },
  { path: '/documentos', label: 'Documentos', icon: FileText, group: BASE, roles: STAFF, screen: DocumentsPage },
  { path: '/organizacao', label: 'Organização', icon: Building2, group: BASE, roles: ['PROD', 'ADMO', 'ADMP'], screen: OrganizationPage },
  { path: '/importar', label: 'Trazer planilha', icon: FileSpreadsheet, group: BASE, roles: ['OPER', 'PROD', 'TECN'], screen: ImportPage },
  { path: '/relatorios', label: 'Relatórios', icon: FileBarChart, group: PROOF, roles: ['PROD', 'TECN', 'VETE', 'CERT', 'FRIG', 'AUDI', 'ADMO', 'ADMP'], screen: ReportsPage },
  { path: '/provas', label: 'Provas', icon: ShieldCheck, group: PROOF, roles: STAFF, screen: ProofsPage },
  { path: '/auditoria', label: 'Quem mexeu', icon: UserRoundCog, group: PROOF, roles: ['PROD', 'AUDI', 'ADMO', 'ADMP'], screen: AuditPage },
];

/** Quem é da plataforma, fora do suporte, não tem fazenda: cuida dos clientes. */
const PLATFORM_PAGES: Page[] = [
  { path: '/clientes', label: 'Clientes', icon: Building2, group: '', roles: ['ADMP'], screen: ClientsPage },
  { path: '/suporte', label: 'Acessos do suporte', short: 'Suporte', icon: History, group: '', roles: ['ADMP'], screen: SupportPage },
  { path: '/pessoas', label: 'Equipe', icon: Users, group: '', roles: ['ADMO', 'ADMP'], screen: PeoplePage },
  { path: '/auditoria', label: 'Quem mexeu', short: 'Mudanças', icon: UserRoundCog, group: '', roles: ['PROD', 'AUDI', 'ADMO', 'ADMP'], screen: AuditPage },
];

/** As quatro primeiras que a pessoa enxerga ficam na barra de baixo do celular. */
const BAR = ['/', '/clientes', '/rebanho', '/suporte', '/avisos', '/embarques', '/viagens', '/pessoas', '/gta', '/auditoria'];

export function App() {
  return (
    <Routes>
      {/* Página do QR da carne: qualquer pessoa abre, sem entrar no sistema. */}
      <Route path="/carne/:code" element={<Suspense fallback={null}><PublicLotPage /></Suspense>} />
      <Route path="*" element={<Private />} />
    </Routes>
  );
}

function Private() {
  return (
    <AuthGate
      login={(onDone) => <LoginPage onDone={onDone} />}
      loading={<Empty title="Abrindo a fazenda…" />}
      failed={(error, retry, signOut) => (
        <Empty title="Não foi possível abrir" action={(
          <div className="row">
            <Button variant="primary" onClick={retry}>Tentar de novo</Button>
            <Button onClick={signOut}>Entrar com outra conta</Button>
          </div>
        )}>{messageOf(error)}</Empty>
      )}
      suspended={(message, signOut) => (
        <Entrance className="gate">
          <Card><Empty title="Acesso suspenso" action={<Button variant="primary" icon={LogOut} onClick={signOut}>Sair</Button>}>{message}</Empty></Card>
        </Entrance>
      )}
      newPassword={(onDone, signOut) => (
        <Entrance className="gate">
          <Card title="Crie a sua senha">
            <div className="stack">
              <p>A senha que você usou foi criada por outra pessoa. Troque agora para continuar.</p>
              <PasswordForm onDone={onDone} />
              <div><Button variant="quiet" icon={LogOut} onClick={signOut}>Sair</Button></div>
            </div>
          </Card>
        </Entrance>
      )}
    >
      <Shell />
    </AuthGate>
  );
}

function Shell() {
  const { user, hasRole } = useAuth();
  useAppearanceOwner(user.actorId);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const content = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // Gaveta do celular: o resto da tela sai de alcance até ela fechar.
  useEffect(() => {
    if (!open) return;
    const behind = content.current;
    const close = () => setOpen(false);
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    const desktop = window.matchMedia('(min-width: 961px)');
    const below = bar.current;
    if (behind) behind.inert = true;
    if (below) below.inert = true;
    document.addEventListener('keydown', escape);
    desktop.addEventListener('change', close);
    return () => {
      if (behind) behind.inert = false;
      if (below) below.inert = false;
      document.removeEventListener('keydown', escape);
      desktop.removeEventListener('change', close);
      toggle.current?.focus();
    };
  }, [open]);

  const platform = user.organizationType === 'FOUNDATION' && !user.support;
  const driver = !hasRole(...STAFF);
  // Quem tem fazendas marcadas não vê o histórico da conta inteira (a API recusa).
  const pages = (platform ? PLATFORM_PAGES : PAGES)
    .filter((item) => hasRole(...item.roles) && !(item.path === '/auditoria' && user.propertyIds));
  const has = (path: string) => pages.some((item) => item.path === path);
  const home = pages[0]?.path ?? '/ajustes';

  return (
    <div className="shell">
      <Sidebar pages={pages} open={open} onClose={() => setOpen(false)} />
      {open && <button type="button" className="scrim" tabIndex={-1} aria-label="Fechar menu" onClick={() => setOpen(false)} />}
      <div ref={content}>
        <div className="top">
          {user.support && <SupportBar />}
          <div className="topbar">
            {platform ? <strong className="topbar-name">{user.organizationName}</strong> : <PropertySelect />}
            {has('/rebanho') && <GlobalSearch />}
            {/* Os avisos contam a fazenda inteira: não servem à plataforma nem ao motorista. */}
            {!platform && !driver && <NoticeBell />}
            <NavLink to="/perfil" className="me-link" aria-label={`Meu perfil, ${user.name}`} title="Meu perfil"><Avatar name={user.name} /></NavLink>
          </div>
        </div>
        <main className="page">
          <Suspense fallback={<div className="skeleton"><i /><i /></div>}>
            <Routes>
              {pages.map((item) => <Route key={item.path} path={item.path} element={<item.screen />} />)}
              {!has('/') && <Route path="/" element={<Navigate to={home} replace />} />}
              <Route path="/perfil" element={<ProfilePage />} />
              <Route path="/ajustes" element={<SettingsPage />} />
              {has('/rebanho') && <Route path="/rebanho/:animalId" element={<AnimalPage />} />}
              {has('/clientes') && <Route path="/clientes/:id" element={<ClientPage />} />}
              <Route path="*" element={(
                <Empty title="Página não encontrada" action={<Link className="btn primary" to="/">Voltar ao começo</Link>}>
                  O endereço mudou ou seu acesso não inclui esta parte.
                </Empty>
              )} />
            </Routes>
          </Suspense>
        </main>
      </div>
      <nav ref={bar} className="bottom-bar" aria-label="Atalhos">
        {BAR.flatMap((path) => pages.filter((item) => item.path === path)).slice(0, 4).map((item) => (
          <NavLink key={item.path} to={item.path} end={item.path === '/'}>
            <i><item.icon size={21} aria-hidden /></i>
            <span>{item.short ?? item.label}</span>
            <WaitingCount paths={[item.path]} />
          </NavLink>
        ))}
        <button ref={toggle} type="button" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <i><Menu size={21} aria-hidden /></i>
          <span>Menu</span>
        </button>
      </nav>
    </div>
  );
}

function SupportBar() {
  const { user, exitSupport } = useAuth();
  const [busy, setBusy] = useState(false);
  const support = user.support!;
  return (
    <div className="support-bar" role="region" aria-label="Modo suporte">
      <p>Suporte em <strong>{support.organizationName}</strong> · até {time(support.expiresAt)} · tudo fica registrado no seu nome</p>
      <Button small busy={busy} onClick={() => { setBusy(true); void exitSupport().finally(() => setBusy(false)); }}>Sair do suporte</Button>
    </div>
  );
}

const MENU_KEY = 'soberano.menu';

function savedGroups(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(MENU_KEY) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

/** E-mail longo quebra no @, não no meio do endereço. */
function Email({ value }: { value: string }) {
  const [name, host] = value.split('@');
  return <>{name}@<wbr />{host}</>;
}

/** O que espera decisão nas páginas dadas: o item do menu conta o seu, o grupo fechado soma. */
function WaitingCount({ paths }: { paths: string[] }) {
  const wantsConflicts = paths.includes('/pendencias');
  const wantsNotices = paths.includes('/avisos');
  const conflicts = useConflicts(wantsConflicts).data;
  const notices = useNotices('open', wantsNotices).data;
  const pending = wantsConflicts ? conflicts?.length ?? 0 : 0;
  const open = wantsNotices ? notices?.length ?? 0 : 0;
  if (pending + open === 0) return null;
  const words = [open > 0 && 'avisos do campo', pending > 0 && 'pendências'].filter(Boolean).join(' e ');
  return <span className="nav-count">{pending + open}<span className="sr-only"> {words}</span></span>;
}

function Sidebar({ pages, open, onClose }: { pages: Page[]; open: boolean; onClose: () => void }) {
  const { user, signOut } = useAuth();
  const { pathname } = useLocation();
  const nav = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState(savedGroups);
  /** O grupo da página atual abre sozinho; fechá-lo vale até a pessoa mudar de página. */
  const [shut, setShut] = useState('');
  const current = pages.find((item) => item.path !== '/' && (pathname === item.path || pathname.startsWith(`${item.path}/`)))?.group;
  const groups = [...new Set(pages.map((item) => item.group))];

  useEffect(() => setShut(''), [pathname]);
  useEffect(() => { nav.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); }, [pathname, open]);
  useEffect(() => { if (open) closeButton.current?.focus(); }, [open]);

  /** Grupo aberto lá embaixo rola até aparecer. */
  const reveal = useRef<HTMLElement | null>(null);
  useEffect(() => {
    reveal.current?.scrollIntoView({ block: 'nearest' });
    reveal.current = null;
  });

  const flip = (group: string, show: boolean) => {
    const next = show ? [...opened.filter((name) => name !== group), group] : opened.filter((name) => name !== group);
    setOpened(next);
    setShut(!show && group === current ? group : '');
    try {
      localStorage.setItem(MENU_KEY, JSON.stringify(next));
    } catch { /* sem armazenamento, vale só enquanto a aba estiver aberta */ }
  };

  const link = (item: Page) => (
    <NavLink key={item.path} to={item.path} end={item.path === '/'} className="nav-link" onClick={onClose}>
      <item.icon size={20} aria-hidden />
      {item.label}
      <WaitingCount paths={[item.path]} />
    </NavLink>
  );

  return (
    <aside className={`side ${open ? 'open' : ''}`} role={open ? 'dialog' : undefined} aria-modal={open || undefined} aria-label="Menu">
      <div className="side-head">
        <Link className="brand" to="/" onClick={onClose}><img src="/favicon.svg" alt="" /><strong>Soberano</strong></Link>
        <button ref={closeButton} type="button" className="side-close" aria-label="Fechar menu" onClick={onClose}><X size={22} aria-hidden /></button>
      </div>
      {user.support && <p className="side-support">Suporte em {user.support.organizationName}</p>}
      <nav ref={nav} aria-label="Principal">
        {groups.map((group, index) => {
          const items = pages.filter((item) => item.group === group);
          if (!group) return <div key={group}>{items.map(link)}</div>;
          const shown = group === current ? shut !== group : opened.includes(group);
          return (
            <div key={group} className="nav-group">
              <button
                type="button" aria-expanded={shown} aria-controls={`menu-${index}`}
                onClick={(event) => {
                  if (!shown) reveal.current = event.currentTarget.parentElement;
                  flip(group, !shown);
                }}
              >
                <span>{group}</span>
                {!shown && <WaitingCount paths={items.map((item) => item.path)} />}
                <ChevronDown size={18} aria-hidden />
              </button>
              <div id={`menu-${index}`} hidden={!shown}>{shown && items.map(link)}</div>
            </div>
          );
        })}
      </nav>
      <div className="side-bottom">
        <NavLink to="/ajustes" className="nav-link" onClick={onClose}><Settings size={20} aria-hidden />Ajustes</NavLink>
        <div className="side-foot">
          <NavLink to="/perfil" onClick={onClose} title="Meu perfil">
            <Avatar name={user.name} size={36} />
            <div><strong>{user.name}</strong><small>{user.email ? <Email value={user.email} /> : 'Entrada por código'}</small></div>
          </NavLink>
          <button type="button" onClick={signOut} aria-label="Sair" title="Sair"><LogOut size={20} aria-hidden /></button>
        </div>
      </div>
    </aside>
  );
}

function PropertySelect() {
  const { user, chooseProperty } = useAuth();
  const properties = (useProperties().data ?? []).filter((item) => item.active || item.id === user.propertyId);
  if (properties.length < 2) return <strong className="topbar-name">{user.propertyName}</strong>;
  return (
    <select aria-label="Propriedade" value={user.propertyId} onChange={(event) => chooseProperty(event.target.value)}>
      {properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
    </select>
  );
}

/** Ctrl+K: acha o animal pelo número, chip ou registro oficial de qualquer tela. */
function GlobalSearch() {
  const navigate = useNavigate();
  const animals = useAnimals().data;
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  /** No celular a busca fica recolhida num botão. */
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (expanded) input.current?.focus(); }, [expanded]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setExpanded(true);
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const term = query.trim().toLowerCase();
  const found = useMemo(() => term && animals
    ? animals.filter((animal) => [animal.visualTagNumber, animal.rfidCode, animal.secondaryRfidCode, animal.officialAnimalId]
      .some((value) => value?.toLowerCase().includes(term)))
      .sort((a, b) => Number(b.visualTagNumber?.toLowerCase() === term) - Number(a.visualTagNumber?.toLowerCase() === term))
      .slice(0, 7)
    : [], [animals, term]);

  const open = (animalId: string) => {
    setQuery('');
    setExpanded(false);
    input.current?.blur();
    navigate(`/rebanho/${animalId}`);
  };

  return (
    <div className={`search ${expanded ? 'expanded' : ''}`} role="search">
      <button type="button" className="btn search-open" aria-label="Procurar animal" onClick={() => setExpanded(true)}><Search size={18} aria-hidden /></button>
      <Search size={18} aria-hidden />
      <input
        ref={input}
        type="search"
        aria-label="Procurar animal pelo brinco"
        placeholder="Procurar brinco"
        title="Atalho: Ctrl K"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(0);
        }}
        onBlur={() => setTimeout(() => {
          setQuery('');
          setExpanded(false);
        }, 150)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') setCursor((value) => Math.min(value + 1, found.length - 1));
          else if (event.key === 'ArrowUp') setCursor((value) => Math.max(value - 1, 0));
          else if (event.key === 'Enter' && found[cursor]) open(found[cursor].animalId);
          else if (event.key === 'Escape') {
            setQuery('');
            setExpanded(false);
          }
        }}
      />
      {term && animals && (
        <div className="search-results">
          {found.length === 0 && <p>Nenhum animal com “{query.trim()}”.</p>}
          {found.map((animal, index) => (
            <button key={animal.animalId} type="button" className={index === cursor ? 'on' : ''} onMouseDown={(event) => event.preventDefault()} onClick={() => open(animal.animalId)}>
              <EarTag number={animal.visualTagNumber} size={34} />
              <span>{animal.sex === 'F' ? 'Fêmea' : 'Macho'}, {kg(animal.lastWeightKg)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
