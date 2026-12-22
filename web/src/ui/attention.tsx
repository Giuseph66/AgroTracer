/** "Precisa de você": a mesma lista no painel e no sino do alto. */
import { Bell, ChevronRight, FileWarning, PackageX, Radio, Scale, ShieldAlert, Smartphone, Tag, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { number } from '../lib/format';
import { useDashboard } from '../lib/queries';
import type { Dashboard } from '../lib/types';
import { Button, Empty, Loaded } from './kit';

type Item = { count: number; text: string; to: string; icon: LucideIcon; warn?: boolean };

function useAttention(data: Dashboard | undefined): Item[] {
  const { hasRole } = useAuth();
  if (!data) return [];
  const { herd, shipments } = data;
  const items: Item[] = [
    { count: data.conflicts, text: 'registros do campo recusados', to: '/pendencias', icon: TriangleAlert, warn: true },
    { count: shipments.withoutGta, text: 'embarques sem GTA', to: '/embarques', icon: FileWarning, warn: true },
    { count: shipments.withDiscrepancy, text: 'embarques com animal faltando', to: '/embarques', icon: PackageX, warn: true },
    { count: herd.quarantined, text: 'animais em quarentena', to: '/rebanho?situacao=quarentena', icon: ShieldAlert, warn: true },
    { count: herd.withoutRfid, text: 'animais sem chip', to: '/rebanho?situacao=sem-chip', icon: Radio },
    { count: herd.withoutOfficial, text: 'animais sem número oficial', to: '/rebanho?situacao=sem-oficial', icon: Tag },
    { count: herd.neverWeighed + herd.weighedLongAgo, text: 'animais sem pesagem há mais de 60 dias', to: '/rebanho?situacao=sem-peso', icon: Scale },
    // Mesmos papéis da rota /aparelhos: aviso que não abre não é aviso.
    { count: hasRole('PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI') ? data.silentDevices : 0, text: 'aparelhos sem aparecer há uma semana', to: '/aparelhos', icon: Smartphone },
  ];
  return items.filter((item) => item.count > 0);
}

export function AttentionList({ data, onPick }: { data: Dashboard; onPick?: () => void }) {
  const items = useAttention(data);
  if (items.length === 0) return <Empty title="Tudo em dia">Nenhuma pendência nesta propriedade.</Empty>;
  return (
    <div className="todo">
      {items.map((item) => (
        <Link key={item.text} to={item.to} className={item.warn ? 'warn' : ''} onClick={onPick}>
          <b>{number(item.count)}</b>
          <item.icon size={20} aria-hidden />
          <span>{item.text}</span>
          <ChevronRight size={18} aria-hidden />
        </Link>
      ))}
    </div>
  );
}

export function NoticeBell() {
  const query = useDashboard();
  const count = useAttention(query.data).length;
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
          <Loaded query={query}>{(data) => <AttentionList data={data} onPick={() => setOpen(false)} />}</Loaded>
        </section>
      )}
    </div>
  );
}
