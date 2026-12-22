import {
  Baby, Beef, Boxes, Building2, CalendarDays, ClipboardList, Drumstick, FileSpreadsheet, FileText, FlaskConical, Handshake, MapPinned, ScrollText, FileBarChart, Fence, House, LayoutDashboard, LogOut, Menu, Search, Settings, ShieldCheck,
  Smartphone, Syringe, TriangleAlert, Truck, UserRoundCog, Users, type LucideIcon,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

import { AuthGate, useAuth } from './lib/auth';
import { kg } from './lib/format';
import { useAnimals, useConflicts, useProperties } from './lib/queries';
import { LoginPage } from './pages/login';
import { useAppearanceOwner } from './lib/appearance';
import { NoticeBell } from './ui/attention';
import { Button, EarTag, Empty, messageOf } from './ui/kit';

type Page = {
  path: string;
  label: string;
  icon: LucideIcon;
  group: string;
  /** Papéis que enxergam (Doc 7 §3); vazio = todos com sessão. */
  roles?: string[];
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

const SettingsPage = page(() => import('./pages/settings'), 'SettingsPage');

const HERD = 'Rebanho e sanidade';
const MOVE = 'Embarque e operação';
const BASE = 'Cadastros';
const PROOF = 'Comprovação';

const PAGES: Page[] = [
  { path: '/', label: 'Painel', icon: LayoutDashboard, group: '', screen: DashboardPage },
  { path: '/rebanho', label: 'Animais', icon: Beef, group: HERD, screen: HerdPage },
  { path: '/pastos', label: 'Pastos', icon: Fence, group: HERD, screen: PaddocksPage },
  { path: '/lotes', label: 'Lotes', icon: Boxes, group: HERD, screen: LotsPage },
  { path: '/sanidade', label: 'Vacinas e remédios', icon: Syringe, group: HERD, screen: HealthPage },
  { path: '/calendario', label: 'Calendário', icon: CalendarDays, group: HERD, screen: CalendarPage },
  { path: '/exames', label: 'Exames', icon: FlaskConical, group: HERD, screen: ExamsPage },
  { path: '/reproducao', label: 'Reprodução', icon: Baby, group: HERD, roles: ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'], screen: ReproductionPage },
  { path: '/embarques', label: 'Embarques', icon: Truck, group: MOVE, screen: ShipmentsPage },
  { path: '/viagens', label: 'Viagens', icon: MapPinned, group: MOVE, screen: RoutesPage },
  { path: '/gta', label: 'GTA', icon: ScrollText, group: MOVE, screen: GtaPage },
  { path: '/abate', label: 'Abate', icon: Drumstick, group: MOVE, roles: ['PROD', 'TECN', 'VETE', 'FRIG', 'CERT', 'AUDI', 'ADMO', 'ADMP'], screen: SlaughterPage },
  { path: '/registros', label: 'Registros do campo', icon: ClipboardList, group: MOVE, screen: JournalPage },
  { path: '/pendencias', label: 'Pendências', icon: TriangleAlert, group: MOVE, screen: ConflictsPage },
  { path: '/pessoas', label: 'Pessoas', icon: Users, group: BASE, roles: ['ADMO', 'ADMP'], screen: PeoplePage },
  { path: '/aparelhos', label: 'Aparelhos', icon: Smartphone, group: BASE, roles: ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'], screen: DevicesPage },
  { path: '/propriedades', label: 'Propriedades', icon: House, group: BASE, screen: PropertiesPage },
  { path: '/parceiros', label: 'Parceiros', icon: Handshake, group: BASE, screen: PartnersPage },
  { path: '/frota', label: 'Frota', icon: Truck, group: BASE, screen: FleetPage },
  { path: '/documentos', label: 'Documentos', icon: FileText, group: BASE, screen: DocumentsPage },
  { path: '/organizacao', label: 'Organização', icon: Building2, group: BASE, roles: ['PROD', 'ADMO', 'ADMP'], screen: OrganizationPage },
  { path: '/importar', label: 'Trazer planilha', icon: FileSpreadsheet, group: BASE, roles: ['OPER', 'PROD', 'TECN'], screen: ImportPage },
  { path: '/relatorios', label: 'Relatórios', icon: FileBarChart, group: PROOF, roles: ['PROD', 'TECN', 'VETE', 'CERT', 'FRIG', 'AUDI', 'ADMO', 'ADMP'], screen: ReportsPage },
  { path: '/provas', label: 'Provas', icon: ShieldCheck, group: PROOF, screen: ProofsPage },
  { path: '/auditoria', label: 'Quem mexeu', icon: UserRoundCog, group: PROOF, roles: ['PROD', 'AUDI', 'ADMO', 'ADMP'], screen: AuditPage },
];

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
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);
  const pages = PAGES.filter((item) => !item.roles || hasRole(...item.roles));

  return (
    <div className="shell">
      <Sidebar pages={pages} open={open} />
      {open && <button type="button" className="scrim" aria-label="Fechar menu" onClick={() => setOpen(false)} />}
      <div>
        <div className="topbar">
          <Button className="menu-toggle" icon={Menu} aria-label="Abrir menu" onClick={() => setOpen(true)} />
          <PropertySelect />
          <GlobalSearch />
          <NoticeBell />
        </div>
        <main className="page">
          <Suspense fallback={<div className="skeleton"><i /><i /></div>}>
            <Routes>
              {pages.map((item) => <Route key={item.path} path={item.path} element={<item.screen />} />)}
              <Route path="/ajustes" element={<SettingsPage />} />
              <Route path="/rebanho/:animalId" element={<AnimalPage />} />
              <Route path="*" element={(
                <Empty title="Página não encontrada" action={<Link className="btn primary" to="/">Voltar ao painel</Link>}>
                  O endereço mudou ou seu acesso não inclui esta parte.
                </Empty>
              )} />
            </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}

function Sidebar({ pages, open }: { pages: Page[]; open: boolean }) {
  const { user, signOut } = useAuth();
  const conflicts = useConflicts().data?.length ?? 0;
  const groups = [...new Set(pages.map((item) => item.group))];
  return (
    <aside className={`side ${open ? 'open' : ''}`}>
      <Link className="brand" to="/"><img src="/favicon.svg" alt="" /><strong>Soberano</strong></Link>
      <nav aria-label="Principal">
        {groups.map((group) => (
          <div key={group} className="nav-group">
            {group && <span>{group}</span>}
            {pages.filter((item) => item.group === group).map((item) => (
              <NavLink key={item.path} to={item.path} end={item.path === '/'} className="nav-link">
                <item.icon size={20} aria-hidden />
                {item.label}
                {item.path === '/pendencias' && conflicts > 0 && <span className="nav-count">{conflicts}</span>}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="side-bottom">
        <NavLink to="/ajustes" className="nav-link"><Settings size={20} aria-hidden />Ajustes</NavLink>
        <div className="side-foot">
          <div><strong>{user.name}</strong><small>{user.email ?? 'Entrada por código'}</small></div>
          <button type="button" onClick={signOut} aria-label="Sair" title="Sair"><LogOut size={20} aria-hidden /></button>
        </div>
      </div>
    </aside>
  );
}

function PropertySelect() {
  const { user, chooseProperty } = useAuth();
  const properties = (useProperties().data ?? []).filter((item) => item.active || item.id === user.propertyId);
  if (properties.length < 2) return <strong>{user.propertyName}</strong>;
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

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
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
    input.current?.blur();
    navigate(`/rebanho/${animalId}`);
  };

  return (
    <div className="search" role="search">
      <Search size={18} aria-hidden />
      <input
        ref={input}
        type="search"
        aria-label="Procurar animal pelo brinco"
        placeholder="Procurar brinco (Ctrl K)"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(0);
        }}
        onBlur={() => setTimeout(() => setQuery(''), 150)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') setCursor((value) => Math.min(value + 1, found.length - 1));
          else if (event.key === 'ArrowUp') setCursor((value) => Math.max(value - 1, 0));
          else if (event.key === 'Enter' && found[cursor]) open(found[cursor].animalId);
          else if (event.key === 'Escape') setQuery('');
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
