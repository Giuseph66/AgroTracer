import { CloudRain, Plus } from 'lucide-react';
import { useState } from 'react';

import { useAuth } from '../lib/auth';
import { date, dateTime, NONE, number, today } from '../lib/format';
import { useList } from '../lib/queries';
import { useRecord } from '../lib/record';
import type { FieldRounds, PaddockCount, PaddockRound, RainDay } from '../lib/types';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';

const RESULTS = { OK: 'Bateu', MISSING: 'Faltou', EXTRA: 'Sobrou' };

const COUNTS: Column<PaddockCount>[] = [
  { id: 'paddock', label: 'Pasto', render: (row) => row.paddockName, sort: (row) => row.paddockName },
  {
    id: 'result', label: 'Contagem', sort: (row) => RESULTS[row.result],
    render: (row) => <Badge tone={row.result === 'OK' ? 'ok' : 'warn'}>{RESULTS[row.result]}</Badge>,
  },
  { id: 'counted', label: 'Contados', render: (row) => number(row.counted), sort: (row) => row.counted },
  {
    id: 'expected', label: 'No cadastro', sort: (row) => row.expected,
    render: (row) => (row.expected === null ? NONE : number(row.expected)),
  },
  { id: 'when', label: 'Quando', render: (row) => dateTime(row.occurredAt), sort: (row) => row.occurredAt },
  { id: 'who', label: 'Quem', render: (row) => row.recordedBy, sort: (row) => row.recordedBy },
];

const state = (ok: boolean) => <Badge tone={ok ? 'ok' : 'warn'}>{ok ? 'Boa' : 'Ruim'}</Badge>;

const ROUNDS: Column<PaddockRound>[] = [
  { id: 'paddock', label: 'Pasto', render: (row) => row.paddockName, sort: (row) => row.paddockName },
  { id: 'water', label: 'Água', render: (row) => state(row.waterOk), search: (row) => (row.waterOk ? '' : 'água ruim') },
  {
    id: 'trough', label: 'Cocho', search: (row) => (row.troughOk ? '' : 'cocho ruim'),
    render: (row) => <Badge tone={row.troughOk ? 'ok' : 'warn'}>{row.troughOk ? 'Bom' : 'Ruim'}</Badge>,
  },
  { id: 'fence', label: 'Cerca', render: (row) => state(row.fenceOk), search: (row) => (row.fenceOk ? '' : 'cerca ruim') },
  { id: 'when', label: 'Quando', render: (row) => dateTime(row.occurredAt), sort: (row) => row.occurredAt },
  { id: 'who', label: 'Quem', render: (row) => row.recordedBy, sort: (row) => row.recordedBy },
];

const RAIN: Column<RainDay>[] = [
  { id: 'day', label: 'Dia', render: (row) => date(row.day), sort: (row) => row.day },
  {
    id: 'mm', label: 'Chuva', sort: (row) => row.mm,
    render: (row) => (
      <>
        {number(row.mm)} mm
        {row.earlier.length > 0 && (
          <div className="soft small">
            {row.earlier.length === 1 ? 'Outra leitura no dia: ' : 'Outras leituras no dia: '}
            {row.earlier.map((item) => `${number(item.mm)} mm (${item.recordedBy}, ${dateTime(item.recordedAt)})`).join('; ')}
          </div>
        )}
      </>
    ),
  },
  { id: 'who', label: 'Quem anotou', render: (row) => row.recordedBy, sort: (row) => row.recordedBy },
];

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** O que a turma contou e olhou nos pastos, e a chuva da fazenda. */
export function RoundsPage() {
  const { canRecord } = useAuth();
  const query = useList<FieldRounds>(['field', 'rounds'], '/field/rounds');
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHead
        title="Ronda e chuva"
        actions={canRecord('RAIN_READING') ? <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Anotar chuva</Button> : undefined}
      >
        Contagem dos pastos, água, cocho, cerca e a chuva da fazenda.
      </PageHead>
      <Loaded query={query}>
        {(data) => (
          <div className="stack">
            <Rain days={data.rain} />
            <Card title="Contagem dos pastos" flush>
              {data.counts.length
                ? <DataTable rows={data.counts} columns={COUNTS} rowKey={(row) => row.id} noun={['contagem', 'contagens']} />
                : <Empty title="Nenhuma contagem ainda">Quem conta o pasto no celular aparece aqui.</Empty>}
            </Card>
            <Card title="Rondas dos pastos" flush>
              {data.rounds.length
                ? <DataTable rows={data.rounds} columns={ROUNDS} rowKey={(row) => row.id} noun={['ronda', 'rondas']} />
                : <Empty title="Nenhuma ronda ainda">As rondas feitas no celular aparecem aqui. O que estiver ruim vira aviso do campo.</Empty>}
            </Card>
          </div>
        )}
      </Loaded>
      {adding && <NewRain onClose={() => setAdding(false)} />}
    </>
  );
}

function Rain({ days }: { days: RainDay[] }) {
  const month = today().slice(0, 7);
  const ofMonth = days.filter((day) => day.day.startsWith(month));
  const name = MONTHS[Number(month.slice(5)) - 1];
  return (
    <Card title="Chuva" flush>
      {days.length ? (
        <>
          <p className="card-body">
            <CloudRain size={18} aria-hidden />{' '}
            {ofMonth.length
              ? <><strong>{number(ofMonth.reduce((sum, day) => sum + day.mm, 0))} mm</strong> em {name}, nos dias anotados.</>
              : <>Nenhum dia anotado em {name}.</>}
          </p>
          {days.some((day) => day.earlier.length > 0) && (
            <p className="card-body soft small">Em dia com mais de uma leitura, vale a última anotada. Elas não se somam.</p>
          )}
          <DataTable rows={days} columns={RAIN} rowKey={(row) => row.id} searchable={false} noun={['dia', 'dias']} />
        </>
      ) : <Empty title="Nenhuma chuva anotada">Anote aqui ou no celular o que o pluviômetro marcou.</Empty>}
    </Card>
  );
}

function NewRain({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const [mm, setMm] = useState('');
  const [day, setDay] = useState(today());
  const [problem, setProblem] = useState('');
  const record = useRecord(() => {
    toast('Chuva anotada');
    onClose();
  });

  const submit = () => {
    if (record.isPending) return;
    const value = /^\d{1,3}$/.test(mm) ? Number(mm) : NaN;
    const wrong = !(value <= 500) ? 'Escreva os milímetros, de 0 a 500, sem vírgula.'
      : !day || day > today() ? 'Escolha o dia, até hoje.' : '';
    setProblem(wrong);
    if (wrong) return;
    record.mutate({
      eventType: 'RAIN_READING',
      subjectId: user.propertyId!,
      // Dia passado entra ao meio-dia: a data não muda com o fuso.
      ...(day !== today() && { occurredAt: new Date(`${day}T12:00:00`).toISOString() }),
      payload: { mm: value },
    });
  };

  return (
    <Dialog
      title="Anotar chuva"
      onClose={() => { if (!record.isPending) onClose(); }}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={record.isPending}>Anotar chuva</Button>
        </>
      )}
    >
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <Field label="Milímetros">
          <input inputMode="numeric" value={mm} onChange={(event) => setMm(event.target.value.trim())} />
        </Field>
        <Field label="Dia" hint="Se esse dia já foi anotado, vale o número novo">
          <input type="date" value={day} max={today()} onChange={(event) => setDay(event.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
