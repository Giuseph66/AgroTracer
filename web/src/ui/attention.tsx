/** "Precisa de você": a mesma lista no painel e no sino do alto. Quem conta é o servidor. */
import {
  Baby, Bell, CalendarClock, ChevronRight, ClipboardList, Clock, FileText, FileWarning, FlaskConical, ListTodo, PackageX,
  Megaphone, Radio, Scale, ShieldAlert, Smartphone, Syringe, Tag, TriangleAlert, Truck, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { useNotify } from '../lib/desktop';
import { number, plural } from '../lib/format';
import { arrivals, forBell, idOf, isMuted, newCount, ruleOf, type Notification } from '../lib/inbox';
import { useInbox, useMark } from '../lib/inbox-data';
import { useList } from '../lib/queries';
import { usePreferences } from '../lib/settings';
import { Button, Empty, Loaded } from './kit';
import './attention.css';

type Alert = { key: string; tone: 'urgent' | 'warn' | 'info'; title: string; detail: string; count: number; to: string };

// Começa com 'dashboard' para ser recarregado junto com o painel.
export const useAlerts = () => useList<Alert[]>(['dashboard', 'alerts'], '/alerts');

export const ICONS: Record<string, LucideIcon> = {
  'positive-exam': FlaskConical, 'late-shipment': Clock, 'no-gta': FileWarning, 'gta-expiring': FileWarning,
  'truck-phone': TriangleAlert,
  'missing-arrival': PackageX, conflicts: TriangleAlert, 'late-vaccine': Syringe, 'brucellosis-proof': Syringe, 'pending-exam': FlaskConical,
  quarantine: ShieldAlert, calving: Baby, 'withdrawal-ending': CalendarClock, 'silent-devices': Smartphone, 'blocked-phone': Smartphone,
  documents: FileText, 'driver-license': Truck, 'vehicle-license': Truck, rntrc: FileText, 'sale-weight': Scale,
  'late-tasks': ListTodo, 'field-notices': Megaphone, 'urgent-notices': Megaphone, 'no-chip': Radio, 'no-official': Tag, 'no-weight': Scale,
};

/** `muted`: tipos que a pessoa desligou do sino. No Painel a lista vai inteira. */
export function AttentionList({ onPick, muted }: { onPick?: () => void; muted?: string[] }) {
  const query = useAlerts();
  return (
    <Loaded query={query}>
      {(all) => {
        const items = all.filter((item) => !isMuted(item, muted));
        const hidden = all.length - items.length;
        if (items.length === 0) {
          return hidden > 0
            ? <Empty title="Nada no seu sino">{plural(hidden, 'aviso que você desligou', 'avisos que você desligou')} no sino {hidden === 1 ? 'continua' : 'continuam'} no Painel.</Empty>
            : <Empty title="Tudo em dia">Nada precisa de você nesta fazenda.</Empty>;
        }
        return (
          <div className="todo">
            {items.map((item) => {
              const Icon = ICONS[item.key.split(':')[0]!] ?? ClipboardList;
              return (
                <Link key={item.key} to={item.to} className={item.tone === 'info' ? '' : 'warn'} onClick={onPick}>
                  <b>{number(item.count)}</b>
                  <Icon size={20} aria-hidden />
                  <span>
                    {item.tone === 'urgent' && <strong className="urgent">Urgente: </strong>}
                    {item.title}
                    <small className="soft">{item.detail}</small>
                  </span>
                  <ChevronRight size={18} aria-hidden />
                </Link>
              );
            })}
          </div>
        );
      }}
    </Loaded>
  );
}

/** Abrir um aviso de outra fazenda troca a fazenda em foco antes. */
export function useOpenNotification() {
  const { user, chooseProperty } = useAuth();
  const navigate = useNavigate();
  const mark = useMark();
  return (item: Notification, to = item.to) => {
    if (item.status === 'NEW' && !user.support) mark.mutate({ action: 'seen', items: [item] });
    if (item.farmId && item.farmId !== user.propertyId) chooseProperty(item.farmId);
    navigate(to);
  };
}

/** Aviso do navegador quando chega coisa nova e a aba não está na frente. */
function useDesktopNotices(items: Notification[] | undefined, muted: string[]) {
  const { user } = useAuth();
  const on = useNotify(user.actorId);
  const before = useRef<Map<string, number> | null>(null);
  useEffect(() => {
    if (!items) return;
    const { now, fresh } = arrivals(before.current, items, muted);
    before.current = now;
    if (!on || document.visibilityState === 'visible') return;
    for (const item of fresh) {
      const notice = new Notification(`${item.count} ${item.title}`, {
        body: item.farmName ?? item.detail, tag: idOf(item), icon: '/favicon.svg',
      });
      notice.onclick = () => { window.focus(); notice.close(); };
    }
  }, [items, muted, on]);
}

const NONE: string[] = [];
const IN_BELL = 5;

export function NoticeBell() {
  const { mutedAlerts = NONE } = usePreferences().data ?? {};
  const query = useInbox();
  const items = query.data?.items;
  const count = items ? newCount(items, mutedAlerts) : 0;
  const open = useOpenNotification();
  useDesktopNotices(items, mutedAlerts);
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();

  useEffect(() => setShown(false), [pathname]);
  useEffect(() => {
    if (!shown) return;
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setShown(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setShown(false);
      box.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [shown]);

  const label = count > 0 ? `Avisos: ${plural(count, 'novo', 'novos')}` : 'Avisos';
  return (
    <div className="bell" ref={box}>
      <Button icon={Bell} aria-label={label} title={label} aria-expanded={shown} onClick={() => setShown(!shown)}>
        {count > 0 && <span className="bell-count" aria-hidden>{count > 99 ? '99+' : count}</span>}
      </Button>
      {shown && (
        <section className="bell-panel" aria-label="Avisos">
          <h2>Avisos</h2>
          <Loaded query={query}>
            {(inbox) => {
              const list = forBell(inbox.items, mutedAlerts);
              if (list.length === 0) return <Empty title="Tudo em dia">Nada precisa de você agora.</Empty>;
              return (
                <div className="todo">
                  {list.slice(0, IN_BELL).map((item) => {
                    const Icon = ICONS[ruleOf(item)] ?? ClipboardList;
                    return (
                      <Link
                        key={idOf(item)} to={item.to} className={item.tone === 'info' ? '' : 'warn'}
                        onClick={(event) => { event.preventDefault(); setShown(false); open(item); }}
                      >
                        <b>{number(item.count)}</b>
                        <Icon size={20} aria-hidden />
                        <span>
                          {item.status === 'NEW' && <em className="bell-new">Novo </em>}
                          {item.tone === 'urgent' && <strong className="urgent">Urgente: </strong>}
                          {item.title}
                          <small className="soft">{inbox.farms.length > 1 && item.farmName ? item.farmName : item.detail}</small>
                        </span>
                        <ChevronRight size={18} aria-hidden />
                      </Link>
                    );
                  })}
                </div>
              );
            }}
          </Loaded>
          <Link className="bell-all" to="/notificacoes" onClick={() => setShown(false)}>Ver todos os avisos</Link>
        </section>
      )}
    </div>
  );
}

