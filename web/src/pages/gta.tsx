import './gta.css';

import { Download, FilePlus2, Printer } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';

import { download, saveBlob } from '../lib/api';
import { useAuth } from '../lib/auth';
import { onlyDrives } from '../lib/driver';
import { words } from '../lib/find';
import { date, NONE, number, plural, today } from '../lib/format';
import { usePageSearch } from '../lib/page-search';
import { useDocuments, useList } from '../lib/queries';
import { useRecord } from '../lib/record';
import { DocumentField } from '../ui/documents';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast, type Tone } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';

export const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

type Guide = {
  number: string;
  series?: string;
  uf: string;
  issuedOn?: string | null;
  validUntil?: string | null;
  animalCount?: number | null;
  documentId?: string | null;
};

export type GtaTarget = {
  shipmentId: string;
  originName: string;
  destinationName: string | null;
  /** Quantos animais a viagem leva. */
  shipmentAnimals: number;
  current: Guide | null;
};

/** Cada envio troca a guia inteira, por isso o formulário leva tudo que já havia. */
export function GtaForm({ target, onClose, inline = false }: { target: GtaTarget; onClose: () => void; inline?: boolean }) {
  const toast = useToast();
  const documents = useDocuments();
  const { current } = target;
  const [gtaNumber, setNumber] = useState(current?.number ?? '');
  const [series, setSeries] = useState(current?.series ?? '');
  const [uf, setUf] = useState(current?.uf ?? '');
  const [issuedOn, setIssued] = useState(current?.issuedOn ?? '');
  const [validUntil, setValid] = useState(current?.validUntil ?? '');
  const [count, setCount] = useState(current?.animalCount ? String(current.animalCount) : '');
  const [documentId, setDocument] = useState(current?.documentId ?? null);
  const [problem, setProblem] = useState('');
  const record = useRecord();
  const attach = useRecord();
  const different = count !== '' && Number(count) !== target.shipmentAnimals;

  const submit = () => {
    if (record.isPending || attach.isPending) return;
    const missing = !gtaNumber.trim() || !uf ? 'Informe o número e o estado da GTA.'
      : issuedOn && validUntil && validUntil < issuedOn ? 'A validade não pode ser antes da emissão.'
        : count !== '' && !(Number.isInteger(Number(count)) && Number(count) > 0) ? 'A quantidade precisa ser um número inteiro.'
          : '';
    setProblem(missing);
    if (missing) return;
    const id = target.shipmentId;
    const done = (message: string) => {
      toast(message);
      onClose();
    };
    const noFile = 'GTA salva, mas o arquivo não foi anexado à viagem. Anexe pelo detalhe do embarque.';
    // O arquivo também vai para os documentos da viagem, só depois de a guia ser aceita.
    const attachFile = async () => {
      if (!documentId || documentId === current?.documentId) return done('GTA informada.');
      const file = (await documents.refetch()).data?.find((item) => item.id === documentId);
      if (!file) return done(noFile);
      attach.mutate({
        eventType: 'DOCUMENT_ATTACHED',
        subjectId: id,
        payload: { documentId: file.id, sha256: file.sha256, subjectType: 'SHIPMENT', subjectId: id },
      }, { onSuccess: () => done('GTA informada.'), onError: () => done(noFile) });
    };
    record.mutate({
      eventType: 'GTA_REGISTERED',
      subjectId: id,
      payload: {
        shipmentId: id,
        gtaNumber: gtaNumber.trim(),
        gtaUf: uf,
        ...(series.trim() && { gtaSeries: series.trim() }),
        ...(issuedOn && { issuedOn }),
        ...(validUntil && { validUntil }),
        ...(count && { animalCount: Number(count) }),
        ...(documentId && { documentId }),
      },
    }, { onSuccess: () => void attachFile() });
  };

  const save = <Button type="submit" variant="primary" busy={record.isPending || attach.isPending}>Salvar GTA</Button>;
  const fields = (
    <div className="form">
      {(problem || record.error) && <Notice tone="warn">{problem || messageOf(record.error)}</Notice>}
      {!inline && <p className="soft break">{target.originName} → {target.destinationName ?? NONE}, {plural(target.shipmentAnimals, 'animal', 'animais')}</p>}
      <p className="small soft">Copie os dados da guia emitida pelo órgão do estado. Este sistema não emite GTA.</p>
      <div className="form-row">
        <Field label="Número da GTA"><input value={gtaNumber} maxLength={20} onChange={(event) => setNumber(event.target.value)} /></Field>
        <Field label="Série (se houver)"><input value={series} maxLength={6} onChange={(event) => setSeries(event.target.value.toUpperCase())} /></Field>
        <UfField value={uf} onChange={setUf} />
      </div>
      <div className="form-row">
        <Field label="Emitida em"><input type="date" value={issuedOn} max={today()} onChange={(event) => setIssued(event.target.value)} /></Field>
        <Field label="Vale até"><input type="date" value={validUntil} min={issuedOn || undefined} onChange={(event) => setValid(event.target.value)} /></Field>
        <Field label="Animais na guia"><input type="number" inputMode="numeric" min={1} step={1} value={count} onChange={(event) => setCount(event.target.value)} /></Field>
      </div>
      {different && (
        <Notice tone="warn">A guia diz {number(Number(count))} e a viagem leva {number(target.shipmentAnimals)}. Confira antes de o caminhão seguir.</Notice>
      )}
      <DocumentField label="Arquivo da guia (opcional)" documentClass="GTA" value={documentId} onChange={setDocument} shipmentId={target.shipmentId} />
      {inline && <div className="row">{save}{current && <Button onClick={onClose}>Deixar como está</Button>}</div>}
    </div>
  );
  if (inline) return <form onSubmit={(event) => { event.preventDefault(); submit(); }}>{fields}</form>;
  return (
    <Dialog title={current ? 'Alterar GTA' : 'Informar GTA'} onClose={onClose} onSubmit={submit} footer={save}>
      {fields}
    </Dialog>
  );
}

export function UfField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="Estado da GTA">
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Escolha</option>
        {UFS.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
      </select>
    </Field>
  );
}

/** Planilha que o Excel em português abre direto; texto que viraria fórmula vai com apóstrofo. */
export function downloadCsv(name: string, lines: string[][]) {
  const cell = (value: string) => {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const content = lines.map((line) => line.map(cell).join(';')).join('\r\n');
  saveBlob(new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' }), `${name}-${today()}.csv`);
}

type Trip = {
  shipmentId: string;
  status: string;
  originPropertyId: string;
  originName: string;
  destinationName: string | null;
  dispatchedAt: string | null;
  shipmentAnimals: number;
};

type Situation = 'PREPARING' | 'VALID' | 'EXPIRING' | 'EXPIRED' | 'NO_DATE' | 'DONE' | 'REPLACED' | 'CANCELLED';

type Row = Trip & Guide & {
  id: string;
  series: string;
  issuedOn: string | null;
  validUntil: string | null;
  animalCount: number | null;
  situation: Situation;
};

const SITUATIONS: Record<Situation, { text: string; tone: Tone }> = {
  VALID: { text: 'Valendo', tone: 'ok' },
  EXPIRING: { text: 'Vence em até 2 dias', tone: 'warn' },
  EXPIRED: { text: 'Vencida', tone: 'warn' },
  NO_DATE: { text: 'Falta a validade', tone: 'info' },
  PREPARING: { text: 'Embarque em preparo', tone: 'info' },
  DONE: { text: 'Viagem encerrada', tone: 'plain' },
  REPLACED: { text: 'Trocada por outra', tone: 'plain' },
  CANCELLED: { text: 'Viagem cancelada', tone: 'plain' },
};

const old = (row: Row) => row.situation === 'REPLACED' || row.situation === 'CANCELLED';
const differs = (row: Row) => !old(row) && row.animalCount !== null && row.animalCount !== row.shipmentAnimals;
const situationText = (row: Row) => SITUATIONS[row.situation].text + (differs(row) ? ', quantidade diferente' : '');
const code = (row: Row) => [row.number, row.series, row.uf].filter(Boolean).join(' ');
const route = (row: Trip) => `${row.originName} → ${row.destinationName ?? NONE}`;

export function GtaPage() {
  const query = useList<{ guides: Row[]; missing: Trip[] }>(['gta'], '/gta');
  const [target, setTarget] = useState<GtaTarget | null>(null);
  const drives = onlyDrives(useAuth().user.roles);
  return (
    <>
      <PageHead title="GTA">
        {drives
          ? 'As guias das suas viagens. Quem anota a guia é a fazenda.'
          : 'A guia é emitida pelo órgão de defesa agropecuária do estado. Aqui você anota e acompanha cada uma.'}
      </PageHead>
      <Loaded query={query}>{(data) => <Content {...data} onEdit={setTarget} />}</Loaded>
      {target && <GtaForm target={target} onClose={() => setTarget(null)} />}
    </>
  );
}

/** O motorista precisa da guia na mão na barreira. */
function GuideFile({ row }: { row: Row }) {
  const toast = useToast();
  const file = useMutation({
    mutationFn: () => download(`/documents/${row.documentId}/content`, `gta-${row.number.replace(/\W+/g, '-')}`),
    onError: (error) => toast(messageOf(error)),
  });
  return <Button small icon={Download} busy={file.isPending} aria-label={`Baixar guia ${code(row)}`} onClick={() => file.mutate()}>Baixar guia</Button>;
}

function Content({ guides, missing, onEdit }: { guides: Row[]; missing: Trip[]; onEdit: (target: GtaTarget) => void }) {
  const { user, canRecord } = useAuth();
  const [filter, setFilter] = useState('');
  const [printing, setPrinting] = useState(false);
  const canEdit = canRecord('GTA_REGISTERED');

  const chosen = useMemo(() => guides.filter((row) => {
    if (filter === 'ALL') return true;
    if (filter === 'DIFFERENT') return differs(row);
    return filter ? row.situation === filter : !old(row);
  }), [guides, filter]);
  const guideText = useCallback((row: Row) => words(
    code(row), route(row), situationText(row), row.issuedOn && date(row.issuedOn), row.validUntil && date(row.validUntil),
  ), []);
  const { rows, query, clear } = usePageSearch(chosen, guideText);
  const tripText = useCallback((trip: Trip) => words(route(trip), 'sem guia', trip.dispatchedAt && date(trip.dispatchedAt)), []);
  const waiting = usePageSearch(missing, tripText).rows;
  const total = (situation: Situation) => guides.filter((row) => row.situation === situation).length;

  /** A guia só pode ser informada na fazenda de onde o gado saiu. */
  const action = (trip: Trip, current: Guide | null) => {
    if (!canEdit) return null;
    if (trip.originPropertyId !== user.propertyId) {
      return <span className="small soft">Troque para {trip.originName} no alto da tela</span>;
    }
    return (
      <Button small icon={current ? undefined : FilePlus2} onClick={() => onEdit({ ...trip, current })}>
        {current ? 'Alterar GTA' : 'Informar GTA'}
      </Button>
    );
  };

  const columns: Column<Row>[] = [
    { id: 'code', label: 'GTA', render: (row) => <span className="mono gta-nowrap">{code(row)}</span>, sort: code },
    { id: 'route', wide: true, label: 'Viagem', render: route, sort: route },
    { id: 'issued', label: 'Emitida', render: (row) => date(row.issuedOn), sort: (row) => row.issuedOn },
    { id: 'until', label: 'Vale até', render: (row) => date(row.validUntil), sort: (row) => row.validUntil },
    {
      id: 'count',
      label: 'Na guia / na viagem',
      numeric: true,
      render: (row) => `${number(row.animalCount)} / ${number(row.shipmentAnimals)}`,
    },
    {
      id: 'situation',
      label: 'Situação',
      render: (row) => (
        <div className="gta-badges">
          <Badge tone={SITUATIONS[row.situation].tone}>{SITUATIONS[row.situation].text}</Badge>
          {differs(row) && <Badge tone="warn">Quantidade diferente</Badge>}
        </div>
      ),
      sort: situationText,
    },
    {
      id: 'action',
      label: '',
      render: (row) => (
        <div className="row">
          {row.documentId && !old(row) && <GuideFile row={row} />}
          {row.situation !== 'DONE' && !old(row) && <span className="gta-nowrap">{action(row, row)}</span>}
        </div>
      ),
    },
  ];

  const csv = () => downloadCsv('gta', [
    ['Número', 'Série', 'Estado', 'Origem', 'Destino', 'Saída', 'Emitida em', 'Vale até', 'Animais na guia', 'Animais na viagem', 'Situação'],
    ...rows.map((row) => [
      row.number, row.series, row.uf, row.originName, row.destinationName ?? '',
      row.dispatchedAt ? date(row.dispatchedAt) : '',
      row.issuedOn ? date(row.issuedOn) : '',
      row.validUntil ? date(row.validUntil) : '',
      row.animalCount === null ? '' : String(row.animalCount),
      String(row.shipmentAnimals),
      situationText(row),
    ]),
  ]);

  const print = () => {
    flushSync(() => setPrinting(true));
    window.print();
    setPrinting(false);
  };

  return (
    <div className="stack">
      <section className="card stats" aria-label="Resumo das guias">
        <Stat title="Sem guia" value={missing.length} note="Viagens abertas" />
        <Stat title="Vencidas" value={total('EXPIRED')} note="Com o gado na estrada" />
        <Stat title="Vencem em até 2 dias" value={total('EXPIRING')} note="Com o gado na estrada" />
        <Stat title="Valendo" value={total('VALID')} note="Em viagem" />
      </section>

      {waiting.length > 0 && (
        <Card title="Viagens sem guia">
          {waiting.map((trip) => (
            <div key={trip.shipmentId} className="gta-missing">
              <div>
                <strong className="break">{route(trip)}</strong>
                <span className="small soft">Saiu em {date(trip.dispatchedAt)}, {plural(trip.shipmentAnimals, 'animal', 'animais')}</span>
              </div>
              {action(trip, null)}
            </div>
          ))}
        </Card>
      )}

      <Card flush>
        <div className="filters">
          <Field label="Situação">
            <select value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="">Em uso e usadas</option>
              {(['PREPARING', 'VALID', 'EXPIRING', 'EXPIRED', 'NO_DATE', 'DONE', 'REPLACED', 'CANCELLED'] as Situation[]).map((situation) => (
                <option key={situation} value={situation}>{SITUATIONS[situation].text}</option>
              ))}
              <option value="DIFFERENT">Quantidade diferente</option>
              <option value="ALL">Todas</option>
            </select>
          </Field>
          {!user.support && <Button icon={Download} disabled={rows.length === 0} onClick={csv}>Baixar planilha</Button>}
          <Button icon={Printer} disabled={rows.length === 0} onClick={print}>Imprimir</Button>
        </div>
        {rows.length > 0 ? (
          <DataTable rows={rows} columns={columns} rowKey={(row) => row.id} searchable={false} pageSize={printing ? rows.length : undefined} noun={['guia', 'guias']} />
        ) : guides.length > 0 ? (
          <Empty
            title={query ? `Nenhuma guia com “${query}”` : 'Nenhuma guia com esse filtro'}
            action={query ? <Button onClick={clear}>Limpar busca</Button> : undefined}
          >
            Mude a situação para Todas para olhar também as antigas.
          </Empty>
        ) : (
          <Empty title="Nenhuma guia anotada">
            {onlyDrives(user.roles) ? 'Quando a fazenda anotar a guia da sua viagem, ela aparece aqui.' : 'Informe a GTA ao montar o embarque ou depois, pela viagem sem guia.'}
          </Empty>
        )}
      </Card>
    </div>
  );
}

function Stat({ title, value, note }: { title: string; value: number; note: string }) {
  return (
    <div className="stat">
      <span>{title}</span>
      <strong>{number(value)}</strong>
      <small className="soft">{note}</small>
    </div>
  );
}
