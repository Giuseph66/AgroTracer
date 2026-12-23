import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Baby, Flame, Heart, HeartPulse, Milk, Syringe } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { inHerd, onFarm } from '../lib/animals';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { words } from '../lib/find';
import { age, date, dateTime, farmInstant, farmMoment, NONE, number, occurredAt, plural, today } from '../lib/format';
import { usePageSearch } from '../lib/page-search';
import { BREEDS, HEAT_SIGNS, label, PREGNANCY_RESULTS } from '../lib/labels';
import { useAnimals, useList, usePaddocks } from '../lib/queries';
import { useTerm } from '../lib/settings';
import { recordFact, useRecord, type Fact } from '../lib/record';
import type { Animal } from '../lib/types';
import { uuidv7 } from '../lib/uuid';
import { mayWean, toWean } from '../lib/weaning';
import { AnimalPicker } from '../ui/animal-picker';
import { Badge, Button, Card, Choice, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast, type Tone } from '../ui/kit';
import { PickerField } from '../ui/picker';
import { DataTable } from '../ui/table';


type Situation = 'PREGNANT' | 'SERVED' | 'OPEN' | 'CALVED' | 'NONE';

type Heat = { eventId: string; occurredAt: string; sign: string | null; recordedBy: string };

type Female = {
  animalId: string;
  visualTagNumber: string | null;
  breedCode: string | null;
  birthDate: string | null;
  situation: Situation;
  since: string | null;
  expectedCalving: string | null;
  suggestedCalving: string | null;
  serviceDay: string | null;
  heats: Heat[];
  history: { eventId: string; type: string; day: string; result: string | null; expectedCalving: string | null; sire: string | null }[];
};

const SITUATIONS: Record<Situation, { name: string; tone: Tone }> = {
  PREGNANT: { name: 'Prenhe', tone: 'ok' },
  SERVED: { name: 'Coberta ou inseminada', tone: 'info' },
  OPEN: { name: 'Vazia', tone: 'warn' },
  CALVED: { name: 'Pariu', tone: 'tag' },
  NONE: { name: 'Sem registro', tone: 'plain' },
};
const ORDER = Object.keys(SITUATIONS) as Situation[];
const GESTATION_DAYS = 283;

type Kind = 'HEAT_OBSERVED' | 'BREEDING' | 'INSEMINATION' | 'PREGNANCY_CHECK' | 'CALVING';
type Open = { kind: Kind; animalId?: string } | { kind: 'history'; female: Female };

function useActions() {
  const { canRecord } = useAuth();
  // O parto grava três coisas; sem poder cadastrar a cria, ficaria pela metade.
  const calving = canRecord('CALVING') && canRecord('REGISTER_ANIMAL') && canRecord('OFFSPRING_LINK');
  return ([
    { kind: 'BREEDING', text: 'Registrar cobertura', icon: Heart, show: canRecord('BREEDING') },
    { kind: 'INSEMINATION', text: 'Registrar inseminação', icon: Syringe, show: canRecord('INSEMINATION') },
    { kind: 'PREGNANCY_CHECK', text: 'Registrar toque', icon: HeartPulse, show: canRecord('PREGNANCY_CHECK') },
    { kind: 'CALVING', text: 'Registrar parto', icon: Baby, show: calving },
    { kind: 'HEAT_OBSERVED', text: 'Registrar cio', icon: Flame, show: canRecord('HEAT_OBSERVED') },
  ] as const).filter((action) => action.show);
}

export function ReproductionPage() {
  const query = useList<Female[]>(['reproduction'], '/reproduction');
  const actions = useActions();
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      <PageHead
        title="Reprodução"
        actions={actions.length > 0 && actions.map((action, index) => (
          <Button key={action.kind} variant={index === 0 ? 'primary' : undefined} icon={action.icon} onClick={() => setOpen({ kind: action.kind })}>
            {action.text}
          </Button>
        ))}
      >
        Como está cada fêmea da fazenda, pelo que já foi anotado.
      </PageHead>
      <div className="stack">
        <Card flush>
          <Loaded query={query}>
            {(females) => females.length === 0
              ? <Empty title="Nenhuma fêmea no rebanho" action={<Link className="btn" to="/rebanho">Ver animais</Link>}>Cadastre as fêmeas para acompanhar a reprodução.</Empty>
              : <Females females={females} onOpen={(female) => setOpen({ kind: 'history', female })} />}
          </Loaded>
        </Card>
        {query.data && <RecentHeats females={query.data} />}
        <Weaning />
      </div>
      {open?.kind === 'HEAT_OBSERVED' && <HeatDialog animalId={open.animalId} onClose={close} />}
      {open?.kind === 'history' && <History female={open.female} onClose={close} onRegister={(kind) => setOpen({ kind, animalId: open.female.animalId })} />}
      {(open?.kind === 'BREEDING' || open?.kind === 'INSEMINATION') && <ServiceDialog kind={open.kind} animalId={open.animalId} onClose={close} />}
      {open?.kind === 'PREGNANCY_CHECK' && <CheckDialog animalId={open.animalId} females={query.data ?? []} onClose={close} />}
      {open?.kind === 'CALVING' && <CalvingDialog animalId={open.animalId} onClose={close} />}
    </>
  );
}

function detail(female: Female): string {
  if (female.situation === 'NONE') return '';
  if (female.situation === 'PREGNANT') return `Toque em ${date(female.since)}`;
  if (female.situation === 'OPEN') return `Toque em ${date(female.since)}`;
  return `Em ${date(female.since)}`;
}

function Due({ female }: { female: Female }) {
  if (female.expectedCalving) return <>{date(female.expectedCalving)}</>;
  if (female.suggestedCalving) {
    return <>{date(female.suggestedCalving)}<div className="soft small">estimado pela cobertura</div></>;
  }
  return <>{NONE}</>;
}

function Females({ females, onOpen }: { females: Female[]; onOpen: (female: Female) => void }) {
  const [situation, setSituation] = useState<Situation | ''>('');
  const chosen = useMemo(() => females.filter((female) => !situation || female.situation === situation), [females, situation]);
  const text = useCallback((female: Female) => words(
    female.visualTagNumber, female.breedCode && label(BREEDS, female.breedCode), SITUATIONS[female.situation].name,
    female.since && date(female.since), female.expectedCalving && date(female.expectedCalving),
    female.suggestedCalving && date(female.suggestedCalving), ...female.history.map((row) => row.sire),
  ), []);
  const { rows, query, clear } = usePageSearch(chosen, text);
  return (
    <>
      <div className="stats" style={{ borderBottom: '1px solid var(--line)' }}>
        {ORDER.map((id) => (
          <div key={id} className="stat">
            <span>{SITUATIONS[id].name}</span>
            <strong>{number(females.filter((female) => female.situation === id).length)}</strong>
          </div>
        ))}
      </div>
      <div className="filters">
        <Field label="Situação">
          <select value={situation} onChange={(event) => setSituation(event.target.value as Situation | '')}>
            <option value="">Todas</option>
            {ORDER.map((id) => <option key={id} value={id}>{SITUATIONS[id].name}</option>)}
          </select>
        </Field>
      </div>
      {rows.length === 0
        ? <Empty title={query ? `Nenhuma fêmea com “${query}”` : 'Nenhuma fêmea com esse filtro'} action={<Button onClick={() => { clear(); setSituation(''); }}>{query ? 'Limpar busca e filtros' : 'Limpar filtros'}</Button>} />
        : (
          <div><DataTable
            rows={rows}
            rowKey={(female) => female.animalId}
            onOpen={onOpen}
            searchable={false}
            noun={['fêmea', 'fêmeas']}
            columns={[
              { id: 'tag', label: 'Brinco', sort: (female) => female.visualTagNumber, render: (female) => <EarTag number={female.visualTagNumber} size={40} /> },
              {
                id: 'situation',
                label: 'Situação',
                sort: (female) => ORDER.indexOf(female.situation),
                render: (female) => (
                  <>
                    <Badge tone={SITUATIONS[female.situation].tone}>{SITUATIONS[female.situation].name}</Badge>
                    <div className="soft small">{detail(female)}</div>
                  </>
                ),
              },
              { id: 'due', label: 'Parto previsto', sort: (female) => female.expectedCalving ?? female.suggestedCalving, render: (female) => <Due female={female} /> },
              {
                id: 'animal',
                label: 'Animal',
                render: (female) => [female.breedCode && label(BREEDS, female.breedCode), female.birthDate && age(female.birthDate)].filter(Boolean).join(', ') || NONE,
              },
            ]}
          /></div>
        )}
    </>
  );
}

/** Os cios anotados nas fêmeas da fazenda, do mais novo para o mais antigo. */
function RecentHeats({ females }: { females: Female[] }) {
  const rows = females.flatMap((female) => female.heats.map((heat) => ({ ...heat, tag: female.visualTagNumber })))
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  const sign = (value: string | null) => (value ? label(HEAT_SIGNS, value) : NONE);
  return (
    <Card title="Cios anotados" flush>
      {rows.length === 0
        ? <Empty title="Nenhum cio anotado">Anote aqui ou no celular a vaca vista no cio.</Empty>
        : (
          <DataTable
            rows={rows}
            rowKey={(row) => row.eventId}
            noun={['cio', 'cios']}
            columns={[
              { id: 'tag', label: 'Brinco', sort: (row) => row.tag, search: (row) => row.tag ?? '', render: (row) => <EarTag number={row.tag} size={40} /> },
              { id: 'when', label: 'Quando', sort: (row) => row.occurredAt, render: (row) => dateTime(row.occurredAt) },
              { id: 'sign', label: 'Sinal visto', sort: (row) => sign(row.sign), render: (row) => sign(row.sign) },
              { id: 'who', label: 'Quem', sort: (row) => row.recordedBy, render: (row) => row.recordedBy },
            ]}
          />
        )}
    </Card>
  );
}

/** Bezerros que já passaram da idade escolhida pela fazenda e não têm desmame anotado. */
function Weaning() {
  const { canRecord } = useAuth();
  const animals = useAnimals();
  const months = useTerm('alerts.weaningMonths', 8);
  const [weaning, setWeaning] = useState(false);
  return (
    <Card
      title="Passaram da idade do desmame"
      action={canRecord('WEANING') ? <Button small icon={Milk} onClick={() => setWeaning(true)}>Registrar desmame</Button> : undefined}
      flush
    >
      <Loaded query={animals}>
        {(herd) => {
          const { due, undated } = toWean(herd, months);
          return (
            <>
              <p className="card-body soft">
                Bezerros daqui com {months} meses ou mais e sem desmame anotado.
                {undated > 0 && ` ${plural(undated, 'animal está sem data de nascimento e fica', 'animais estão sem data de nascimento e ficam')} fora da conta.`}
              </p>
              {due.length === 0
                ? <Empty title="Nenhum bezerro atrasado" />
                : (
                  <DataTable
                    rows={due}
                    rowKey={(animal) => animal.animalId}
                    noun={['bezerro', 'bezerros']}
                    columns={[
                      { id: 'tag', label: 'Brinco', sort: (animal) => animal.visualTagNumber, search: (animal) => animal.visualTagNumber ?? '', render: (animal) => <Link to={`/rebanho/${animal.animalId}`}><EarTag number={animal.visualTagNumber} size={40} /></Link> },
                      { id: 'sex', label: 'Sexo', render: (animal) => (animal.sex === 'F' ? 'Fêmea' : 'Macho') },
                      { id: 'age', label: 'Idade', sort: (animal) => animal.birthDate, render: (animal) => age(animal.birthDate) },
                    ]}
                  />
                )}
            </>
          );
        }}
      </Loaded>
      {weaning && animals.data && <WeaningDialog animals={animals.data} due={toWean(animals.data, months).due} onClose={() => setWeaning(false)} />}
    </Card>
  );
}

function WeaningDialog({ animals, due, onClose }: { animals: Animal[]; due: Animal[]; onClose: () => void }) {
  const toast = useToast();
  const paddocks = usePaddocks();
  const record = useRecord();
  const [selected, setSelected] = useState(() => new Set<string>());
  const [paddockId, setPaddockId] = useState('');
  const { canRecord } = useAuth();
  const moves = canRecord('PADDOCK_CHANGE') && !!paddocks.data?.length;
  const [day, setDay] = useState(today);
  const [problem, setProblem] = useState('');
  // Só quem ainda pode ser bezerro: adulto na lista só atrapalharia a escolha.
  const calves = animals.filter((animal) => onFarm(animal) && mayWean(animal));

  const submit = () => {
    if (record.isPending) return;
    const chosen = calves.filter((animal) => selected.has(animal.animalId));
    setProblem(chosen.length ? '' : 'Escolha ao menos um bezerro.');
    if (!chosen.length) return;
    const when = occurredAt(day);
    const facts: Fact[] = chosen.flatMap((animal) => [
      { eventType: 'WEANING', animalId: animal.animalId, occurredAt: when, payload: {} },
      ...(paddockId && animal.paddockId !== paddockId
        ? [{ eventType: 'PADDOCK_CHANGE', animalId: animal.animalId, occurredAt: when, payload: { paddockId } }]
        : []),
    ]);
    record.mutate(facts, {
      onSuccess: ({ refused }) => {
        if (refused.length === 0) {
          toast(`Desmame anotado em ${plural(chosen.length, 'animal', 'animais')}`);
          onClose();
          return;
        }
        const failed = refused.filter((item) => item.fact.eventType === 'WEANING');
        const stayed = refused.length - failed.length;
        setSelected(new Set(failed.map((item) => item.fact.animalId!)));
        setProblem([
          `${number(chosen.length - failed.length)} de ${number(chosen.length)} desmames anotados.`,
          stayed > 0 ? `O pasto não mudou em ${plural(stayed, 'animal', 'animais')}: mude em Pastos.` : '',
          refused[0]!.message,
        ].filter(Boolean).join(' '));
      },
    });
  };

  return (
    <Dialog title="Registrar desmame" wide onClose={onClose} onSubmit={submit} footer={footer('Registrar desmame', record.isPending, onClose)}>
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <DayField title="Dia do desmame" value={day} onChange={setDay} />
        {moves && (
          <PickerField
            label="Pasto novo (opcional)" value={paddockId} onChange={setPaddockId}
            options={[{ value: '', label: 'Ficam onde estão' }, ...paddocks.data!.map((paddock) => ({ value: paddock.id, label: paddock.name }))]}
          />
        )}
        {due.length > 0 && (
          <div className="row"><Button small onClick={() => setSelected(new Set(due.map((animal) => animal.animalId)))}>Marcar os atrasados</Button></div>
        )}
        <div onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault(); }}>
          {calves.length === 0
            ? <Empty title="Nenhum animal sem desmame na fazenda" />
            : <AnimalPicker animals={calves} paddocks={paddocks.data ?? []} selected={selected} onChange={setSelected} />}
        </div>
        <p className="soft small">O peso se anota como sempre, na ficha de cada animal.</p>
      </div>
    </Dialog>
  );
}

function HeatDialog({ animalId, onClose }: { animalId?: string; onClose: () => void }) {
  const toast = useToast();
  const animals = useAnimals();
  const record = useRecord(() => {
    toast('Cio anotado');
    onClose();
  });
  const [cow, setCow] = useState(animalId ?? '');
  const [when, setWhen] = useState(farmMoment);
  const [sign, setSign] = useState('');
  const [problem, setProblem] = useState('');

  const submit = () => {
    if (record.isPending) return;
    const wrong = !cow ? 'Escolha a fêmea.' : !when || when > farmMoment() ? 'Escolha o dia e a hora, até agora.' : '';
    setProblem(wrong);
    if (wrong) return;
    record.mutate({
      eventType: 'HEAT_OBSERVED',
      animalId: cow,
      occurredAt: farmInstant(when),
      payload: sign ? { sign } : {},
    });
  };

  return (
    <Dialog title="Registrar cio" onClose={onClose} onSubmit={submit} footer={footer('Registrar cio', record.isPending, onClose)}>
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <PickerField
          label="Fêmea" value={cow} onChange={setCow}
          options={[{ value: '', label: 'Escolha a fêmea' }, ...cows(animals.data ?? []).map((animal) => ({ value: animal.animalId, label: nameOf(animal) }))]}
        />
        <Field label="Dia e hora em que viu">
          <input type="datetime-local" required max={farmMoment()} value={when} onChange={(event) => setWhen(event.target.value)} />
        </Field>
        <PickerField
          label="Sinal visto (opcional)" value={sign} onChange={setSign}
          options={[{ value: '', label: 'Não informar' }, ...Object.entries(HEAT_SIGNS).map(([value, text]) => ({ value, label: text }))]}
        />
      </div>
    </Dialog>
  );
}

const NAMES: Record<string, string> = { BREEDING: 'Cobertura', INSEMINATION: 'Inseminação', PREGNANCY_CHECK: 'Toque', CALVING: 'Parto' };

function entry(row: Female['history'][number]): string {
  if (row.type === 'BREEDING') return row.sire ? `Touro ${row.sire}` : '';
  if (row.type === 'INSEMINATION') return row.sire ? `Sêmen ${row.sire}` : '';
  if (row.type !== 'PREGNANCY_CHECK') return '';
  return [label(PREGNANCY_RESULTS, row.result), row.expectedCalving && `parto previsto ${date(row.expectedCalving)}`].filter(Boolean).join(', ');
}

function History({ female, onClose, onRegister }: { female: Female; onClose: () => void; onRegister: (kind: Kind) => void }) {
  const actions = useActions();
  return (
    <Dialog title={female.visualTagNumber ? `Fêmea ${female.visualTagNumber}` : 'Fêmea sem brinco'} onClose={onClose}>
      <div className="form" style={{ paddingBottom: 14 }}>
        {actions.length > 0 && (
          <div className="row">
            {actions.map((action) => <Button key={action.kind} small icon={action.icon} onClick={() => onRegister(action.kind)}>{action.text}</Button>)}
          </div>
        )}
        {female.heats.length > 0 && (
          <div>
            <h3>Cio</h3>
            {female.heats.map((heat) => (
              <div key={heat.eventId} style={{ padding: '9px 0', borderTop: '1px solid var(--line)' }}>
                <strong>{dateTime(heat.occurredAt)}</strong> <span className="soft">{heat.sign ? label(HEAT_SIGNS, heat.sign) : ''}</span>
              </div>
            ))}
          </div>
        )}
        {female.history.length === 0
          ? <p className="soft">Nada anotado ainda sobre cobertura, toque ou parto.</p>
          : (
            <div>
              {female.history.map((row) => (
                <div key={row.eventId} style={{ padding: '9px 0', borderTop: '1px solid var(--line)' }}>
                  <strong>{NAMES[row.type] ?? row.type}</strong> <span className="soft">{date(row.day)}</span>
                  {entry(row) && <div>{entry(row)}</div>}
                </div>
              ))}
            </div>
          )}
        <Link to={`/rebanho/${female.animalId}`}>Abrir a ficha do animal</Link>
      </div>
    </Dialog>
  );
}

const nameOf = (animal: Animal) => animal.visualTagNumber
  ? `Brinco ${animal.visualTagNumber}`
  : animal.rfidCode ? `Sem brinco, chip ${animal.rfidCode}` : 'Sem brinco';

const cows = (animals: Animal[]) => animals.filter((animal) => animal.sex === 'F' && onFarm(animal));

function AnimalSelect({ title, empty, animals, value, onChange }: {
  title: string;
  empty: string;
  animals: Animal[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <Field label={title}>
      <select required value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{empty}</option>
        {animals.map((animal) => <option key={animal.animalId} value={animal.animalId}>{nameOf(animal)}</option>)}
      </select>
    </Field>
  );
}

function DayField({ title = 'Dia', value, onChange }: { title?: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field label={title}>
      <input type="date" required max={today()} value={value} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );
}

function footer(action: string, busy: boolean, onClose: () => void) {
  return (
    <>
      <Button onClick={onClose} disabled={busy}>Cancelar</Button>
      <Button type="submit" variant="primary" busy={busy}>{action}</Button>
    </>
  );
}

function ServiceDialog({ kind, animalId, onClose }: { kind: 'BREEDING' | 'INSEMINATION'; animalId?: string; onClose: () => void }) {
  const toast = useToast();
  const animals = useAnimals();
  const paddocks = usePaddocks();
  const record = useRecord();
  const breeding = kind === 'BREEDING';
  const [selected, setSelected] = useState(() => new Set(animalId ? [animalId] : []));
  const [day, setDay] = useState(today);
  const [origin, setOrigin] = useState<'herd' | 'out' | ''>('');
  const [bull, setBull] = useState('');
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const title = breeding ? 'Registrar cobertura' : 'Registrar inseminação';
  const bulls = (animals.data ?? []).filter((animal) => animal.sex === 'M' && inHerd(animal));

  const submit = () => {
    if (record.isPending) return;
    const chosen = cows(animals.data ?? []).filter((animal) => selected.has(animal.animalId));
    const sire = breeding && origin === 'herd' ? bull : text.trim();
    const missing = chosen.length === 0 ? 'Escolha ao menos uma fêmea.'
      : breeding && !origin ? 'Diga de onde é o touro.'
      : !sire ? (breeding ? 'Informe o touro.' : 'Informe o sêmen usado.')
      : '';
    setProblem(missing);
    if (missing) return;
    const payload = !breeding ? { semenRef: sire } : origin === 'herd' ? { sireAnimalId: sire } : { sireRef: sire };
    const when = occurredAt(day);
    const facts: Fact[] = chosen.map((animal) => ({ eventType: kind, animalId: animal.animalId, occurredAt: when, payload }));
    record.mutate(facts, {
      onSuccess: ({ total, refused }) => {
        if (refused.length === 0) {
          toast(`${breeding ? 'Cobertura registrada' : 'Inseminação registrada'} em ${plural(total, 'fêmea', 'fêmeas')}`);
          onClose();
          return;
        }
        setSelected(new Set(refused.map((item) => item.fact.animalId!)));
        setProblem(`${number(total - refused.length)} de ${number(total)} registradas. ${refused[0]!.message} Só as recusadas continuam marcadas.`);
      },
    });
  };

  return (
    <Dialog title={title} wide onClose={onClose} onSubmit={submit} footer={footer(title, record.isPending, onClose)}>
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <div className="form-row">
          <DayField value={day} onChange={setDay} />
          {!breeding && (
            <Field label="Sêmen usado" hint="Touro, raça ou código da palheta">
              <input maxLength={80} value={text} onChange={(event) => setText(event.target.value)} />
            </Field>
          )}
        </div>
        {breeding && (
          <Choice label="Touro" value={origin} onChange={setOrigin} options={[{ value: 'herd', label: 'Da fazenda' }, { value: 'out', label: 'De fora' }]} />
        )}
        {breeding && origin === 'herd' && (bulls.length
          ? <AnimalSelect title="Qual touro" empty="Escolha o touro" animals={bulls} value={bull} onChange={setBull} />
          : <Notice>Nenhum macho no rebanho. Escolha “De fora” e escreva o touro.</Notice>)}
        {breeding && origin === 'out' && (
          <Field label="Nome ou número do touro">
            <input maxLength={80} value={text} onChange={(event) => setText(event.target.value)} />
          </Field>
        )}
        <div onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault(); }}>
          <Loaded query={animals}>
            {(herd) => cows(herd).length === 0
              ? <Empty title="Nenhuma fêmea na fazenda">Cadastre as fêmeas antes de registrar.</Empty>
              : <AnimalPicker animals={cows(herd)} paddocks={paddocks.data ?? []} selected={selected} onChange={setSelected} />}
          </Loaded>
        </div>
      </div>
    </Dialog>
  );
}

const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function CheckDialog({ animalId, females, onClose }: { animalId?: string; females: Female[]; onClose: () => void }) {
  const toast = useToast();
  const animals = useAnimals();
  const record = useRecord(() => {
    toast('Toque registrado');
    onClose();
  });
  const [cow, setCow] = useState(animalId ?? '');
  const [day, setDay] = useState(today);
  const [result, setResult] = useState('');
  const [due, setDue] = useState('');
  const [problem, setProblem] = useState('');
  const serviceDay = females.find((female) => female.animalId === cow)?.serviceDay;
  const suggestion = serviceDay ? addDays(serviceDay, GESTATION_DAYS) : null;

  const submit = () => {
    if (record.isPending) return;
    const missing = !cow ? 'Escolha a fêmea.' : !result ? 'Marque o resultado do toque.' : '';
    setProblem(missing);
    if (missing) return;
    record.mutate({
      eventType: 'PREGNANCY_CHECK',
      animalId: cow,
      occurredAt: occurredAt(day),
      payload: { result, ...(result === 'PREGNANT' && due && { expectedCalving: due }) },
    });
  };

  return (
    <Dialog title="Registrar toque" onClose={onClose} onSubmit={submit} footer={footer('Registrar toque', record.isPending, onClose)}>
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <AnimalSelect title="Fêmea" empty="Escolha a fêmea" animals={cows(animals.data ?? [])} value={cow} onChange={(id) => { setCow(id); setDue(''); }} />
        <DayField title="Dia do toque" value={day} onChange={setDay} />
        <Choice label="Resultado" value={result} onChange={setResult} options={Object.entries(PREGNANCY_RESULTS).map(([value, text]) => ({ value, label: text }))} />
        {result === 'PREGNANT' && (
          <>
            <Field label="Parto previsto" hint="Opcional">
              <input type="date" value={due} onChange={(event) => setDue(event.target.value)} />
            </Field>
            {suggestion && suggestion !== due && (
              <Notice>
                Pela cobertura de {date(serviceDay)}, o parto seria por volta de {date(suggestion)}.
                <div style={{ marginTop: 8 }}><Button small onClick={() => setDue(suggestion)}>Usar essa data</Button></div>
              </Notice>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

/**
 * Parto: grava o parto na mãe, cadastra a cria e liga as duas, nesta ordem.
 * Para no primeiro erro; tentar de novo reusa os ids, então nada se repete.
 */
function CalvingDialog({ animalId, onClose }: { animalId?: string; onClose: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const animals = useAnimals();
  const [calfId] = useState(uuidv7);
  const eventIds = useRef([uuidv7(), uuidv7(), uuidv7()]);
  const [done, setDone] = useState(0);
  const [dam, setDam] = useState(animalId ?? '');
  const [day, setDay] = useState(today);
  const [tag, setTag] = useState('');
  const [sex, setSex] = useState<'F' | 'M' | ''>('');
  const [breed, setBreed] = useState('');
  const { allows } = useAuth();
  const [chip, setChip] = useState('');
  const [chip2, setChip2] = useState('');
  const [problem, setProblem] = useState('');

  const save = useMutation({
    mutationFn: async (facts: Fact[]) => {
      for (let step = done; step < facts.length; step++) {
        try {
          await recordFact(facts[step]!, eventIds.current[step]);
        } catch (error) {
          // O id recusado fica preso à recusa; só esse passo ganha outro.
          if (error instanceof ApiError && error.status === 422) eventIds.current[step] = uuidv7();
          throw error;
        }
        setDone(step + 1);
      }
    },
    onSuccess: () => {
      toast('Parto registrado e cria cadastrada');
      onClose();
    },
    onSettled: () => void client.invalidateQueries(),
  });
  // Sem resposta, o que foi enviado pode ter entrado: o reenvio tem de ser idêntico.
  const interrupted = save.error instanceof ApiError && (save.error.status === 0 || save.error.status >= 429);

  const number1 = tag.trim();
  const rfid = chip.replace(/\s/g, '');
  const rfid2 = chip2.replace(/\s/g, '').toUpperCase();
  const others = (animals.data ?? []).filter((animal) => animal.animalId !== calfId);
  const chipUsed = (code: string) => !!code && others.some((animal) => animal.rfidCode === code || animal.secondaryRfidCode === code);
  const repeated = !!number1 && others.some((animal) => inHerd(animal) && animal.visualTagNumber?.toLowerCase() === number1.toLowerCase());

  const submit = () => {
    if (save.isPending) return;
    if (interrupted && save.variables) {
      save.mutate(save.variables);
      return;
    }
    const invalid = !dam ? 'Escolha a mãe.'
      : !number1 ? 'Informe o número do brinco da cria.'
      : !sex ? 'Escolha o sexo da cria.'
      : rfid && !/^\d{15}$/.test(rfid) ? 'O chip tem exatamente 15 números.'
      : rfid2 && !/^[0-9A-Z]{8,24}$/.test(rfid2) ? 'O segundo chip tem de 8 a 24 letras e números.'
      : rfid2 && rfid2 === rfid ? 'O segundo chip não pode ser igual ao primeiro.'
      : chipUsed(rfid) || chipUsed(rfid2) ? 'Esse chip já está em outro animal. Confira o número.'
      : '';
    setProblem(invalid);
    save.reset();
    if (invalid) return;
    const when = occurredAt(day);
    save.mutate([
      { eventType: 'CALVING', animalId: dam, occurredAt: when, payload: { calfAnimalId: calfId } },
      {
        eventType: 'REGISTER_ANIMAL',
        animalId: calfId,
        occurredAt: when,
        payload: {
          speciesCode: 'BOVINE',
          sex,
          birthType: 'BORN_ON_PROPERTY',
          birthDate: day,
          damId: dam,
          ...(breed && { breedCode: breed }),
          initialIdentifiers: [
            { type: 'VISUAL', visualTagNumber: number1 },
            ...(rfid ? [{ type: 'RFID', rfidCode: rfid }] : []),
            ...(rfid2 ? [{ type: 'RFID_SECONDARY', rfidCode: rfid2 }] : []),
          ],
        },
      },
      { eventType: 'OFFSPRING_LINK', animalId: calfId, occurredAt: when, payload: { damId: dam } },
    ]);
  };

  // Fechar no meio perderia os ids e o parto seria gravado de novo.
  return (
    <Dialog title="Registrar parto" onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={footer('Registrar parto', save.isPending, onClose)}>
      <div className="form">
        {save.error ? <Notice tone="warn">{messageOf(save.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        {done > 0 && !save.isPending && (
          <Notice>
            {done === 1 ? 'O parto já foi gravado. Falta cadastrar a cria.' : 'O parto e a cria já foram gravados. Falta ligar a cria à mãe.'}
            {' '}Toque em Registrar parto de novo antes de fechar. Nada é gravado duas vezes.
          </Notice>
        )}
        <fieldset className="form" disabled={save.isPending || interrupted || done > 0} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <AnimalSelect title="Mãe" empty="Escolha a mãe" animals={cows(animals.data ?? [])} value={dam} onChange={setDam} />
          <DayField title="Dia do parto" value={day} onChange={setDay} />
        </fieldset>
        <fieldset className="form" disabled={save.isPending || interrupted || done > 1} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <h3>A cria</h3>
          <Field label="Número do brinco">
            <input maxLength={30} value={tag} onChange={(event) => setTag(event.target.value)} />
          </Field>
          {repeated && done < 2 && <Notice tone="warn">Já existe um animal no rebanho com o brinco {number1}. Confira antes de registrar.</Notice>}
          <Choice label="Sexo" value={sex} onChange={setSex} options={[{ value: 'F', label: 'Fêmea' }, { value: 'M', label: 'Macho' }]} />
          <Field label="Raça" hint="Opcional">
            <select value={breed} onChange={(event) => setBreed(event.target.value)}>
              <option value="">Não informar</option>
              {Object.entries(BREEDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
          {allows('CHIP') && (<>
            <Field label="Número do chip" hint="Opcional, 15 números">
              <input className="mono" inputMode="numeric" value={chip} onChange={(event) => setChip(event.target.value)} />
            </Field>
            <Field label="Segundo chip" hint="Só se o brinco tiver dois">
              <input className="mono" maxLength={30} value={chip2} onChange={(event) => setChip2(event.target.value)} />
            </Field>
          </>)}
        </fieldset>
      </div>
    </Dialog>
  );
}
