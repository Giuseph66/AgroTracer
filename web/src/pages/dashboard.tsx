import { Link } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { NONE, number } from '../lib/format';
import { EVENTS, label } from '../lib/labels';
import { useDashboard } from '../lib/queries';
import type { Dashboard } from '../lib/types';
import { AttentionList } from '../ui/attention';
import { Bars, DayBars } from '../ui/charts';
import { Card, Empty, Loaded, PageHead } from '../ui/kit';

// Os mesmos que a API deixa ler os números do rebanho.
const FARM_READERS = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];

export function DashboardPage() {
  const { user, hasRole } = useAuth();
  return (
    <>
      <PageHead title={user.propertyName}>O que o campo registrou e o que precisa de você.</PageHead>
      {hasRole(...FARM_READERS)
        ? <Herd />
        : <Card title="Precisa de você" flush><AttentionList /></Card>}
    </>
  );
}

function Herd() {
  const query = useDashboard();
  return <Loaded query={query}>{(data) => <Content data={data} />}</Loaded>;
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
        <Stat label="Em viagem" value={number(herd.inTransit)} note={shipments.inTransit === 1 ? '1 embarque aberto' : `${number(shipments.inTransit)} embarques abertos`} />
      </section>

      <div className="grid-2">
        <Card title="Precisa de você" flush><AttentionList /></Card>
        <div className="stack">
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
