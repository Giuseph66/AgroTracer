import { Boxes, Drumstick, Printer, QrCode as QrIcon, Scale } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { date, kg, NONE, number, occurredAt, plural, today } from '../lib/format';
import { BREEDS, label, PURPOSES } from '../lib/labels';
import { useList } from '../lib/queries';
import { useRecord, type Fact } from '../lib/record';
import { uuidv7 } from '../lib/uuid';
import { DocumentField } from '../ui/documents';
import { Badge, Button, Card, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { QrCode } from '../ui/qr';
import { DataTable } from '../ui/table';

import './slaughter.css';

type AnimalRow = { animalId: string; visualTagNumber: string | null; sex: 'M' | 'F'; breedCode: string | null };
type Waiting = AnimalRow & {
  partnerName: string | null;
  purpose: string;
  arrivedOn: string | null;
  atPlant: boolean;
  quarantined: boolean;
  inWithdrawal: boolean;
};
type Slaughtered = AnimalRow & {
  slaughterDate: string;
  lastWeightKg: number | null;
  lastWeightOn: string | null;
  carcassId: string | null;
  carcassWeightKg: number | null;
  typification: string | null;
};
type Carcass = { id: string; visualTagNumber: string | null; weightKg: number; group: string; groupInputKg: number; groupOutputKg: number };
type Lot = {
  publicCode: string;
  lotId: string;
  cutName: string;
  outputWeightKg: number;
  packagingDate: string;
  expiryDate: string | null;
  plantName: string | null;
  carcassIds: string[];
};
type Overview = { waiting: Waiting[]; slaughtered: Slaughtered[]; carcasses: Carcass[]; cutLots: Lot[] };

const animalText = (animal: AnimalRow) =>
  [animal.sex === 'F' ? 'Fêmea' : 'Macho', animal.breedCode && label(BREEDS, animal.breedCode)].filter(Boolean).join(', ');
const where = (animal: Waiting) => animal.atPlant
  ? 'Chegou nesta planta'
  : `${animal.partnerName} (${label(PURPOSES, animal.purpose).toLowerCase()})`;
const tagCell = (animal: AnimalRow) => (
  <Link to={`/rebanho/${animal.animalId}`} aria-label={`Abrir ficha do brinco ${animal.visualTagNumber ?? 'sem número'}`}>
    <EarTag number={animal.visualTagNumber} size={38} />
  </Link>
);
const weight = (value: number) => kg(value, value % 1 ? 1 : 0);

type Open = { kind: 'slaughter' | 'lot' } | { kind: 'carcass'; animal: Slaughtered } | { kind: 'label'; lot: Lot };

export function SlaughterPage() {
  const { canRecord } = useAuth();
  const query = useList<Overview>(['slaughter'], '/slaughter');
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const data = query.data;
  const free = data?.carcasses.some((carcass) => carcass.groupInputKg - carcass.groupOutputKg > 0);

  return (
    <>
      <PageHead
        title="Abate"
        actions={data && data.waiting.length > 0 && canRecord('SLAUGHTER') && (
          <Button variant="primary" icon={Drumstick} onClick={() => setOpen({ kind: 'slaughter' })}>Registrar abate</Button>
        )}
      >
        Informe o abate e a carcaça do gado que foi entregue.
      </PageHead>
      <Loaded query={query}>
        {({ waiting, slaughtered, carcasses, cutLots }) => (
          <div className="stack">
            <Card title="Esperando informação de abate" flush>
              {waiting.length === 0
                ? <Empty title="Nenhum animal esperando">O animal aparece aqui quando o embarque dele é recebido pelo frigorífico.</Empty>
                : (
                  <div className="slaughter-list slaughter-waiting"><DataTable
                    rows={waiting}
                    rowKey={(animal) => animal.animalId}
                    noun={['animal', 'animais']}
                    columns={[
                      { id: 'tag', label: 'Brinco', sort: (a) => a.visualTagNumber, render: tagCell },
                      { id: 'where', label: 'Onde está', render: (a) => <>{where(a)}<div className="soft small">{animalText(a)}</div></> },
                      {
                        id: 'since',
                        label: 'Chegou em',
                        sort: (a) => a.arrivedOn,
                        render: (a) => (
                          <>
                            {date(a.arrivedOn)}
                            {(a.quarantined || a.inWithdrawal) && <div><Badge tone="warn">{a.quarantined ? 'Em quarentena' : 'Em carência'}</Badge></div>}
                          </>
                        ),
                      },
                    ]}
                  /></div>
                )}
            </Card>

            <Card title="Animais abatidos" flush>
              {slaughtered.length === 0
                ? <Empty title="Nenhum abate informado">Depois de registrar o abate, o animal aparece aqui para receber o peso da carcaça.</Empty>
                : (
                  <div className="slaughter-list slaughter-done"><DataTable
                    rows={slaughtered}
                    rowKey={(animal) => animal.animalId}
                    noun={['animal', 'animais']}
                    columns={[
                      { id: 'tag', label: 'Brinco', sort: (a) => a.visualTagNumber, render: tagCell },
                      { id: 'day', label: 'Abate', sort: (a) => a.slaughterDate, render: (a) => <>{date(a.slaughterDate)}<div className="soft small">{animalText(a)}</div></> },
                      {
                        id: 'carcass',
                        label: 'Carcaça',
                        render: (a) => a.carcassWeightKg !== null
                          ? <>{weight(a.carcassWeightKg)}{a.typification && <div className="soft small">{a.typification}</div>}</>
                          : canRecord('CARCASS_CREATED')
                            ? <Button small icon={Scale} onClick={() => setOpen({ kind: 'carcass', animal: a })}>Informar carcaça</Button>
                            : <span className="soft">Não informada</span>,
                      },
                      {
                        id: 'yield',
                        label: 'Rendimento',
                        numeric: true,
                        // Só com os dois pesos: nada é estimado.
                        render: (a) => a.carcassWeightKg !== null && a.lastWeightKg
                          ? <>{number((a.carcassWeightKg / a.lastWeightKg) * 100, 1)}%<div className="soft small">vivo {weight(a.lastWeightKg)} em {date(a.lastWeightOn)}</div></>
                          : NONE,
                      },
                    ]}
                  /></div>
                )}
            </Card>

            {(canRecord('CUT_LOT_CREATED') || cutLots.length > 0) && (
              <Card
                title="Lotes de cortes"
                flush
                action={canRecord('CUT_LOT_CREATED') && free && <Button icon={Boxes} onClick={() => setOpen({ kind: 'lot' })}>Montar lote de cortes</Button>}
              >
                {cutLots.length === 0
                  ? <Empty title="Nenhum lote montado">{carcasses.length === 0 ? 'Informe a carcaça de um animal para montar o primeiro lote.' : 'Monte o primeiro lote para gerar o código da embalagem.'}</Empty>
                  : (
                    <div className="slaughter-list slaughter-lots"><DataTable
                      rows={cutLots}
                      rowKey={(lot) => lot.lotId}
                      noun={['lote', 'lotes']}
                      columns={[
                        {
                          id: 'cut',
                          label: 'Corte',
                          render: (lot) => (
                            <>
                              <strong>{lot.cutName}</strong>
                              <div className="soft small">{plural(lot.carcassIds.length, 'carcaça', 'carcaças')}</div>
                            </>
                          ),
                        },
                        { id: 'weight', label: 'Peso', numeric: true, render: (lot) => weight(lot.outputWeightKg) },
                        { id: 'packed', label: 'Embalado', sort: (lot) => lot.packagingDate, render: (lot) => date(lot.packagingDate) },
                        { id: 'label', label: 'Etiqueta', render: (lot) => <Button small icon={QrIcon} onClick={() => setOpen({ kind: 'label', lot })}>Ver etiqueta</Button> },
                      ]}
                    /></div>
                  )}
              </Card>
            )}
          </div>
        )}
      </Loaded>
      {open?.kind === 'slaughter' && data && <SlaughterDialog waiting={data.waiting} onClose={close} />}
      {open?.kind === 'carcass' && <CarcassDialog animal={open.animal} onClose={close} />}
      {open?.kind === 'lot' && data && <LotDialog carcasses={data.carcasses} onClose={close} />}
      {open?.kind === 'label' && <LabelDialog lot={open.lot} onClose={close} />}
    </>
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

function Pick({ title, items, selected, onChange }: {
  title: string;
  items: { id: string; tag: string | null; main: string; note: ReactNode }[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  };
  const all = items.every((item) => selected.has(item.id));
  return (
    <div className="field">
      <span>{title} ({plural(selected.size, 'escolhido', 'escolhidos')})</span>
      <div className="slaughter-pick">
        {items.map((item) => (
          <label key={item.id}>
            <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
            <EarTag number={item.tag} size={34} />
            <div>{item.main}<small>{item.note}</small></div>
          </label>
        ))}
      </div>
      {items.length > 1 && (
        <div className="row">
          <Button small onClick={() => onChange(new Set(all ? [] : items.map((item) => item.id)))}>{all ? 'Desmarcar todos' : 'Marcar todos'}</Button>
        </div>
      )}
    </div>
  );
}

function SlaughterDialog({ waiting, onClose }: { waiting: Waiting[]; onClose: () => void }) {
  const toast = useToast();
  const record = useRecord();
  const [selected, setSelected] = useState(() => new Set(waiting.length === 1 ? [waiting[0]!.animalId] : []));
  const [day, setDay] = useState(today);
  const [inspection, setInspection] = useState('');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [problem, setProblem] = useState('');

  const submit = () => {
    if (record.isPending) return;
    const chosen = waiting.filter((animal) => selected.has(animal.animalId));
    const early = chosen.find((animal) => animal.arrivedOn && day < animal.arrivedOn);
    const missing = chosen.length === 0 ? 'Escolha ao menos um animal.'
      : early ? `O abate não pode ser antes da chegada, em ${date(early.arrivedOn)}.`
      : '';
    setProblem(missing);
    if (missing) return;
    const facts: Fact[] = chosen.map((animal) => ({
      eventType: 'SLAUGHTER',
      animalId: animal.animalId,
      occurredAt: occurredAt(day),
      payload: {
        slaughterDate: day,
        ...(inspection.trim() && { inspectionCode: inspection.trim() }),
        ...(documentId && { documentId }),
      },
    }));
    record.mutate(facts, {
      onSuccess: ({ total, refused }) => {
        if (refused.length === 0) {
          toast(`Abate registrado em ${plural(total, 'animal', 'animais')}`);
          onClose();
          return;
        }
        setSelected(new Set(refused.map((item) => item.fact.animalId!)));
        setProblem(`${number(total - refused.length)} de ${number(total)} registrados. ${refused[0]!.message} Só os recusados continuam marcados.`);
      },
    });
  };

  return (
    <Dialog title="Registrar abate" wide onClose={onClose} onSubmit={submit} footer={footer('Registrar abate', record.isPending, onClose)}>
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <Pick
          title="Animais"
          selected={selected}
          onChange={setSelected}
          items={waiting.map((animal) => ({ id: animal.animalId, tag: animal.visualTagNumber, main: animalText(animal), note: where(animal) }))}
        />
        <div className="form-row">
          <Field label="Dia do abate">
            <input type="date" required max={today()} value={day} onChange={(event) => setDay(event.target.value)} />
          </Field>
          <Field label="Número da inspeção" hint="Opcional">
            <input maxLength={40} value={inspection} onChange={(event) => setInspection(event.target.value)} />
          </Field>
        </div>
        <DocumentField label="Romaneio de abate" documentClass="SLAUGHTER_REPORT" value={documentId} onChange={setDocumentId} />
        <Notice>Depois de registrado, o abate não se desfaz.</Notice>
      </div>
    </Dialog>
  );
}

function CarcassDialog({ animal, onClose }: { animal: Slaughtered; onClose: () => void }) {
  const toast = useToast();
  const record = useRecord(() => {
    toast('Carcaça registrada');
    onClose();
  });
  const [value, setValue] = useState('');
  const [typification, setTypification] = useState('');
  return (
    <Dialog
      title={animal.visualTagNumber ? `Carcaça do brinco ${animal.visualTagNumber}` : 'Informar carcaça'}
      onClose={onClose}
      onSubmit={() => {
        if (record.isPending) return;
        record.mutate({
          eventType: 'CARCASS_CREATED',
          animalId: animal.animalId,
          payload: { carcassWeightKg: Number(value), ...(typification.trim() && { typification: typification.trim() }) },
        });
      }}
      footer={footer('Informar carcaça', record.isPending, onClose)}
    >
      <div className="form">
        {record.error && <Notice tone="warn">{messageOf(record.error)}</Notice>}
        <Field label="Peso da carcaça em kg">
          <input type="number" inputMode="decimal" step="0.1" min={1} max={900} required value={value} onChange={(event) => setValue(event.target.value)} />
        </Field>
        {animal.lastWeightKg !== null && Number(value) >= animal.lastWeightKg && (
          <Notice tone="warn">A carcaça está mais pesada que o último peso do animal vivo ({weight(animal.lastWeightKg)}). Confira o número.</Notice>
        )}
        <Field label="Classificação" hint="Opcional, como vem no romaneio">
          <input maxLength={40} value={typification} onChange={(event) => setTypification(event.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function LotDialog({ carcasses, onClose }: { carcasses: Carcass[]; onClose: () => void }) {
  const toast = useToast();
  const [lotId] = useState(uuidv7);
  const record = useRecord(() => {
    toast('Lote montado. A etiqueta está na lista de lotes.');
    onClose();
  });
  const [selected, setSelected] = useState(new Set<string>());
  const [cut, setCut] = useState('');
  const [value, setValue] = useState('');
  const [packed, setPacked] = useState(today);
  const [expiry, setExpiry] = useState('');
  const [problem, setProblem] = useState('');
  const left = (carcass: Carcass) => Math.max(0, carcass.groupInputKg - carcass.groupOutputKg);
  const available = carcasses.filter((carcass) => left(carcass) > 0);
  // Carcaças do mesmo grupo dividem a sobra: conta o grupo uma vez.
  const groups = new Map(available.filter((carcass) => selected.has(carcass.id)).map((carcass) => [carcass.group, left(carcass)]));
  const remaining = [...groups.values()].reduce((sum, item) => sum + item, 0);
  // A mesma conta da gravação (R34, 2% de folga): recusada lá, viraria pendência.
  const room = [...new Map(available.filter((carcass) => selected.has(carcass.id))
    .map((carcass) => [carcass.group, carcass.groupInputKg * 1.02 - carcass.groupOutputKg])).values()]
    .reduce((sum, item) => sum + item, 0);
  const tooHeavy = selected.size > 0 && Number(value) > room;

  const submit = () => {
    if (record.isPending) return;
    const missing = selected.size === 0 ? 'Escolha ao menos uma carcaça.'
      : tooHeavy ? 'Os cortes pesam mais do que as carcaças. Confira o peso do lote e quais carcaças entraram nele.'
      : '';
    setProblem(missing);
    if (missing) return;
    record.mutate({
      eventType: 'CUT_LOT_CREATED',
      subjectId: lotId,
      payload: {
        cutName: cut.trim(),
        outputWeightKg: Number(value),
        packagingDate: packed,
        ...(expiry && { expiryDate: expiry }),
        carcassIds: [...selected].sort(),
      },
    });
  };

  return (
    <Dialog title="Montar lote de cortes" wide onClose={onClose} onSubmit={submit} footer={footer('Montar lote', record.isPending, onClose)}>
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <Pick
          title="Carcaças"
          selected={selected}
          onChange={setSelected}
          items={available.map((carcass) => ({
            id: carcass.id,
            tag: carcass.visualTagNumber,
            main: `Carcaça de ${weight(carcass.weightKg)}`,
            note: carcass.groupOutputKg > 0 ? `Sobram ${kg(left(carcass), 1)}, dividindo com as do mesmo lote` : 'Inteira',
          }))}
        />
        {selected.size > 0 && <Notice>Sobram {kg(remaining, 1)} nas carcaças escolhidas.</Notice>}
        <div className="form-row">
          <Field label="Nome do corte">
            <input required maxLength={60} value={cut} onChange={(event) => setCut(event.target.value)} />
          </Field>
          <Field label="Peso do lote em kg">
            <input type="number" inputMode="decimal" step="0.01" min={0.01} max={999999} required value={value} onChange={(event) => setValue(event.target.value)} />
          </Field>
        </div>
        {tooHeavy && (
          <Notice tone="warn">O lote está mais pesado do que o que sobra nas carcaças. Confira o peso.</Notice>
        )}
        <div className="form-row">
          <Field label="Data da embalagem">
            <input type="date" required max={today()} value={packed} onChange={(event) => setPacked(event.target.value)} />
          </Field>
          <Field label="Validade" hint="Opcional">
            <input type="date" min={packed} value={expiry} onChange={(event) => setExpiry(event.target.value)} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

function LabelDialog({ lot, onClose }: { lot: Lot; onClose: () => void }) {
  const url = `${window.location.origin}/carne/${lot.publicCode}`;
  const card = (
    <div className="slaughter-label">
      <strong>{lot.cutName}</strong>
      {lot.plantName && <span>{lot.plantName}</span>}
      <span>Embalado em {date(lot.packagingDate)}{lot.expiryDate && `, vence em ${date(lot.expiryDate)}`}</span>
      <QrCode value={url} label="Código para ver a origem da carne" size={190} />
      <span>Aponte a câmera para ver a origem</span>
      <span className="mono">{lot.publicCode}</span>
    </div>
  );
  return (
    <Dialog
      title="Etiqueta do lote"
      onClose={onClose}
      footer={(
        <>
          <a className="btn" href={url} target="_blank" rel="noreferrer">Abrir a página</a>
          <Button variant="primary" icon={Printer} onClick={() => window.print()}>Imprimir etiqueta</Button>
        </>
      )}
    >
      {card}
      {createPortal(<div className="slaughter-print">{card}</div>, document.body)}
    </Dialog>
  );
}
