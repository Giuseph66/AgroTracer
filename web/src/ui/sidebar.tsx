import { ChevronDown, CircleHelp, LogOut, Search, Settings, ShieldQuestion, UserRound, X, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';

import type { Area, Level } from '../lib/areas';
import { useAuth } from '../lib/auth';
import { newCount } from '../lib/inbox';
import { useInbox } from '../lib/inbox-data';
import { useConflicts, useHelpWaiting, useNotices } from '../lib/queries';
import { usePreferences } from '../lib/settings';
import { plain } from '../lib/text';
import { Avatar } from './kit';

export type Page = {
  path: string;
  label: string;
  /** Nome curto, para a barra de baixo do celular. */
  short?: string;
  icon: LucideIcon;
  group: string;
  /** Papéis que enxergam (Doc 7 §3 e o que a API deixa ler). */
  roles: string[];
  /** Área que um papel próprio pode tirar; com várias, basta ver uma. */
  area: Area | Area[];
  /** Página que só serve para registrar pede WRITE. */
  level?: Level;
  screen: ComponentType;
  /** Outras palavras com que a pessoa procuraria esta página. */
  words?: string;
};

/** Para todo mundo; a busca do menu acha. No pé do menu fica só Ajustes. */
const FIXED = [
  { path: '/ajuda', label: 'Ajuda e primeiros passos', icon: CircleHelp, words: 'dúvida como fazer ensinar tutorial começar suporte' },
  { path: '/privacidade', label: 'Termo e privacidade', icon: ShieldQuestion, words: 'lgpd dados pessoais rastreio posição endereço ip termo de uso quem vê apagar corrigir' },
  { path: '/ajustes', label: 'Ajustes', icon: Settings, words: 'configuração configurar tema letra cor aviso regra organização empresa cnpj suporte integração cópia dos dados backup' },
];
const PROFILE = { path: '/perfil', label: 'Meu perfil', icon: UserRound, words: 'senha telefone nome sair conta verificação' };

const MENU_KEY = 'soberano.menu';

function savedGroups(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(MENU_KEY) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

/** O que espera decisão nas páginas dadas: o item do menu conta o seu, o grupo fechado soma. */
export function WaitingCount({ paths }: { paths: string[] }) {
  const wantsConflicts = paths.includes('/pendencias');
  const wantsNotices = paths.includes('/avisos');
  const wantsInbox = paths.includes('/notificacoes');
  const inbox = useInbox(wantsInbox).data;
  // Só o menu da plataforma tem /suporte, e sozinho.
  const wantsHelp = paths.includes('/suporte');
  const waiting = useHelpWaiting(wantsHelp).data?.waiting ?? 0;
  // Consulta desligada ainda entrega o que está guardado: só o item certo conta.
  const help = wantsHelp ? waiting : 0;
  const muted = usePreferences().data?.mutedAlerts;
  const conflicts = useConflicts(wantsConflicts).data;
  const notices = useNotices('open', wantsNotices).data;
  const pending = wantsConflicts ? conflicts?.length ?? 0 : 0;
  const open = wantsNotices ? notices?.length ?? 0 : 0;
  // O mesmo número do sino.
  const news = wantsInbox && inbox ? newCount(inbox.items, muted) : 0;
  if (help > 0) return <span className="nav-count">{help}<span className="sr-only"> pedidos de ajuda esperando resposta</span></span>;
  if (news > 0) return <span className="nav-count">{news}<span className="sr-only"> avisos novos</span></span>;
  if (pending + open === 0) return null;
  const words = [open > 0 && 'avisos do campo', pending > 0 && 'pendências'].filter(Boolean).join(' e ');
  return <span className="nav-count">{pending + open}<span className="sr-only"> {words}</span></span>;
}

export function Sidebar({ pages, open, onClose }: { pages: Page[]; open: boolean; onClose: () => void }) {
  const { user, signOut } = useAuth();
  const { pathname } = useLocation();
  const nav = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState(savedGroups);
  const current = pages.find((item) => item.path !== '/' && (pathname === item.path || pathname.startsWith(`${item.path}/`)))?.group;
  const groups = [...new Set(pages.map((item) => item.group))];

  // Ao entrar numa página o grupo dela abre. Fora isso, só a pessoa abre e fecha.
  useEffect(() => {
    if (current) setOpened((now) => now.includes(current) ? now : [...now, current]);
  }, [pathname, current]);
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
    try {
      localStorage.setItem(MENU_KEY, JSON.stringify(next));
    } catch { /* sem armazenamento, vale só enquanto a aba estiver aberta */ }
  };

  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const navigate = useNavigate();
  useEffect(() => { if (!open) setQuery(''); }, [open]);
  // Nome da página vale mais que palavra parecida: ele vem primeiro.
  const found = useMemo(() => {
    const term = plain(query);
    if (!term) return null;
    const parts = term.split(' ');
    return [...pages, ...FIXED, PROFILE]
      .filter((item) => {
        const text = plain(`${item.label} ${item.words ?? ''}`);
        return parts.every((part) => text.includes(part));
      })
      .sort((a, b) => Number(plain(b.label).includes(term)) - Number(plain(a.label).includes(term)));
  }, [pages, query]);
  const go = (path: string) => {
    setQuery('');
    onClose();
    navigate(path);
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
      <div className="side-search" role="search">
        <Search size={18} aria-hidden />
        <input
          type="search" aria-label="Procurar no menu" placeholder="Procurar no menu" autoComplete="off"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setCursor(0); }}
          onKeyDown={(event) => {
            if (!found) return;
            if (event.key === 'ArrowDown') { event.preventDefault(); setCursor((value) => Math.min(value + 1, found.length - 1)); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); setCursor((value) => Math.max(value - 1, 0)); }
            else if (event.key === 'Enter' && found[cursor]) go(found[cursor].path);
            else if (event.key === 'Escape') { event.stopPropagation(); setQuery(''); }
          }}
        />
      </div>
      <nav ref={nav} aria-label="Principal">
        {found && (
          <div className="side-found" aria-live="polite">
            {found.map((item, index) => (
              <button key={item.path} type="button" className={`nav-link ${index === cursor ? 'on' : ''}`} onClick={() => go(item.path)}>
                <item.icon size={20} aria-hidden />{item.label}
              </button>
            ))}
            {found.length === 0 && <p>Nada no menu com “{query.trim()}”. <button type="button" onClick={() => go(`/ajuda?busca=${encodeURIComponent(query.trim())}`)}>Procurar na ajuda</button></p>}
          </div>
        )}
        {!found && groups.map((group, index) => {
          const items = pages.filter((item) => item.group === group);
          if (!group) return <div key={group}>{items.map(link)}</div>;
          const shown = opened.includes(group);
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
        {FIXED.filter((item) => item.path === '/ajustes').map((item) => <NavLink key={item.path} to={item.path} className="nav-link" onClick={onClose}><item.icon size={20} aria-hidden />{item.label}</NavLink>)}
        <div className="side-foot">
          <NavLink to="/perfil" onClick={onClose} title="Meu perfil">
            <Avatar name={user.name} size={30} />
            <strong>{user.name}</strong>
          </NavLink>
          <button type="button" onClick={signOut} aria-label="Sair" title="Sair"><LogOut size={20} aria-hidden /></button>
        </div>
      </div>
    </aside>
  );
}

