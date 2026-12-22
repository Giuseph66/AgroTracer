/** "Precisa de você": a mesma lista no painel e no sino do alto. Quem conta é o servidor. */
import {
  Baby, Bell, CalendarClock, ChevronRight, ClipboardList, Clock, FileText, FileWarning, FlaskConical, PackageX,
  Megaphone, Radio, Scale, ShieldAlert, Smartphone, Syringe, Tag, TriangleAlert, Truck, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { number, plural } from '../lib/format';
import { useList } from '../lib/queries';
import { usePreferences } from '../lib/settings';
import { Button, Empty, Loaded } from './kit';
import './attention.css';

type Alert = { key: string; tone: 'urgent' | 'warn' | 'info'; title: string; detail: string; count: number; to: string };

// Começa com 'dashboard' para ser recarregado junto com o painel.
export const useAlerts = () => useList<Alert[]>(['dashboard', 'alerts'], '/alerts');

const ICONS: Record<string, LucideIcon> = {
  'positive-exam': FlaskConical, 'late-shipment': Clock, 'no-gta': FileWarning, 'gta-expiring': FileWarning,
  'missing-arrival': PackageX, conflicts: TriangleAlert, 'late-vaccine': Syringe, 'pending-exam': FlaskConical,
  quarantine: ShieldAlert, calving: Baby, 'withdrawal-ending': CalendarClock, 'silent-devices': Smartphone,
  documents: FileText, 'driver-license': Truck, 'vehicle-license': Truck, rntrc: FileText, 'sale-weight': Scale,
  'field-notices': Megaphone, 'no-chip': Radio, 'no-official': Tag, 'no-weight': Scale,
};

/** Aviso que a pessoa tirou do sino. O que ficou urgente, por já ter vencido, sempre aparece. */
const isMuted = (item: Alert, muted: string[] | undefined) =>
  item.tone !== 'urgent' && !!muted?.includes(item.key.split(':')[0]!);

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

export function NoticeBell() {
  // Só o que pede ação entra no número do sino; o resto é lembrete.
  const { mutedAlerts = [] } = usePreferences().data ?? {};
  const count = useAlerts().data?.filter((item) => item.tone !== 'info' && !isMuted(item, mutedAlerts)).length ?? 0;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      box.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className="bell" ref={box}>
      <Button icon={Bell} aria-label={count > 0 ? `Avisos: ${count}` : 'Avisos'} aria-expanded={open} onClick={() => setOpen(!open)}>
        {count > 0 && <span className="bell-count" aria-hidden>{count}</span>}
      </Button>
      {open && (
        <section className="bell-panel" aria-label="Avisos">
          <h2>Precisa de você</h2>
          <AttentionList muted={mutedAlerts} onPick={() => setOpen(false)} />
        </section>
      )}
    </div>
  );
}
