import { ArrowLeft, ChevronDown, ChevronUp, ClipboardPen, Download, Pencil, RefreshCw, Ruler, Scale, ShieldAlert, ShieldCheck, Skull, Syringe, Tag, Wheat } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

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
import { AttachedDocuments } from '../ui/documents';
import { Badge, Button, Card, Choice, Code, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, useToast } from '../ui/kit';
import { DataTable } from '../ui/table';

import { RecordDialog } from './health';
import './animal.css';

const MIN_KG = 15;
const MAX_KG = 1500;

const ID_TYPES: Record<string, string> = { VISUAL: 'Brinco', RFID: 'Chip', RFID_SECONDARY: 'Segundo chip', OFFICIAL: 'Número oficial', SISBOV: 'Número oficial' };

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
  | { kind: 'weigh' | 'vaccine' | 'tag' | 'link' | 'quarantine' | 'release' | 'death' | 'registration' | 'diet' | 'score' }
  | { kind: 'correct'; record: WeightRecord };

function Content({ animal, animals }: { animal: Animal; animals: Animal[] }) {
  const { allows, user, canRecord, can, sees } = useAuth();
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
  const [more, setMore] = useState(false);

  // Atalho do aviso "Achei morto": só abre a janela; quem grava é a pessoa.
  const [params, setParams] = useSearchParams();
  const wantsDeath = params.get('registrar') === 'morte';
  const mayDie = herd && canRecord('DEATH');
  useEffect(() => {
    if (!wantsDeath) return;
    if (mayDie) setOpen({ kind: 'death' });
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('registrar');
      return next;
    }, { replace: true });
  }, [wantsDeath, mayDie, setParams]);

  // O que é menos usado fica atrás de "Mais ações", separado por assunto.
  const groups = [
    {
      title: 'Cadastro e identificação',
      actions: [
        { kind: 'registration', text: 'Corrigir cadastro', icon: ClipboardPen, show: herd && canRecord('CORRECT_REGISTRATION') },
        { kind: 'link', text: linkTitle(animal, allows('CHIP')), icon: Tag, show: herd && missingIds(animal, allows('CHIP')).length > 0 && canRecord('LINK_IDENTIFIER') },
        { kind: 'tag', text: 'Trocar brinco', icon: RefreshCw, show: herd && canRecord('REIDENTIFICATION') },
      ],
    },
    {
      title: 'Manejo',
      actions: [
        { kind: 'diet', text: 'Trocar dieta', icon: Wheat, show: onFarm(animal) && canRecord('DIET_CHANGE') },
        { kind: 'score', text: 'Anotar escore corporal', icon: Ruler, show: onFarm(animal) && canRecord('BODY_SCORE') },
      ],
    },
    {
      title: 'Saúde e baixa',
      actions: [
        { kind: 'vaccine', text: 'Registrar vacina ou remédio', icon: Syringe, show: onFarm(animal) && canRecord('VACCINATION') },
        { kind: 'quarantine', text: 'Pôr em quarentena', icon: ShieldAlert, show: herd && !animal.quarantined && canRecord('QUARANTINE') },
        { kind: 'release', text: 'Liberar da quarentena', icon: ShieldCheck, show: herd && !!animal.quarantined && canRecord('RELEASE') },
        { kind: 'death', text: 'Registrar morte', icon: Skull, show: herd && canRecord('DEATH') },
      ],
    },
  ].map((group) => ({ ...group, actions: group.actions.filter((action) => action.show) }))
    .filter((group) => group.actions.length > 0);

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
            {animal.sex === 'F' && (
              <p className="break">
                Vacina contra brucelose: <strong>{animal.brucellosisVaccinatedAt ? date(animal.brucellosisVaccinatedAt) : 'Sem registro'}</strong>
              </p>
            )}
            {animal.weanedAt && <p>Desmame: <strong>{date(animal.weanedAt)}</strong></p>}
            {(animal.diet || animal.bodyScore !== null) && (
              <p className="break">
                {[
                  animal.diet && `Dieta: ${animal.diet}`,
                  animal.bodyScore !== null && `Escore corporal ${number(animal.bodyScore, 1)}${animal.bodyScoreAt ? ` em ${date(animal.bodyScoreAt)}` : ''}`,
                ].filter(Boolean).join('. ')}
              </p>
            )}
          </div>
          <div className="actions" style={{ flexBasis: '100%' }}>
            {onFarm(animal) && canRecord('WEIGHING') && (
              <Button variant="primary" icon={Scale} onClick={() => setOpen({ kind: 'weigh' })}>Registrar peso</Button>
            )}
            {can('reports.export') && !user.support && (
              <Button icon={Download} busy={downloading} onClick={dossier}>Baixar dossiê</Button>
            )}
            {sees('REPORTS') && (
              <Link className="btn" to={`/provas?animal=${animal.animalId}`}><ShieldCheck size={18} aria-hidden />Ver as provas</Link>
            )}
            {groups.length > 0 && (
              <Button icon={more ? ChevronUp : ChevronDown} aria-expanded={more} onClick={() => setMore(!more)}>Mais ações</Button>
            )}
          </div>
          {more && (
            <div className="actions animal-more">
              {groups.map((group) => (
                <div key={group.title}>
                  <h3>{group.title}</h3>
                  {group.actions.map((action) => (
                    <Button key={action.kind} icon={action.icon} onClick={() => setOpen({ kind: action.kind as Exclude<Open['kind'], 'correct'> })}>{action.text}</Button>
                  ))}
                </div>
              ))}
            </div>
          )}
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

      <AttachedDocuments subjectType="ANIMAL" subjectId={id} />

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
                    wide: true,
                    label: 'O quê',
                    render: (event) => (
                      <span className="row" style={{ gap: 6 }}>
                        {label(EVENTS, event.eventType)}
                        {event.corrected && <Badge tone="warn">Corrigido</Badge>}
                      </span>
                    ),
                  },
                  { id: 'detail', wide: true, label: 'Detalhe', render: (event) => describe(event.eventType, event.payload, { paddock: paddockName, product: productName }) },
                  { id: 'who', label: 'Quem', render: (event) => event.actorName },
                  ...(sees('REPORTS') ? [{ id: 'proof', label: 'Prova', render: (event: (typeof events)[number]) => <Link to={`/provas?registro=${event.eventId}`}><Code value={event.payloadHash} /></Link> }] : []),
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
      {open?.kind === 'vaccine' && <RecordDialog kind="VACCINATION" animalIds={[id]} onClose={close} />}
      {open?.kind === 'death' && <DeathDialog animal={animal} onClose={close} />}
      {open?.kind === 'registration' && <RegistrationDialog animal={animal} onClose={close} />}
      {open?.kind === 'diet' && <DietDialog animal={animal} title={title} onClose={close} />}
      {open?.kind === 'score' && <ScoreDialog animal={animal} title={title} onClose={close} />}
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
// O segundo chip só se oferece a quem já tem o primeiro.
const missingIds = (animal: Animal, withChip: boolean) => [
  ...(animal.visualTagNumber ? [] : (['VISUAL'] as const)),
  ...(!withChip ? [] : !animal.rfidCode ? (['RFID'] as const) : animal.secondaryRfidCode ? [] : (['RFID_SECONDARY'] as const)),
];

const ID_WORDS = { VISUAL: 'brinco', RFID: 'chip', RFID_SECONDARY: 'segundo chip' };

const linkTitle = (animal: Animal, withChip: boolean) => `Pôr ${missingIds(animal, withChip).map((type) => ID_WORDS[type]).join(' ou ')}`;

const isChip = (type: string | undefined) => type === 'RFID' || type === 'RFID_SECONDARY';
const chipValue = (value: string) => value.replace(/\s/g, '').toUpperCase();
// O chip do PNIB tem 15 números; o segundo pode ser UHF, com letras.
const validChip = (type: string | undefined, value: string) =>
  type === 'RFID' ? /^\d{15}$/.test(value) : /^[0-9A-Z]{8,24}$/.test(value);
const chipHint = (type: string | undefined) => type === 'RFID' ? '15 números' : 'De 8 a 24 letras e números';

/** Primeiro brinco ou chip de um animal que já está no cadastro. */
function LinkDialog({ animal, animals, onClose }: { animal: Animal; animals: Animal[]; onClose: () => void }) {
  const { allows } = useAuth();
  const [missing] = useState(() => missingIds(animal, allows('CHIP')));
  const [title] = useState(() => linkTitle(animal, allows('CHIP')));
  const [picked, setPicked] = useState('');
  const [value, setValue] = useState('');
  const type = missing.length === 1 ? missing[0] : missing.find((item) => item === picked);
  const chip = isChip(type);
  const next = chip ? chipValue(value) : value.trim();
  const taken = isTaken(animals, animal, chip, next);
  const word = type ? ID_WORDS[type] : '';
  const record = useFact(chip ? 'Chip registrado' : 'Brinco registrado', onClose);
  return (
    <FactDialog
      title={title}
      action={type ? `Pôr ${word}` : title}
      ready={!!type && (chip ? validChip(type, next) && !ownChip(animal, next) : !!next)}
      record={record}
      onClose={onClose}
      fact={() => ({
        eventType: 'LINK_IDENTIFIER',
        animalId: animal.animalId,
        payload: type === 'RFID_SECONDARY' ? { secondaryRfidCode: next } : chip ? { rfidCode: next } : { visualTagNumber: next },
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
        <Field label={`Número do ${word}`} hint={chip ? chipHint(type) : undefined}>
          <input className={chip ? 'mono' : ''} inputMode={type === 'RFID' ? 'numeric' : undefined} required value={value} onChange={(event) => setValue(event.target.value)} />
        </Field>
      )}
      {taken && <Notice tone="warn">O {chip ? 'chip' : 'brinco'} {next} já está em outro animal. Confira antes de registrar.</Notice>}
      {chip && !!next && ownChip(animal, next) && <Notice tone="warn">Este animal já usa esse número de chip.</Notice>}
    </FactDialog>
  );
}

// Chip é único mesmo fora do rebanho (R3); brinco só se repete entre quem já saiu.
const ownChip = (animal: Animal, value: string) => value === animal.rfidCode || value === animal.secondaryRfidCode;

const isTaken = (animals: Animal[], animal: Animal, chip: boolean, next: string) =>
  !!next && animals.some((other) => other.animalId !== animal.animalId && (chip
    ? other.rfidCode === next || other.secondaryRfidCode === next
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
  const active = (identifiers.data ?? []).filter((item) => item.active && (item.type === 'VISUAL' || isChip(item.type)));
  const old = active.find((item) => item.id === oldId) ?? (active.length === 1 ? active[0] : undefined);
  const chip = isChip(old?.type);
  const next = chip ? chipValue(value) : value.trim();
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
      ready={!!old && !!reason && (chip ? validChip(old.type, next) && !ownChip(animal, next) : !!next)}
      record={record}
      onClose={onClose}
      fact={() => ({
        eventType: 'REIDENTIFICATION',
        animalId: animal.animalId,
        payload: {
          oldIdentifierId: old!.id,
          reason,
          newIdentifier: chip ? { type: old!.type, rfidCode: next } : { type: 'VISUAL', visualTagNumber: next },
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
        <Field label={chip ? 'Número do chip novo' : 'Número do brinco novo'} hint={chip ? chipHint(old.type) : undefined}>
          <input className={chip ? 'mono' : ''} inputMode={old.type === 'RFID' ? 'numeric' : undefined} required value={value} onChange={(event) => setValue(event.target.value)} />
        </Field>
      )}
      {taken && <Notice tone="warn">O {chip ? 'chip' : 'brinco'} {next} já está em outro animal. Confira antes de trocar.</Notice>}
      {chip && !!next && ownChip(animal, next) && <Notice tone="warn">Este animal já usa esse número de chip.</Notice>}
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

function RegistrationDialog({ animal, onClose }: { animal: Animal; onClose: () => void }) {
  const born = animal.birthDate?.slice(0, 10) ?? '';
  const [sex, setSex] = useState(animal.sex);
  const [breed, setBreed] = useState(animal.breedCode ?? '');
  const [birth, setBirth] = useState(born);
  const [official, setOfficial] = useState('');
  const [reason, setReason] = useState('');
  const record = useFact('Cadastro corrigido', onClose);
  const number = official.replace(/\s/g, '');
  // Vai só o que mudou.
  const fields = {
    ...(sex !== animal.sex && { sex }),
    ...(breed && breed !== (animal.breedCode ?? '') && { breedCode: breed }),
    ...(birth && birth !== born && { birthDate: birth }),
    ...(number && { officialAnimalId: number }),
  };
  const badNumber = !!number && !/^076\d{12}$/.test(number);
  return (
    <FactDialog
      title="Corrigir cadastro"
      action="Corrigir cadastro"
      ready={Object.keys(fields).length > 0 && !!reason.trim() && !badNumber && birth <= today()}
      record={record}
      onClose={onClose}
      fact={() => ({
        eventType: 'CORRECT_REGISTRATION',
        animalId: animal.animalId,
        payload: { correctedFields: fields, reason: reason.trim() },
      })}
    >
      <Choice label="Sexo" value={sex} onChange={setSex} options={[{ value: 'F', label: 'Fêmea' }, { value: 'M', label: 'Macho' }]} />
      <Field label="Raça">
        <select value={breed} onChange={(event) => setBreed(event.target.value)}>
          {!animal.breedCode && <option value="">Não informada</option>}
          {animal.breedCode && !BREEDS[animal.breedCode] && <option value={animal.breedCode}>{animal.breedCode}</option>}
          {Object.entries(BREEDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </Field>
      <Field label="Data de nascimento">
        <input type="date" max={today()} value={birth} onChange={(event) => setBirth(event.target.value)} />
      </Field>
      {!animal.officialAnimalId && (
        <Field label="Número oficial" hint="Começa com 076, 15 números no total">
          <input className="mono" inputMode="numeric" value={official} onChange={(event) => setOfficial(event.target.value)} />
        </Field>
      )}
      <Field label="Motivo da correção">
        <input required maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      {badNumber && <Notice tone="warn">O número oficial começa com 076 e tem 15 números.</Notice>}
    </FactDialog>
  );
}

function DietDialog({ animal, title, onClose }: { animal: Animal; title: string; onClose: () => void }) {
  const [diet, setDiet] = useState('');
  const record = useFact('Dieta registrada', onClose);
  return (
    <FactDialog
      title={`Trocar dieta: ${title}`}
      action="Trocar dieta"
      ready={!!diet.trim()}
      record={record}
      onClose={onClose}
      fact={() => ({ eventType: 'DIET_CHANGE', animalId: animal.animalId, payload: { diet: diet.trim() } })}
    >
      {animal.diet && <Notice>Dieta de agora: {animal.diet}</Notice>}
      <Field label="Dieta nova" hint="Por exemplo: pasto e sal mineral">
        <input required maxLength={120} value={diet} onChange={(event) => setDiet(event.target.value)} />
      </Field>
    </FactDialog>
  );
}

const SCORES = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];

function ScoreDialog({ animal, title, onClose }: { animal: Animal; title: string; onClose: () => void }) {
  const [score, setScore] = useState('');
  const record = useFact('Escore anotado', onClose);
  return (
    <FactDialog
      title={`Escore corporal: ${title}`}
      action="Anotar escore"
      ready={!!score}
      record={record}
      onClose={onClose}
      fact={() => ({ eventType: 'BODY_SCORE', animalId: animal.animalId, payload: { score: Number(score) } })}
    >
      <Field label="Escore" hint="1 é muito magro, 5 é muito gordo">
        <select required value={score} onChange={(event) => setScore(event.target.value)}>
          <option value="">Escolha a nota</option>
          {SCORES.map((value) => <option key={value} value={value}>{number(value, value % 1 ? 1 : 0)}</option>)}
        </select>
      </Field>
    </FactDialog>
  );
}
