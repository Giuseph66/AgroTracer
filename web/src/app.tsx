import {
  Bell, Boxes, Building2, CalendarDays, ChartColumn, ClipboardList, CloudRain, Drumstick, FileBarChart, FileSpreadsheet, FileText, FlaskConical, Handshake, History, KeyRound, Layers, LayoutDashboard, ListTodo, LogOut, MapPinned, Megaphone, Menu, Receipt, ScrollText, ShieldCheck, Smartphone, TriangleAlert, UserRoundCog, Users,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';

import { HelpProvider } from './help/guide';
import { Helper } from './help/helper';
import { seesPage, type Area } from './lib/areas';
import { AuthGate, PageArea, useAuth } from './lib/auth';
import { time } from './lib/format';
import { PageSearchProvider } from './lib/page-search';
import { pageResource, stateOf } from './lib/plan';
import { LiveProvider } from './lib/live';
import { useProperties } from './lib/queries';
import { LoginPage } from './pages/login';
import './lib/leave';
import { forgetArrival, useAccountAppearance, useStartPage } from './lib/settings';
import { NoticeBell } from './ui/attention';
import { Entrance } from './ui/entrance';
import { Barn, Calf, Cow, Fence, Needle, Trough, Truck } from './ui/field-icons';
import { Avatar, Button, Card, Empty, messageOf } from './ui/kit';
import { Announcements } from './ui/announcements';
import { BillingNotice } from './ui/billing-notice';
import { PrintBrand } from './ui/print-brand';
import { PasswordForm } from './ui/password';
import { Picker } from './ui/picker';
import { Sidebar, WaitingCount, type Page } from './ui/sidebar';
import { TopSearch } from './ui/top-search';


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
const TasksPage = page(() => import('./pages/tasks'), 'TasksPage');
const InboxPage = page(() => import('./pages/inbox'), 'InboxPage');
const PeoplePage = page(() => import('./pages/people'), 'PeoplePage');
const DevicesPage = page(() => import('./pages/devices'), 'DevicesPage');
const PropertiesPage = page(() => import('./pages/properties'), 'PropertiesPage');
const ReportsPage = page(() => import('./pages/reports'), 'ReportsPage');
const ProofsPage = page(() => import('./pages/proofs'), 'ProofsPage');
const AuditPage = page(() => import('./pages/audit'), 'AuditPage');

const DocumentsPage = page(() => import('./pages/documents'), 'DocumentsPage');
const PartnerPage = page(() => import('./pages/partner'), 'PartnerPage');
const PartnersPage = page(() => import('./pages/partners'), 'PartnersPage');
const FleetPage = page(() => import('./pages/fleet'), 'FleetPage');
const GtaPage = page(() => import('./pages/gta'), 'GtaPage');
const InvoicesPage = page(() => import('./pages/invoices'), 'InvoicesPage');
const InvoiceDraftPage = page(() => import('./pages/invoice-draft'), 'InvoiceDraftPage');
const RoutesPage = page(() => import('./pages/routes'), 'RoutesPage');
const JourneyPage = page(() => import('./pages/shipments/journey-page'), 'JourneyPage');
const ExamsPage = page(() => import('./pages/exams'), 'ExamsPage');
const CalendarPage = page(() => import('./pages/calendar'), 'CalendarPage');
const ReproductionPage = page(() => import('./pages/reproduction'), 'ReproductionPage');
const SlaughterPage = page(() => import('./pages/slaughter'), 'SlaughterPage');
const PublicLotPage = page(() => import('./pages/public-lot'), 'PublicLotPage');
const ImportPage = page(() => import('./pages/import'), 'ImportPage');

const InsightsPage = page(() => import('./pages/insights'), 'InsightsPage');
const RoundsPage = page(() => import('./pages/rounds'), 'RoundsPage');
const TroughPage = page(() => import('./pages/trough'), 'TroughPage');
const RolesPage = page(() => import('./pages/roles'), 'RolesPage');
const HelpPage = page(() => import('./pages/help'), 'HelpPage');
const PrivacyPage = page(() => import('./pages/privacy'), 'PrivacyPage');
const PublicTermsPage = page(() => import('./pages/privacy'), 'PublicTermsPage');
const ProfilePage = page(() => import('./pages/profile'), 'ProfilePage');
const SettingsPage = lazy(async () => ({ default: (await import('./pages/settings')).SettingsPage }));
const ClientsPage = page(() => import('./pages/clients'), 'ClientsPage');
const ClientPage = page(() => import('./pages/clients'), 'ClientPage');
const PlansPage = page(() => import('./pages/plans'), 'PlansPage');
const FarmRequestsPage = page(() => import('./pages/plans'), 'FarmRequestsPage');
const SupportPage = page(() => import('./pages/support'), 'SupportPage');
const HelpRequestsPage = page(() => import('./pages/help-requests'), 'HelpRequestsPage');
const HelpRequestPage = page(() => import('./pages/help-requests'), 'HelpRequestPage');
const PlatformHelpRequestPage = page(() => import('./pages/help-requests'), 'PlatformHelpRequestPage');
const AnnouncementsPage = page(() => import('./pages/announcements'), 'AnnouncementsPage');

const HERD = 'Rebanho';
const CARE = 'Sanidade';
const ROADS = 'Transporte';
const DAILY = 'Dia a dia';
const BASE = 'Cadastros';
const PROOF = 'Comprovação';

/** Gente de dentro da fazenda; o transportador só vê as viagens dele. */
const STAFF = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'FRIG', 'AUDI', 'ADMO', 'ADMP'];
const FARM = STAFF.filter((role) => role !== 'FRIG');
const ROAD = [...STAFF, 'TRAN'];

/** O diário mostra só os registros das áreas que a pessoa vê. */
const FACTS: Area[] = ['HERD', 'HEALTH', 'REPRODUCTION', 'TROUGH', 'SHIPMENTS', 'SLAUGHTER'];

export const PAGES: Page[] = [
  { path: '/', label: 'Painel', icon: LayoutDashboard, group: '', roles: STAFF, area: 'HERD', screen: DashboardPage, words: 'início começo resumo hoje precisa de você' },
  { path: '/notificacoes', label: 'Avisos', icon: Bell, group: '', roles: STAFF, area: ['HERD', 'HEALTH', 'SHIPMENTS', 'NOTICES', 'DOCUMENTS'], screen: InboxPage, words: 'notificação notificações sino precisa de você alerta lembrete urgente' },
  { path: '/indicadores', label: 'Indicadores', icon: ChartColumn, group: '', roles: FARM, area: 'REPORTS', screen: InsightsPage, words: 'gráficos dashboard desempenho números ganho de peso gmd evolução' },
  { path: '/rebanho', label: 'Animais', icon: Cow, group: HERD, roles: STAFF, area: 'HERD', screen: HerdPage, words: 'boi vaca gado rebanho brinco chip peso cadastrar animal' },
  { path: '/pastos', label: 'Pastos', icon: Fence, group: HERD, roles: FARM, area: 'HERD', screen: PaddocksPage, words: 'piquete área mapa cerca lotação' },
  { path: '/ronda', label: 'Ronda e chuva', short: 'Ronda', icon: CloudRain, group: HERD, roles: FARM, area: 'HERD', screen: RoundsPage, words: 'contagem contar pasto água cocho cerca pluviômetro milímetro sal ração' },
  { path: '/lotes', label: 'Lotes', icon: Boxes, group: HERD, roles: FARM, area: 'HERD', screen: LotsPage, words: 'grupo turma separar' },
  { path: '/cocho', label: 'Leitura de cocho', short: 'Cocho', icon: Trough, group: HERD, roles: FARM, area: 'TROUGH', screen: TroughPage, words: 'trato ração comida confinamento sobra nota' },
  { path: '/reproducao', label: 'Reprodução', icon: Calf, group: HERD, roles: FARM, area: 'REPRODUCTION', screen: ReproductionPage, words: 'cria bezerro parto prenhez inseminação cobertura touro nascimento cio desmame' },
  { path: '/sanidade', label: 'Vacinas e remédios', icon: Needle, group: CARE, roles: FARM, area: 'HEALTH', screen: HealthPage, words: 'vacinar tratamento vermífugo carência quarentena doença' },
  { path: '/calendario', label: 'Calendário', icon: CalendarDays, group: CARE, roles: FARM, area: 'HEALTH', screen: CalendarPage, words: 'agenda protocolo próxima vacina aftosa brucelose' },
  { path: '/exames', label: 'Exames', icon: FlaskConical, group: CARE, roles: FARM, area: 'HEALTH', screen: ExamsPage, words: 'laboratório resultado tuberculose brucelose sangue' },
  { path: '/embarques', label: 'Embarques', icon: Truck, group: ROADS, roles: STAFF, area: 'SHIPMENTS', screen: ShipmentsPage, words: 'pasta do embarque carregar venda saída nota fiscal imprimir motorista caminhão' },
  { path: '/viagens', label: 'Viagens', icon: MapPinned, group: ROADS, roles: ROAD, area: 'SHIPMENTS', screen: RoutesPage, words: 'rastrear mapa onde está caminhão ao vivo tempo real chegada' },
  { path: '/gta', label: 'GTA', icon: ScrollText, group: ROADS, roles: ROAD, area: 'SHIPMENTS', screen: GtaPage, words: 'guia de trânsito animal documento validade' },
  // Nota é venda, com valor: o mesmo recorte dos combinados.
  { path: '/nota-fiscal', label: 'Nota fiscal', icon: Receipt, group: ROADS, roles: ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'], area: 'SHIPMENTS', screen: InvoicesPage, words: 'nf nfe danfe xml rascunho venda chave de acesso' },
  { path: '/frota', label: 'Frota', icon: Truck, group: ROADS, roles: STAFF, area: 'SHIPMENTS', screen: FleetPage, words: 'caminhão motorista placa cnh veículo transportadora código do motorista' },
  { path: '/avisos', label: 'Avisos do campo', short: 'Campo', icon: Megaphone, group: DAILY, roles: STAFF, area: 'NOTICES', screen: NoticesPage, words: 'cerca quebrada sem água doente sumiu' },
  { path: '/tarefas', label: 'Tarefas', icon: ListTodo, group: DAILY, roles: ['OPER', 'PROD', 'TECN', 'VETE', 'AUDI', 'ADMO', 'ADMP'], area: 'NOTICES', screen: TasksPage, words: 'serviço fazer pedido equipe afazer pendente atrasado' },
  { path: '/pendencias', label: 'Pendências', icon: TriangleAlert, group: DAILY, roles: STAFF.filter((role) => role !== 'CERT'), area: 'NOTICES', screen: ConflictsPage, words: 'conflito recusado problema resolver erro' },
  { path: '/registros', label: 'Registros do campo', icon: ClipboardList, group: DAILY, roles: FARM, area: FACTS, screen: JournalPage, words: 'histórico o que foi feito diário' },
  { path: '/abate', label: 'Abate', icon: Drumstick, group: DAILY, roles: ['PROD', 'TECN', 'VETE', 'FRIG', 'CERT', 'AUDI', 'ADMO', 'ADMP'], area: 'SLAUGHTER', screen: SlaughterPage, words: 'frigorífico carcaça corte carne qr' },
  { path: '/pessoas', label: 'Pessoas', icon: Users, group: BASE, roles: ['ADMO', 'ADMP'], area: 'PEOPLE', screen: PeoplePage, words: 'usuário funcionário acesso senha convidar código do celular' },
  { path: '/papeis', label: 'Papéis e acessos', short: 'Papéis', icon: KeyRound, group: BASE, roles: ['ADMO'], area: 'PEOPLE', screen: RolesPage, words: 'permissão perfil cargo função o que cada um pode' },
  { path: '/aparelhos', label: 'Aparelhos', icon: Smartphone, group: BASE, roles: ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'], area: 'PEOPLE', screen: DevicesPage, words: 'celular bloquear perdido' },
  { path: '/propriedades', label: 'Propriedades', icon: Barn, group: BASE, roles: STAFF, area: 'REGISTRY', screen: PropertiesPage, words: 'fazenda sítio endereço localização' },
  { path: '/parceiros', label: 'Parceiros', icon: Handshake, group: BASE, roles: STAFF, area: 'REGISTRY', screen: PartnersPage, words: 'comprador fornecedor cliente frigorífico transportadora' },
  { path: '/documentos', label: 'Documentos', icon: FileText, group: BASE, roles: STAFF, area: 'DOCUMENTS', screen: DocumentsPage, words: 'arquivo pdf foto anexo papel nota laudo' },
  { path: '/importar', label: 'Trazer planilha', icon: FileSpreadsheet, group: BASE, roles: ['OPER', 'PROD', 'TECN'], area: 'HERD', level: 'WRITE', screen: ImportPage, words: 'importar excel csv' },
  { path: '/provas', label: 'Blockchain', icon: ShieldCheck, group: PROOF, roles: STAFF, area: 'REPORTS', screen: ProofsPage, words: 'provas comprovação hash autenticidade conferir' },
  { path: '/relatorios', label: 'Relatórios', icon: FileBarChart, group: PROOF, roles: ['PROD', 'TECN', 'VETE', 'CERT', 'FRIG', 'AUDI', 'ADMO', 'ADMP'], area: 'REPORTS', screen: ReportsPage, words: 'imprimir exportar planilha certificadora' },
  { path: '/auditoria', label: 'Quem mexeu', icon: UserRoundCog, group: PROOF, roles: ['PROD', 'AUDI', 'ADMO', 'ADMP'], area: 'ORGANIZATION', screen: AuditPage, words: 'auditoria mudança quem alterou' },
];

/** Quem é da plataforma, fora do suporte, não tem fazenda: cuida dos clientes. */
const PLATFORM_PAGES: Page[] = [
  { path: '/clientes', label: 'Clientes', icon: Building2, group: '', roles: ['ADMP'], area: 'ORGANIZATION', screen: ClientsPage },
  { path: '/planos', label: 'Planos', icon: Layers, group: '', roles: ['ADMP'], area: 'ORGANIZATION', screen: PlansPage },
  { path: '/pedidos', label: 'Pedidos de fazenda', short: 'Pedidos', icon: Barn, group: '', roles: ['ADMP'], area: 'ORGANIZATION', screen: FarmRequestsPage },
  { path: '/suporte', label: 'Suporte', icon: History, group: '', roles: ['ADMP'], area: 'ORGANIZATION', screen: SupportPage },
  { path: '/comunicados', label: 'Comunicados', icon: Megaphone, group: '', roles: ['ADMP'], area: 'ORGANIZATION', screen: AnnouncementsPage },
  { path: '/pessoas', label: 'Equipe', icon: Users, group: '', roles: ['ADMO', 'ADMP'], area: 'PEOPLE', screen: PeoplePage },
  { path: '/auditoria', label: 'Quem mexeu', short: 'Mudanças', icon: UserRoundCog, group: '', roles: ['PROD', 'AUDI', 'ADMO', 'ADMP'], area: 'ORGANIZATION', screen: AuditPage },
];

/** As quatro primeiras que a pessoa enxerga ficam na barra de baixo do celular. */
const BAR = ['/', '/clientes', '/planos', '/pedidos', '/rebanho', '/suporte', '/avisos', '/embarques', '/viagens', '/pessoas', '/gta', '/auditoria'];

export function App() {
  return (
    <Routes>
      {/* Página do QR da carne: qualquer pessoa abre, sem entrar no sistema. */}
      <Route path="/termos" element={<Suspense fallback={null}><PublicTermsPage /></Suspense>} />
      <Route path="/carne/:code" element={<Suspense fallback={null}><PublicLotPage /></Suspense>} />
      <Route path="*" element={<Private />} />
    </Routes>
  );
}

function Private() {
  return (
    <AuthGate
      login={(onDone) => <LoginPage onDone={() => { forgetArrival(); onDone(); }} />}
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
  const ready = useAccountAppearance(user.actorId);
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
    .filter((item) => seesPage(user.grants, item) && !(item.path === '/auditoria' && user.propertyIds)
      && stateOf(user.plan, pageResource(item.path)) !== 'HIDE');
  const has = (path: string) => pages.some((item) => item.path === path);
  const home = pages[0]?.path ?? '/ajustes';
  const start = useStartPage(pages.map((item) => item.path));

  if (!ready) return <Empty title="Abrindo a fazenda…" />;

  return (
    <LiveProvider>
    <HelpProvider pages={pages}>
    <PageSearchProvider>
    <div className="shell">
      <Sidebar pages={pages} open={open} onClose={() => setOpen(false)} />
      {open && <button type="button" className="scrim" tabIndex={-1} aria-label="Fechar menu" onClick={() => setOpen(false)} />}
      <div ref={content}>
        <div className="top">
          {user.support && <SupportBar />}
          <div className="topbar">
            {platform ? <strong className="topbar-name">{user.organizationName}</strong> : <PropertySelect />}
            <TopSearch pages={pages} />
            {/* Os avisos contam a fazenda inteira: não servem à plataforma nem ao motorista. */}
            {!platform && !driver && <NoticeBell />}
            <NavLink to="/perfil" className="me-link" aria-label={`Meu perfil, ${user.name}`} title="Meu perfil"><Avatar name={user.name} /></NavLink>
          </div>
        </div>
        <main className="page">
          {!platform && <PrintBrand />}
          {!platform && !user.support && <Announcements />}
          {!platform && <BillingNotice />}
          <Suspense fallback={<div className="skeleton"><i /><i /></div>}>
            <Routes>
              {start !== null && <Route path="/" element={start ? <Navigate to={start} replace /> : <div className="skeleton"><i /><i /></div>} />}
              {pages.map((item) => {
                // O painel e o diário juntam áreas: ali o papel vale como um todo.
                const area = item.path === '/' || Array.isArray(item.area) ? undefined : item.area;
                return <Route key={item.path} path={item.path} element={<PageArea value={area}><item.screen /></PageArea>} />;
              })}
              {!has('/') && <Route path="/" element={<Navigate to={home} replace />} />}
              <Route path="/perfil" element={<ProfilePage />} />
              <Route path="/organizacao" element={<Navigate to="/ajustes/organizacao" replace />} />
              <Route path="/ajustes/:tab?" element={<SettingsPage pages={pages} />} />
              <Route path="/ajuda" element={<HelpPage />} />
              {!platform && !driver && <Route path="/ajuda/pedidos" element={<HelpRequestsPage />} />}
              {!platform && !driver && <Route path="/ajuda/pedidos/:requestId" element={<HelpRequestPage />} />}
              {has('/suporte') && <Route path="/suporte/pedidos/:requestId" element={<PlatformHelpRequestPage />} />}
              {has('/parceiros') && <Route path="/parceiros/:partnerId" element={<PageArea value="REGISTRY"><PartnerPage /></PageArea>} />}
              <Route path="/privacidade" element={<PrivacyPage />} />
              {has('/rebanho') && <Route path="/rebanho/:animalId" element={<PageArea value="HERD"><AnimalPage /></PageArea>} />}
              {has('/nota-fiscal') && <Route path="/nota-fiscal/rascunho/:draftId" element={<PageArea value="SHIPMENTS"><InvoiceDraftPage /></PageArea>} />}
              {has('/viagens') && <Route path="/viagens/:shipmentId" element={<PageArea value="SHIPMENTS"><JourneyPage /></PageArea>} />}
              {has('/clientes') && <Route path="/clientes/:id" element={<ClientPage />} />}
              <Route path="*" element={(
                <Empty title="Página não encontrada" action={<Link className="btn primary" to="/">Voltar ao começo</Link>}>
                  O endereço mudou ou seu acesso não inclui esta parte.
                </Empty>
              )} />
            </Routes>
          </Suspense>
        </main>
        <Helper />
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
    </PageSearchProvider>
    </HelpProvider>
    </LiveProvider>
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

function PropertySelect() {
  const { user, chooseProperty } = useAuth();
  const properties = (useProperties().data ?? []).filter((item) => item.active || item.id === user.propertyId);
  if (properties.length < 2) return <strong className="topbar-name">{user.propertyName}</strong>;
  return (
    <Picker
      label="Fazenda" value={user.propertyId} onChange={chooseProperty}
      options={properties.map((property) => ({ value: property.id, label: property.name }))}
    />
  );
}
