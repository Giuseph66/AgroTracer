import { ChevronRight, FileWarning, PackageX, Radio, Scale, ShieldAlert, Smartphone, Tag, TriangleAlert, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { NONE, number } from '../lib/format';
import { EVENTS, label } from '../lib/labels';
import { useDashboard } from '../lib/queries';
import type { Dashboard } from '../lib/types';
import { Bars, DayBars } from '../ui/charts';
import { Card, Empty, Loaded, PageHead } from '../ui/kit';

export function DashboardPage() {
  const { user } = useAuth();
  const query = useDashboard();
  return (
    <>
      <PageHead title={user.propertyName}>O que o campo registrou e o que precisa de você.</PageHead>
      <Loaded query={query}>{(data) => <Content data={data} />}</Loaded>
    </>
  );
}

function Content({ data }: { data: Dashboard }) {
  const { herd, shipments } = data;
  const recorded = data.activity.some((day) => day.count > 0);
  return (
    <div className="stack">
      <section className="card stats" aria-label="Resumo do rebanho">
        <Stat label="Animais" value={number(herd.animals)} note={`${number(herd.females)} fêmeas, ${number(herd.males)} machos`} />
        <Stat label="Peso médio" value={number(herd.averageWeightKg)} unit={herd.averageWeightKg === null ? '' : 'kg'} note={herd.totalWeightKg === null ? 'Nenhuma pesagem' : 'Dos animais já pesados'} />
        <Stat label="Ganho por dia" value={number(herd.averageGmd, 2)} unit={herd.averageGmd === null ? '' : 'kg'} note={herd.averageGmd === null ? 'Precisa de duas pesagens' : 'Média do rebanho'} />
        <Stat label="Em carência" value={number(herd.inWithdrawal)} note="Não podem ir para abate" />
        <Stat label="Em viagem" value={number(herd.inTransit)} note={`${number(shipments.inTransit)} embarques abertos`} />
      </section>

      <div className="grid-2">
        <Card title="Precisa de você" flush><Todo data={data} /></Card>
        <Card title="Registros nos últimos 30 dias">
          {recorded ? <DayBars days={data.activity} /> : <Empty title="Nenhum registro no período">Quando o campo registrar, o movimento aparece aqui.</Empty>}
        </Card>
        <Card title="Animais por pasto">
          {data.paddocks.length === 0
            ? <Empty title="Nenhum pasto desenhado" action={<Link className="btn" to="/pastos">Desenhar pastos</Link>} />
            : <Bars rows={data.paddocks.slice(0, 8).map((paddock) => ({ label: paddock.name, value: paddock.count }))} />}
        </Card>
        <Card title="O que foi registrado em 30 dias">
          {data.eventTypes.length === 0
            ? <Empty title="Nada registrado ainda" />
            : <Bars rows={data.eventTypes.slice(0, 8).map((item) => ({ label: label(EVENTS, item.type), value: item.count }))} />}
        </Card>
      </div>
    </div>
  );
}

function Stat({ label: title, value, unit, note }: { label: string; value: string; unit?: string; note: string }) {
  return (
    <div className="stat">
      <span>{title}</span>
      <strong>{value}{unit && value !== NONE && <small> {unit}</small>}</strong>
      <small className="soft">{note}</small>
    </div>
  );
}

function Todo({ data }: { data: Dashboard }) {
  const { herd, shipments } = data;
  const items: { count: number; text: string; to: string; icon: LucideIcon; warn?: boolean }[] = [
    { count: data.conflicts, text: 'registros do campo recusados', to: '/pendencias', icon: TriangleAlert, warn: true },
    { count: shipments.withoutGta, text: 'embarques sem GTA', to: '/embarques', icon: FileWarning, warn: true },
    { count: shipments.withDiscrepancy, text: 'embarques com diferença na chegada', to: '/embarques', icon: PackageX, warn: true },
    { count: herd.quarantined, text: 'animais em quarentena', to: '/rebanho?situacao=quarentena', icon: ShieldAlert, warn: true },
    { count: herd.withoutRfid, text: 'animais sem chip', to: '/rebanho?situacao=sem-chip', icon: Radio },
    { count: herd.withoutOfficial, text: 'animais sem número oficial', to: '/rebanho?situacao=sem-oficial', icon: Tag },
    { count: herd.neverWeighed + herd.weighedLongAgo, text: 'animais sem pesagem há mais de 60 dias', to: '/rebanho?situacao=sem-peso', icon: Scale },
    { count: data.silentDevices, text: 'aparelhos sem aparecer há uma semana', to: '/aparelhos', icon: Smartphone },
  ].filter((item) => item.count > 0);
  if (items.length === 0) return <Empty title="Tudo em dia">Nenhuma pendência nesta propriedade.</Empty>;
  return (
    <div className="todo">
      {items.map((item) => (
        <Link key={item.text} to={item.to} className={item.warn ? 'warn' : ''}>
          <b>{number(item.count)}</b>
          <item.icon size={20} aria-hidden />
          <span>{item.text}</span>
          <ChevronRight size={18} aria-hidden />
        </Link>
      ))}
    </div>
  );
}
