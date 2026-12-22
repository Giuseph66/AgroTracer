import { ArrowLeft, Download, Pencil, RefreshCw, Scale, ShieldAlert, ShieldCheck, Skull, Tag } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';

import { download } from '../lib/api';
import { inHerd, onFarm, StatusBadges } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { describe } from '../lib/describe';
import { age, date, dateTime, kg, NONE, number, occurredAt, today } from '../lib/format';
import { BREEDS, DEATH_CAUSES, EVENTS, label, TAG_REASONS, WEIGHT_SOURCES } from '../lib/labels';
import { useAnimals, useList, usePaddocks, useProducts } from '../lib/queries';
import { useRecord, type Fact } from '../lib/record';
import type { Animal, Identifier, Numeric, Relation, TimelineEvent, WeightRecord } from '../lib/types';
import { WeightLine } from '../ui/charts';
import { Badge, Button, Card, Choice, Code, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';

const MIN_KG = 15;
const MAX_KG = 1500;

const ID_TYPES: Record<string, string> = { VISUAL: 'Brinco', RFID: 'Chip', OFFICIAL: 'Número oficial', SISBOV: 'Número oficial' };

const weight = (value: Numeric) => kg(value, Number(value) % 1 ? 1 : 0);
const sexName = (sex: string) => sex === 'F' ? 'Fêmea' : 'Macho';
const validWeight = (value: string) => Number(value) >= MIN_KG && Number(value) <= MAX_KG;

export function AnimalPage() {
  const { animalId } = useParams();
  const animals = useAnimals();
  return (
    <div className="stack">
      <div>
        <Link className="btn quiet small" to="/rebanho"><ArrowLeft size={18} aria-hidden />Todos os animais</Link>
      </div>
      <Loaded query={animals}>
        {(list) => {
          const animal = list.find((item) => item.animalId === animalId);
          if (!animal) {
            return (
              <Empty title="Animal não encontrado">
                Ele não está nesta propriedade. Pode ter ido para outra: troque a propriedade no alto da tela.
              </Empty>
            );
          }
          return <Content key={animal.animalId} animal={animal} animals={list} />;
        }}
      </Loaded>
    </div>
  );
}

type Open =
  | { kind: 'weigh' | 'tag' | 'link' | 'quarantine' | 'release' | 'death' }
  | { kind: 'correct'; record: WeightRecord };

function Content({ animal, animals }: { animal: Animal; animals: Animal[] }) {
  const { canRecord, can } = useAuth();
  const id = animal.animalId;
  const weights = useList<WeightRecord[]>(['animal', id, 'weights'], `/animals/${id}/weights`);
  const identifiers = useList<Identifier[]>(['animal', id, 'identifiers'], `/animals/${id}/identifiers`);
  const relations = useList<Relation[]>(['animal', id, 'relations'], `/animals/${id}/relations`);
  const timeline = useList<TimelineEvent[]>(['animal', id, 'timeline'], `/animals/${id}/timeline`);
  const paddocks = usePaddocks();
  const products = useProducts(true);
  const [open, setOpen] = useState<Open | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<unknown>(null);

  const tag = animal.visualTagNumber;
  const title = tag ? `Animal ${tag}` : 'Animal sem brinco';
  useEffect(() => {
    document.title = `${title} · Soberano`;
  }, [title]);

  const herd = inHerd(animal);
  const paddockName = (paddockId: string) => paddocks.data?.find((item) => item.id === paddockId)?.name;
  const productName = (code: string) => products.data?.find((item) => item.code === code)?.name;
  const close = () => setOpen(null);

  const dossier = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      await download(`/reports/animals/${id}.pdf`, `dossie-${tag ?? id}.pdf`);
    } catch (error) {
      setDownloadError(error);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <section className="card">
        <div className="card-body row" style={{ gap: 20 }}>
          <EarTag number={tag} size={104} />
          <div style={{ flex: '1 1 220px', minWidth: 0, display: 'grid', gap: 8, justifyItems: 'start' }}>
            <h1 className="break">{title}</h1>
            <p className="soft">
              {[sexName(animal.sex), animal.breedCode && label(BREEDS, animal.breedCode), animal.birthDate && age(animal.birthDate)]
                .filter(Boolean).join(', ')}
            </p>
            <StatusBadges animal={animal} />
          </div>
          <div className="actions" style={{ flexBasis: '100%' }}>
            {onFarm(animal) && canRecord('WEIGHING') && (
              <Button variant="primary" icon={Scale} onClick={() => setOpen({ kind: 'weigh' })}>Registrar peso</Button>
            )}
            {herd && missingIds(animal).length > 0 && canRecord('LINK_IDENTIFIER') && (
              <Button icon={Tag} onClick={() => setOpen({ kind: 'link' })}>{linkTitle(animal)}</Button>
            )}
            {herd && canRecord('REIDENTIFICATION') && (
              <Button icon={RefreshCw} onClick={() => setOpen({ kind: 'tag' })}>Trocar brinco</Button>
            )}
            {herd && !animal.quarantined && canRecord('QUARANTINE') && (
              <Button icon={ShieldAlert} onClick={() => setOpen({ kind: 'quarantine' })}>Pôr em quarentena</Button>
            )}
            {herd && animal.quarantined && canRecord('RELEASE') && (
              <Button icon={ShieldCheck} onClick={() => setOpen({ kind: 'release' })}>Liberar da quarentena</Button>
            )}
            {herd && canRecord('DEATH') && (
              <Button icon={Skull} onClick={() => setOpen({ kind: 'death' })}>Registrar morte</Button>
            )}
            {can('reports.export') && (
              <Button icon={Download} busy={downloading} onClick={dossier}>Baixar dossiê</Button>
            )}
          </div>
          {downloadError !== null && <Notice tone="warn">{messageOf(downloadError)}</Notice>}
        </div>
      </section>

      <section className="card stats" aria-label="Resumo do animal">
        <Stat title="Último peso" note={animal.lastWeightAt ? date(animal.lastWeightAt) : 'Nunca pesado'}>
          {weight(animal.lastWeightKg)}
        </Stat>
        <Stat title="Ganho por dia" note={animal.gmdKgDay === null ? 'Precisa de pesagens em dias diferentes' : 'Entre as últimas pesagens'}>
          {animal.gmdKgDay === null ? NONE : `${number(animal.gmdKgDay, 2)} kg`}
        </Stat>
        <Stat title="Pasto" note={animal.herdLot ? `Lote ${animal.herdLot}` : 'Sem lote'}>
          <span className="break" style={{ font: 'inherit', color: 'inherit', fontSize: 'calc(20px * var(--fs))' }}>
            {animal.paddockId ? paddockName(animal.paddockId) ?? NONE : 'Sem pasto'}
          </span>
        </Stat>
        <Stat title="Número oficial" note={animal.officialAnimalId ? 'Registro oficial' : 'Ainda não informado'}>
          <span className="mono break" style={{ color: 'inherit', fontSize: 'calc(17px * var(--fs))' }}>{animal.officialAnimalId ?? NONE}</span>
        </Stat>
      </section>

      <div className="grid-2">
        <Card title="Peso">
          <Loaded query={weights}>
            {(records) => records.length === 0
              ? <Empty title="Nenhuma pesagem">A curva aparece depois que o peso for registrado.</Empty>
              : <Weights records={records} onCorrect={canRecord('CORRECTED') ? (record) => setOpen({ kind: 'correct', record }) : undefined} />}
          </Loaded>
        </Card>
        <div className="stack" style={{ alignContent: 'start' }}>
          <Card title="Brincos e chips">
            <Loaded query={identifiers}>
              {(list) => list.length === 0
                ? <Empty title="Sem brinco nem chip">Coloque a identificação no animal e registre pelo aplicativo de campo.</Empty>
                : <Identifiers list={list} />}
            </Loaded>
          </Card>
          <Card title="Família">
            <Loaded query={relations}>
              {(list) => list.length === 0
                ? <Empty title="Sem mãe ou crias ligadas">O vínculo aparece quando o parto for registrado.</Empty>
                : <Family list={list} />}
            </Loaded>
          </Card>
        </div>
      </div>

      <Card title="Tudo que aconteceu" flush>
        <Loaded query={timeline}>
          {(events) => events.length === 0
            ? <Empty title="Nada registrado ainda">O que for registrado sobre este animal aparece aqui.</Empty>
            : (
              <DataTable
                rows={events}
                rowKey={(event) => event.eventId}
                columns={[
                  { id: 'when', label: 'Quando', render: (event) => dateTime(event.occurredAt) },
                  {
                    id: 'what',
                    label: 'O quê',
                    render: (event) => (
                      <span className="row" style={{ gap: 6 }}>
                        {label(EVENTS, event.eventType)}
                        {event.corrected && <Badge tone="warn">Corrigido</Badge>}
                      </span>
                    ),
                  },
                  { id: 'detail', label: 'Detalhe', render: (event) => describe(event.eventType, event.payload, { paddock: paddockName, product: productName }) },
                  { id: 'who', label: 'Quem', render: (event) => event.actorName },
                  { id: 'proof', label: 'Prova', render: (event) => <Link to={`/provas?registro=${event.eventId}`}><Code value={event.payloadHash} /></Link> },
                ]}
              />
            )}
        </Loaded>
      </Card>

      {open?.kind === 'weigh' && <WeighDialog animal={animal} title={title} onClose={close} />}
      {open?.kind === 'correct' && <CorrectDialog animal={animal} record={open.record} onClose={close} />}
      {open?.kind === 'link' && <LinkDialog animal={animal} animals={animals} onClose={close} />}
      {open?.kind === 'tag' && (
        <TagDialog animal={animal} animals={animals} identifiers={identifiers} onClose={close} />
      )}
      {(open?.kind === 'quarantine' || open?.kind === 'release') && (
        <QuarantineDialog animal={animal} title={title} release={open.kind === 'release'} onClose={close} />
      )}
      {open?.kind === 'death' && <DeathDialog animal={animal} onClose={close} />}
    </>
  );
}

function Stat({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <div className="stat">
      <span>{title}</span>
      <strong>{children}</strong>
      <small className="soft">{note}</small>
    </div>
  );
}

function Weights({ records, onCorrect }: { records: WeightRecord[]; onCorrect?: (record: WeightRecord) => void }) {
  return (
    <div className="stack">
      <WeightLine
        points={records.map((record) => ({
          at: record.occurredAt,
          kg: Number(record.weightKg),
          valid: record.valid,
          label: `${date(record.occurredAt)}: ${weight(record.weightKg)}${record.valid ? '' : ' (corrigido)'}`,
        }))}
      />
      <div>
        {[...records].reverse().slice(0, 8).map((record) => (
          <div key={record.eventId} className="row" style={{ justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid var(--line)' }}>
            <div>
              <strong style={record.valid ? undefined : { textDecoration: 'line-through', color: 'var(--ink-soft)' }}>{weight(record.weightKg)}</strong>
              <div className="soft small">{date(record.occurredAt)}, {label(WEIGHT_SOURCES, record.weightSource).toLowerCase()}</div>
            </div>
            {!record.valid
              ? <Badge>Corrigido</Badge>
              : onCorrect && <Button small icon={Pencil} onClick={() => onCorrect(record)}>Corrigir</Button>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Identifiers({ list }: { list: Identifier[] }) {
  return (
    <div>
      {list.map((item) => (
        <div key={item.id} className="row" style={{ justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid var(--line)' }}>
          <div style={{ minWidth: 0 }}>
            <strong>{label(ID_TYPES, item.type)}</strong>{' '}
            <span className="mono break">{item.visualTagNumber ?? item.rfidCode ?? item.officialNumber ?? NONE}</span>
            <div className="soft small">
              {item.active
                ? `Desde ${date(item.linkedAt)}`
                : [`Retirado em ${date(item.unlinkedAt)}`, item.unlinkReason && label(TAG_REASONS, item.unlinkReason).toLowerCase()].filter(Boolean).join(', ')}
            </div>
          </div>
          <Badge tone={item.active ? 'ok' : 'plain'}>{item.active ? 'Em uso' : 'Retirado'}</Badge>
        </div>
      ))}
    </div>
  );
}

function Family({ list }: { list: Relation[] }) {
  const mother = list.filter((item) => item.relation === 'DAM');
  const calves = list.filter((item) => item.relation === 'OFFSPRING');
  return (
    <div className="stack">
      {[{ title: 'Mãe', items: mother }, { title: 'Crias', items: calves }].filter((group) => group.items.length > 0).map((group) => (
        <div key={group.title}>
          <h3>{group.title}</h3>
          {group.items.map((item) => (
            <Link key={item.animalId} to={`/rebanho/${item.animalId}`} className="row" style={{ padding: '6px 0' }}>
              <EarTag number={item.visualTagNumber} size={34} />
              <span>{[sexName(item.sex), item.breedCode && label(BREEDS, item.breedCode)].filter(Boolean).join(', ')}</span>
            </Link>
          ))}
        </div>
      ))}
    </div>
  );
}

function useFact(message: string, onClose: () => void) {
  const toast = useToast();
  return useRecord(() => {
    toast(message);
    onClose();
  });
}

function FactDialog({ title, action, danger, ready, record, fact, onClose, children }: {
  title: string;
  action: string;
  danger?: boolean;
  ready: boolean;
  record: ReturnType<typeof useRecord>;
  fact: () => Fact;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={() => {
        if (ready && !record.isPending) record.mutate(fact());
      }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={record.isPending} disabled={!ready}>{action}</Button>
        </>
      )}
    >
      <div className="form">
        {record.error && <Notice tone="warn">{messageOf(record.error)}</Notice>}
        {children}
      </div>
    </Dialog>
  );
}

function WeightInput({ label: title, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field label={title} hint={`De ${number(MIN_KG)} a ${number(MAX_KG)} kg`}>
      <input type="number" inputMode="decimal" step="0.1" min={MIN_KG} max={MAX_KG} required value={value} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );
}

function DayInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="Dia">
      <input type="date" max={today()} required value={value} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );
}

function WeighDialog({ animal, title, onClose }: { animal: Animal; title: string; onClose: () => void }) {
  const [value, setValue] = useState('');
  const [day, setDay] = useState(today);
  const record = useFact('Peso registrado', onClose);
  const last = Number(animal.lastWeightKg);
  // Variação acima de 30% avisa, nunca bloqueia (AGENTS §2.5.6).
  const suspicious = last > 0 && validWeight(value) && Math.abs(Number(value) - last) / last > 0.3;
  return (
    <FactDialog
      title={`Registrar peso: ${title}`}
      action="Registrar peso"
      ready={validWeight(value) && !!day}
      record={record}
      onClose={onClose}
      fact={() => ({
        eventType: 'WEIGHING',
        animalId: animal.animalId,
        occurredAt: occurredAt(day),
        payload: { weightKg: Number(value), weightSource: 'MANUAL' },
      })}
    >
      <WeightInput label="Peso em kg" value={value} onChange={setValue} />
      <DayInput value={day} onChange={setDay} />
      {suspicious && (
        <Notice tone="warn">Diferença de mais de 30% para o último peso ({weight(animal.lastWeightKg)}). Confira o número antes de registrar.</Notice>
      )}
    </FactDialog>
  );
}

function CorrectDialog({ animal, record: wrong, onClose }: { animal: Animal; record: WeightRecord; onClose: () => void }) {
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const record = useFact('Pesagem corrigida', onClose);
  return (
    <FactDialog
      title="Corrigir pesagem"
      action="Corrigir pesagem"
      ready={validWeight(value) && !!reason.trim()}
      record={record}
      onClose={onClose}
      fact={() => ({
        eventType: 'CORRECTED',
        animalId: animal.animalId,
        correctionOf: wrong.eventId,
        payload: { targetEventId: wrong.eventId, reason: reason.trim(), correctedFields: { weightKg: Number(value) } },
      })}
    >
      <Notice>
        O registro de {weight(wrong.weightKg)} em {date(wrong.occurredAt)} continua no histórico, marcado como corrigido.
      </Notice>
      <WeightInput label="Peso certo em kg" value={value} onChange={setValue} />
      <Field label="Motivo da correção">
        <input required value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
    </FactDialog>
  );
}

// R4: um ativo por tipo. O que já existe se troca (R5), não se põe de novo.
const missingIds = (animal: Animal) => [
  ...(animal.visualTagNumber ? [] : (['VISUAL'] as const)),
  ...(animal.rfidCode ? [] : (['RFID'] as const)),
];

const linkTitle = (animal: Animal) => `Pôr ${missingIds(animal).map((type) => (type === 'RFID' ? 'chip' : 'brinco')).join(' ou ')}`;

/** Primeiro brinco ou primeiro chip de um animal que já está no cadastro. */
function LinkDialog({ animal, animals, onClose }: { animal: Animal; animals: Animal[]; onClose: () => void }) {
  const [missing] = useState(() => missingIds(animal));
  const [title] = useState(() => linkTitle(animal));
  const [picked, setPicked] = useState('');
  const [value, setValue] = useState('');
  const type = missing.length === 1 ? missing[0] : picked;
  const chip = type === 'RFID';
  const next = chip ? value.replace(/\s/g, '') : value.trim();
  const taken = isTaken(animals, animal, chip, next);
  const record = useFact(chip ? 'Chip registrado' : 'Brinco registrado', onClose);
  return (
    <FactDialog
      title={title}
      action={type ? `Pôr ${chip ? 'chip' : 'brinco'}` : title}
      ready={!!type && (chip ? /^\d{15}$/.test(next) : !!next)}
      record={record}
      onClose={onClose}
      fact={() => ({
        eventType: 'LINK_IDENTIFIER',
        animalId: animal.animalId,
        payload: chip ? { rfidCode: next } : { visualTagNumber: next },
      })}
    >
      {missing.length > 1 && (
        <Choice
          label="O que vai ser posto"
          value={picked}
          options={missing.map((item) => ({ value: item, label: label(ID_TYPES, item) }))}
          onChange={(item) => {
            setPicked(item);
            setValue('');
          }}
        />
      )}
      {type && (
        <Field label={chip ? 'Número do chip' : 'Número do brinco'} hint={chip ? '15 números' : undefined}>
          <input className={chip ? 'mono' : ''} inputMode={chip ? 'numeric' : undefined} required value={value} onChange={(event) => setValue(event.target.value)} />
        </Field>
      )}
      {taken && <Notice tone="warn">O {chip ? 'chip' : 'brinco'} {next} já está em outro animal. Confira antes de registrar.</Notice>}
    </FactDialog>
  );
}

// Chip é único mesmo fora do rebanho (R3); brinco só se repete entre quem já saiu.
const isTaken = (animals: Animal[], animal: Animal, chip: boolean, next: string) =>
  !!next && animals.some((other) => other.animalId !== animal.animalId && (chip
    ? other.rfidCode === next
    : inHerd(other) && other.visualTagNumber?.trim().toLowerCase() === next.toLowerCase()));

function TagDialog({ animal, animals, identifiers, onClose }: {
  animal: Animal;
  animals: Animal[];
  identifiers: ReturnType<typeof useList<Identifier[]>>;
  onClose: () => void;
}) {
  const [oldId, setOldId] = useState('');
  const [reason, setReason] = useState('');
  const [value, setValue] = useState('');
  const record = useFact('Troca registrada', onClose);
  const active = (identifiers.data ?? []).filter((item) => item.active && (item.type === 'VISUAL' || item.type === 'RFID'));
  const old = active.find((item) => item.id === oldId) ?? (active.length === 1 ? active[0] : undefined);
  const chip = old?.type === 'RFID';
  const next = chip ? value.replace(/\s/g, '') : value.trim();
  const taken = isTaken(animals, animal, chip, next);

  if (!identifiers.data || active.length === 0) {
    return (
      <Dialog title="Trocar brinco" onClose={onClose}>
        <Loaded query={identifiers}>
          {() => <Empty title="Nada para trocar">Este animal não tem brinco nem chip em uso.</Empty>}
        </Loaded>
      </Dialog>
    );
  }

  return (
    <FactDialog
      title="Trocar brinco"
      action="Trocar brinco"
      ready={!!old && !!reason && (chip ? /^\d{15}$/.test(next) : !!next)}
      record={record}
      onClose={onClose}
      fact={() => ({
        eventType: 'REIDENTIFICATION',
        animalId: animal.animalId,
        payload: {
          oldIdentifierId: old!.id,
          reason,
          newIdentifier: chip ? { type: 'RFID', rfidCode: next } : { type: 'VISUAL', visualTagNumber: next },
        },
      })}
    >
      <Choice
        label="O que vai ser trocado"
        value={old?.id ?? ''}
        options={active.map((item) => ({ value: item.id, label: `${label(ID_TYPES, item.type)} ${item.visualTagNumber ?? item.rfidCode ?? ''}` }))}
        onChange={(id) => {
          setOldId(id);
          setValue('');
        }}
      />
      <Choice label="Motivo" value={reason} options={Object.entries(TAG_REASONS).map(([key, text]) => ({ value: key, label: text }))} onChange={setReason} />
      {old && (
        <Field label={chip ? 'Número do chip novo' : 'Número do brinco novo'} hint={chip ? '15 números' : undefined}>
          <input className={chip ? 'mono' : ''} inputMode={chip ? 'numeric' : undefined} required value={value} onChange={(event) => setValue(event.target.value)} />
        </Field>
      )}
      {taken && <Notice tone="warn">O {chip ? 'chip' : 'brinco'} {next} já está em outro animal. Confira antes de trocar.</Notice>}
    </FactDialog>
  );
}

function QuarantineDialog({ animal, title, release, onClose }: { animal: Animal; title: string; release: boolean; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const action = release ? 'Liberar da quarentena' : 'Pôr em quarentena';
  const record = useFact(release ? 'Animal liberado da quarentena' : 'Animal posto em quarentena', onClose);
  return (
    <FactDialog
      title={`${action}: ${title}`}
      action={action}
      ready={!!reason.trim()}
      record={record}
      onClose={onClose}
      fact={() => ({
        eventType: release ? 'RELEASE' : 'QUARANTINE',
        animalId: animal.animalId,
        payload: { reason: reason.trim() },
      })}
    >
      <Field label="Motivo">
        <textarea required value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
    </FactDialog>
  );
}

function DeathDialog({ animal, onClose }: { animal: Animal; onClose: () => void }) {
  const [cause, setCause] = useState('');
  const [detail, setDetail] = useState('');
  const [day, setDay] = useState(today);
  const record = useFact('Morte registrada', onClose);
  const who = animal.visualTagNumber
    ? `de brinco ${animal.visualTagNumber}`
    : animal.rfidCode ? `de chip ${animal.rfidCode}` : 'sem brinco';
  return (
    <FactDialog
      title="Registrar morte"
      action="Registrar morte"
      danger
      ready={!!cause && !!day}
      record={record}
      onClose={onClose}
      fact={() => ({
        eventType: 'DEATH',
        animalId: animal.animalId,
        occurredAt: occurredAt(day),
        payload: { causeCategory: cause, ...(detail.trim() && { causeDetail: detail.trim() }) },
      })}
    >
      <Notice tone="warn">O animal {who} sai do rebanho. Não dá para desfazer.</Notice>
      <Choice label="Causa" value={cause} options={Object.entries(DEATH_CAUSES).map(([key, text]) => ({ value: key, label: text }))} onChange={setCause} />
      <Field label="Detalhe (se souber)">
        <input value={detail} onChange={(event) => setDetail(event.target.value)} />
      </Field>
      <DayInput value={day} onChange={setDay} />
    </FactDialog>
  );
}
