import { useQueryClient } from '@tanstack/react-query';
import { Eye, PackageCheck, Paperclip, RefreshCw, Truck, UserMinus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { inWithdrawal, onFarm } from '../../lib/animals';
import { useAuth } from '../../lib/auth';
import { date, number, plural, today } from '../../lib/format';
import { label, VEHICLE_KINDS } from '../../lib/labels';
import { useAnimals, useDocuments, useDrivers, usePaddocks, usePartners, useVehicles } from '../../lib/queries';
import { useRecord } from '../../lib/record';
import type { ShipmentDetail, ShipmentStep, StoredDocument } from '../../lib/types';
import { AnimalPicker } from '../../ui/animal-picker';
import {
  attachedTo, describeFile, DownloadButton, draftProblem, emptyDraft, FILES, InvoiceFacts, UPLOAD_ROLES, useStoreDocument, Viewer,
  type Draft as FileDraft,
} from '../../ui/documents';
import { Badge, Button, EarTag, Empty, Field, Loaded, messageOf, Notice, useToast } from '../../ui/kit';
import { GtaForm } from '../gta';
import type { Draft } from './draft';
import { AnimalName, holdEnter, type FolderAnimal } from './parts';
import { STEPS } from './trail';

export type PanelProps = { shipment: ShipmentDetail; step: ShipmentStep; draft: Draft };

const PROBLEMS = { GONE: 'Não está mais na fazenda', QUARANTINE: 'Em quarentena', WITHDRAWAL: 'Em carência' };
/** "brincos 12, 15 e 2 sem brinco" */
const tags = (animals: FolderAnimal[]) => {
  const named = animals.flatMap((animal) => animal.visualTagNumber ?? []);
  const bare = animals.length - named.length;
  const rest = named.length - 8;
  return [
    named.length > 0 && `${named.length === 1 ? 'brinco' : 'brincos'} ${named.slice(0, 8).join(', ')}${rest > 0 ? ` e mais ${number(rest)}` : ''}`,
    bare > 0 && `${number(bare)} sem brinco`,
  ].filter(Boolean).join(' e ');
};

export const animalIdsOf = (shipment: ShipmentDetail, draft: Draft) =>
  draft.local.animalIds ?? shipment.animals.map((animal) => animal.animalId);

export function AnimalsPanel({ shipment, step, draft }: PanelProps) {
  const animals = useAnimals();
  const paddocks = usePaddocks();
  const chosen = useMemo(() => new Set(animalIdsOf(shipment, draft)), [draft, shipment]);
  const present = useMemo(() => (animals.data ?? []).filter(onFarm), [animals.data]);
  const slaughter = (draft.local.purpose ?? shipment.purpose) === 'ABATE';
  const allowed = slaughter ? present.filter((animal) => !animal.quarantined && !inWithdrawal(animal)) : present;
  const left = present.length - allowed.length;
  const inside = shipment.animals.filter((animal) => chosen.has(animal.animalId));
  const barred = inside.filter((animal) => animal.problem);
  const shared = inside.filter((animal) => animal.inOtherFolder);
  const change = (ids: Iterable<string>) => draft.save({ animalIds: [...ids] }, 400);
  const without = (out: FolderAnimal[]) => {
    const gone = new Set(out.map((animal) => animal.animalId));
    change([...chosen].filter((id) => !gone.has(id)));
  };

  return (
    <div className="stack folder-animals" onKeyDown={holdEnter}>
      {barred.length > 0 && (
        <Notice tone="warn">
          <p>{step.warning ?? 'Há animais que não podem ir.'}</p>
          <ul className="folder-out">
            {barred.map((animal) => (
              <li key={animal.animalId}>
                <EarTag number={animal.visualTagNumber} size={30} />
                <span>{PROBLEMS[animal.problem!]}</span>
                <Button small onClick={() => without([animal])} aria-label={`Tirar da pasta o brinco ${animal.visualTagNumber ?? 'sem número'}`}>Tirar</Button>
              </li>
            ))}
          </ul>
          {barred.length > 1 && <Button small icon={UserMinus} onClick={() => without(barred)}>Tirar todos estes</Button>}
        </Notice>
      )}
      {shared.length > 0 && (
        <Notice tone="warn">Também em outra pasta em preparo: {tags(shared)}. O animal vai na que sair primeiro.</Notice>
      )}
      {slaughter && left > 0 && (
        <Notice>
          {left === 1 ? '1 animal da fazenda não aparece aqui' : `${number(left)} animais da fazenda não aparecem aqui`} porque está em quarentena ou em carência e não pode ir para abate.
        </Notice>
      )}
      <Loaded query={animals}>
        {() => allowed.length === 0
          ? <Empty title="Nenhum animal disponível para embarcar">{present.length === 0 ? 'Não há animais na fazenda.' : 'Todos estão em quarentena ou carência.'}</Empty>
          : (
            <Loaded query={paddocks}>
              {(list) => <AnimalPicker animals={allowed} paddocks={list} selected={chosen} onChange={change} />}
            </Loaded>
          )}
      </Loaded>
    </div>
  );
}

const PLATE = /^[A-Z]{3}\d[A-Z0-9]\d{2}$/;
const farmDay = (value: string | null) =>
  value ? new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) : '';

/** Ano digitado pela metade (0002, 0020) ainda não é data. */
const plausible = (day: string) => day >= '2020' && day < '2100';

export function TruckPanel({ shipment, draft }: PanelProps) {
  const partners = usePartners();
  const vehicles = useVehicles();
  const drivers = useDrivers();
  const now = { ...shipment, ...draft.local };
  const [plate, setPlate] = useState(shipment.vehicleId ? '' : shipment.vehiclePlate ?? '');
  const [note, setNote] = useState(shipment.routeNote ?? '');
  const [arrival, setArrival] = useState(farmDay(now.expectedArrival));
  const vehicle = vehicles.data?.find((item) => item.id === now.vehicleId);
  const driver = drivers.data?.find((item) => item.id === now.driverId);
  const count = animalIdsOf(shipment, draft).length;
  const expired = (day: string | null | undefined) => !!day && day.slice(0, 10) < today();
  // Avisos, não bloqueios: quem decide se o caminhão sai é a pessoa.
  const warnings = [
    vehicle?.openShipmentId && 'Este caminhão está em outra viagem aberta.',
    vehicle?.capacityHead && count > vehicle.capacityHead
      && `O caminhão leva até ${plural(vehicle.capacityHead, 'cabeça', 'cabeças')} e a pasta tem ${number(count)}.`,
    expired(vehicle?.licenseValidUntil) && `O documento do caminhão venceu em ${date(vehicle!.licenseValidUntil!.slice(0, 10))}.`,
    driver?.openShipmentId && 'Este motorista está em outra viagem aberta.',
    expired(driver?.licenseValidUntil) && `A CNH do motorista venceu em ${date(driver!.licenseValidUntil!.slice(0, 10))}.`,
  ].filter((item): item is string => !!item);
  const hint = (query: { error: unknown }) => query.error ? 'Não foi possível carregar a lista.' : undefined;
  /** Cadastro desativado depois de escolhido continua na pasta, com o nome que tinha. */
  const kept = (id: string | null, list: { id: string }[] | undefined, name: string | null) =>
    id && !list?.some((item) => item.id === id) ? <option value={id}>{name ?? 'Escolhido antes'}</option> : null;

  return (
    <div className="form" onKeyDown={holdEnter}>
      <div className="form-row">
        <Field label="Caminhão" hint={hint(vehicles)}>
          <select value={now.vehicleId ?? ''} onChange={(event) => {
            setPlate('');
            draft.save({ vehicleId: event.target.value || null, vehiclePlate: null });
          }}>
            <option value="">Fora do cadastro</option>
            {kept(now.vehicleId, vehicles.data, shipment.vehiclePlate)}
            {vehicles.data?.map((item) => (
              <option key={item.id} value={item.id}>{item.plate} ({label(VEHICLE_KINDS, item.kind)}){item.openShipmentId ? ', em viagem' : ''}</option>
            ))}
          </select>
        </Field>
        {!now.vehicleId && (
          <Field label="Placa" hint={plate && !PLATE.test(plate) ? 'Complete a placa: ABC1D23 ou ABC1234.' : undefined}>
            <input className="mono" value={plate} maxLength={8} placeholder="ABC1D23" autoComplete="off"
              onChange={(event) => {
                const next = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
                setPlate(next);
                if (!next || PLATE.test(next)) draft.save({ vehicleId: null, vehiclePlate: next || null });
              }} />
          </Field>
        )}
        <Field label="Motorista" hint={hint(drivers)}>
          <select value={now.driverId ?? ''} onChange={(event) => draft.save({ driverId: event.target.value || null })}>
            <option value="">Escolha</option>
            {kept(now.driverId, drivers.data, shipment.driverName)}
            {drivers.data?.map((item) => <option key={item.id} value={item.id}>{item.name}{item.openShipmentId ? ', em viagem' : ''}</option>)}
          </select>
        </Field>
        <Field label="Transportadora (opcional)" hint={hint(partners)}>
          <select value={now.carrierPartnerId ?? ''} onChange={(event) => draft.save({ carrierPartnerId: event.target.value || null })}>
            <option value="">Nenhuma</option>
            {kept(now.carrierPartnerId, partners.data, shipment.carrierName)}
            {partners.data?.filter((item) => item.kind === 'CARRIER').map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>
        <Field label="Previsão de chegada (opcional)" hint={arrival && !plausible(arrival) ? 'Complete o ano.' : undefined}>
          <input type="date" min={today()} max="2099-12-31" value={arrival} onChange={(event) => {
            const day = event.target.value;
            setArrival(day);
            if (!day || plausible(day)) draft.save({ expectedArrival: day ? new Date(`${day}T12:00:00-03:00`).toISOString() : null }, 400);
          }} />
        </Field>
      </div>
      {warnings.length > 0 && <Notice tone="warn">{warnings.map((item) => <div key={item}>{item}</div>)}</Notice>}
      {(vehicles.data?.length === 0 || drivers.data?.length === 0) && (
        <p className="small soft">Quem está em <Link to="/frota">Frota</Link> aparece nas listas acima.</p>
      )}
      <Field label="Observação da rota (opcional)">
        <textarea value={note} maxLength={300} rows={2} placeholder="Por onde vai, onde costuma parar"
          onChange={(event) => { setNote(event.target.value); draft.save({ routeNote: event.target.value.trim() || null }, 700); }} />
      </Field>
    </div>
  );
}

export function GtaPanel({ shipment, step, draft }: PanelProps) {
  const { gta } = shipment;
  const [editing, setEditing] = useState(false);
  const { canRecord } = useAuth();
  const documents = useDocuments();
  const file = documents.data?.find((document) => document.id === gta?.documentId);
  const [open, setOpen] = useState<StoredDocument | null>(null);
  if (!canRecord('GTA_REGISTERED')) return <p className="soft">Quem informa a GTA é a pessoa da fazenda que cuida da guia.</p>;
  if (!gta || editing) {
    return (
      <GtaForm
        inline
        target={{ ...shipment, shipmentAnimals: animalIdsOf(shipment, draft).length, current: gta }}
        onClose={() => setEditing(false)}
      />
    );
  }
  return (
    <div className="stack">
      {step.warning && <Notice tone="warn">{step.warning}</Notice>}
      <div className="folder-paper">
        <div>
          <strong className="mono break">{[gta.number, gta.series, gta.uf].filter(Boolean).join(' ')}</strong>
          <span className="soft">
            {[
              gta.issuedOn && `Emitida em ${date(gta.issuedOn)}`,
              gta.validUntil ? `vale até ${date(gta.validUntil)}` : 'sem validade informada',
              gta.animalCount !== null && plural(gta.animalCount, 'animal', 'animais'),
            ].filter(Boolean).join(', ')}
          </span>
        </div>
        <div className="row">
          {file && <Button small icon={Eye} onClick={() => setOpen(file)}>Abrir</Button>}
          <Button small icon={RefreshCw} onClick={() => setEditing(true)}>Alterar GTA</Button>
        </div>
      </div>
      {!gta.documentId && <Notice>Sem o arquivo da guia, ela não sai junto no papel do motorista. Toque em Alterar GTA para enviar.</Notice>}
      {open && <Viewer document={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** A nota é emitida fora daqui: a pasta só guarda. */
export function InvoicePanel({ shipment, step }: PanelProps) {
  const { canRecord, hasRole, sees } = useAuth();
  const documents = useDocuments();
  const [adding, setAdding] = useState<{ replaces?: StoredDocument } | null>(null);
  const [open, setOpen] = useState<StoredDocument | null>(null);
  const [error, setError] = useState('');
  const canAttach = canRecord('DOCUMENT_ATTACHED');

  // Sem a área de documentos a consulta nem sai: ficaria carregando para sempre.
  if (!sees('DOCUMENTS')) return <p className="soft">Quem guarda a nota é a pessoa da fazenda que cuida dos documentos.</p>;
  return (
    <Loaded query={documents}>
      {(all) => {
        const invoices = all.filter((document) => document.documentClass === 'INVOICE' && !document.replaced);
        const here = attachedTo(all, 'SHIPMENT', shipment.shipmentId).filter((document) => invoices.includes(document));
        const stored = invoices.filter((document) => !here.includes(document));
        const onlyXml = here.length > 0 && here.every((document) => document.mimeType === 'application/xml');
        return (
          <div className="stack">
            {error && <Notice tone="warn">{error}</Notice>}
            {step.warning && <Notice tone="warn">{step.warning}</Notice>}
            {here.map((document) => (
              <div key={document.id} className="folder-paper">
                <div>
                  <strong className="break">{document.title}</strong>
                  {document.extracted
                    ? <InvoiceFacts invoice={document.extracted} />
                    : <span className="soft">{document.number ? `Nº ${document.number}` : 'Número não informado'}, guardada em {date(document.createdAt)}</span>}
                </div>
                <div className="row">
                  {!document.extracted && <Button small icon={Eye} onClick={() => setOpen(document)}>Abrir</Button>}
                  <DownloadButton document={document} onError={setError} />
                  {canAttach && hasRole(...UPLOAD_ROLES) && <Button small icon={RefreshCw} onClick={() => setAdding({ replaces: document })}>Trocar</Button>}
                </div>
              </div>
            ))}
            {onlyXml && <Notice>O XML serve para o sistema ler. Para o motorista levar no papel, anexe também o PDF da nota (DANFE).</Notice>}
            {!canAttach ? here.length === 0 && <p className="soft">Quem guarda a nota é a pessoa da fazenda que cuida dos documentos.</p>
              : adding || here.length === 0
                ? (
                  <InvoiceForm key={adding?.replaces?.id} shipmentId={shipment.shipmentId} replaces={adding?.replaces} stored={stored}
                    onClose={here.length > 0 || adding ? () => setAdding(null) : undefined} />
                )
                : <div><Button icon={Paperclip} onClick={() => setAdding({})}>Anexar outro arquivo da nota</Button></div>}
            {open && <Viewer document={open} onClose={() => setOpen(null)} />}
          </div>
        );
      }}
    </Loaded>
  );
}

function InvoiceForm({ shipmentId, replaces, stored, onClose }: {
  shipmentId: string;
  replaces?: StoredDocument;
  stored: StoredDocument[];
  onClose?: () => void;
}) {
  const { hasRole } = useAuth();
  const toast = useToast();
  const store = useStoreDocument();
  const [draft, setDraft] = useState<FileDraft>(() => emptyDraft('INVOICE'));
  /** Já guardado: se a internet cair no meio, tentar de novo só prende na pasta. */
  const [kept, setKept] = useState<StoredDocument | null>(null);
  const [problem, setProblem] = useState('');
  const record = useRecord(() => {
    toast('Nota guardada na pasta.');
    onClose?.();
  });
  const busy = store.isPending || record.isPending;
  const xml = !!draft.file && /\.xml$/i.test(draft.file.name);
  const attach = (document: StoredDocument) => record.mutate({
    eventType: 'DOCUMENT_ATTACHED',
    subjectId: shipmentId,
    payload: {
      documentId: document.id, sha256: document.sha256, documentClass: 'INVOICE', subjectType: 'SHIPMENT', subjectId: shipmentId,
    },
  });
  const submit = async () => {
    if (busy) return;
    if (kept) return attach(kept);
    const missing = draftProblem(draft);
    setProblem(missing);
    if (missing) return;
    try {
      const document = await store.mutateAsync({ draft, previousVersionId: replaces?.id });
      setKept(document);
      attach(document);
    } catch {
      // o motivo aparece por store.error
    }
  };
  const error = problem || (store.error && messageOf(store.error)) || (record.error && messageOf(record.error));

  return (
    <form className="form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <p className="soft">
        {replaces ? `O arquivo novo entra no lugar de "${replaces.title}".` : 'Guarde aqui a nota que você já tem. Este sistema não emite nota fiscal.'}
      </p>
      {error && <Notice tone="warn">{error}</Notice>}
      {kept && record.error && <Notice>O arquivo já está guardado. Falta só prender nesta pasta.</Notice>}
      {!replaces && !kept && stored.length > 0 && (
        <Field label="Usar uma já guardada">
          <select value="" disabled={busy} onChange={(event) => {
            const document = stored.find((item) => item.id === event.target.value);
            if (document) attach(document);
          }}>
            <option value="">Escolha</option>
            {stored.map((document) => <option key={document.id} value={document.id}>{document.title} ({date(document.createdAt)})</option>)}
          </select>
        </Field>
      )}
      {hasRole(...UPLOAD_ROLES) && !kept && (
        <div className="form-row">
          <Field label="Arquivo da nota" hint="PDF, foto ou XML, até 8 MB. O XML já traz número, valor e quantidade.">
            <input type="file" accept={`${FILES},.xml,text/xml,application/xml`} onChange={(event) => {
              const file = event.target.files?.[0];
              store.reset();
              setProblem('');
              setDraft((current) => file ? { ...current, ...describeFile(file, { ...current, title: '' }) } : { ...current, file: null });
            }} />
          </Field>
          {draft.file && !xml && (
            <Field label="Número da nota (se souber)">
              <input value={draft.number} maxLength={60} autoComplete="off" onChange={(event) => setDraft({ ...draft, number: event.target.value })} />
            </Field>
          )}
        </div>
      )}
      <div className="row">
        <Button type="submit" variant="primary" icon={Paperclip} busy={busy} disabled={!draft.file && !kept}>Guardar nota na pasta</Button>
        {onClose && <Button disabled={busy} onClick={onClose}>Deixar como está</Button>}
      </div>
    </form>
  );
}

/** Marcações de quem está no curral não podem sumir se a tela fechar no meio. */
function useTicks(shipmentId: string) {
  const key = `soberano.conferencia.${shipmentId}`;
  const [ticks, setTicks] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const change = (next: Set<string>) => {
    setTicks(next);
    if (next.size) localStorage.setItem(key, JSON.stringify([...next]));
    else localStorage.removeItem(key);
  };
  return [ticks, change] as const;
}

export function LoadingPanel({ shipment, step, draft }: PanelProps) {
  const toast = useToast();
  const { canRecord } = useAuth();
  const [ticks, setTicks] = useTicks(shipment.shipmentId);
  const [again, setAgain] = useState(false);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const record = useRecord(() => {
    toast('Conferência registrada.');
    setTicks(new Set());
    setAgain(false);
  });
  const inside = new Set(animalIdsOf(shipment, draft));
  const animals = shipment.animals.filter((animal) => inside.has(animal.animalId));
  const up = animals.filter((animal) => ticks.has(animal.animalId));
  const outside = animals.filter((animal) => animal.loaded === false);
  const staying = animals.length - up.length;

  if (animals.length === 0) return <Empty title="A pasta ainda não tem animais">Escolha os animais primeiro. Depois confira aqui quem subiu no caminhão.</Empty>;

  const drop = () => {
    const gone = new Set(outside.map((animal) => animal.animalId));
    draft.save({ animalIds: animals.filter((animal) => !gone.has(animal.animalId)).map((animal) => animal.animalId) });
  };
  const checked = step.done && !again;
  const submit = async () => {
    if (saving || record.isPending) return;
    setProblem(up.length === 0 ? 'Marque quem subiu no caminhão.' : '');
    if (up.length === 0) return;
    setSaving(true);
    try {
      await draft.flush();
      record.mutate({
        eventType: 'SHIPMENT_CHECKPOINT',
        subjectId: shipment.shipmentId,
        payload: {
          shipmentId: shipment.shipmentId, kind: 'LOADED', place: shipment.originName.slice(0, 120),
          loadedCount: up.length, expectedCount: animals.length, animalIds: up.map((animal) => animal.animalId),
        },
      });
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setSaving(false);
    }
  };

  if (checked) {
    return (
      <div className="stack">
        <Notice tone="ok">
          {animals.length === 1 ? 'O animal da pasta subiu' : `Todos os ${number(animals.length)} animais da pasta subiram`} no caminhão. Já dá para imprimir os papéis do motorista.
        </Notice>
        <p className="soft">Se a lista de animais mudar, será preciso conferir de novo.</p>
        {canRecord('SHIPMENT_CHECKPOINT') && <div><Button icon={RefreshCw} onClick={() => setAgain(true)}>Conferir de novo</Button></div>}
      </div>
    );
  }
  if (!canRecord('SHIPMENT_CHECKPOINT')) return <p className="soft">A conferência é feita por quem acompanha o carregamento.</p>;

  return (
    <div className="stack">
      {(problem || record.error) && <Notice tone="warn">{problem || messageOf(record.error)}</Notice>}
      {step.warning && !again && (
        <Notice tone="warn">
          <p>{step.warning}</p>
          {outside.length > 0 && outside.length < animals.length && (
            <>
              <p>Fora da última conferência: {tags(outside)}.</p>
              <Button small icon={UserMinus} onClick={drop}>Tirar da pasta quem ficou</Button>
            </>
          )}
        </Notice>
      )}
      <div className="folder-count">
        <strong><span className="num">{number(up.length)}</span> de {number(animals.length)}</strong>
        <span className="soft">Marque cada animal que subiu no caminhão.</span>
        <Button small onClick={() => setTicks(staying === 0 ? new Set() : new Set(animals.map((animal) => animal.animalId)))}>
          {staying === 0 ? 'Desmarcar todos' : 'Marcar todos'}
        </Button>
      </div>
      <div className="folder-checks">
        {animals.map((animal) => (
          <label key={animal.animalId} className="check">
            <input type="checkbox" checked={ticks.has(animal.animalId)} onChange={(event) => {
              const next = new Set(ticks);
              if (event.target.checked) next.add(animal.animalId);
              else next.delete(animal.animalId);
              setTicks(next);
            }} />
            <EarTag number={animal.visualTagNumber} size={34} />
            <AnimalName animal={animal} />
          </label>
        ))}
      </div>
      {up.length > 0 && staying > 0 && (
        <Notice>{staying === 1 ? '1 animal vai constar que não subiu.' : `${number(staying)} animais vão constar que não subiram.`} Depois você escolhe se tira da pasta.</Notice>
      )}
      <div className="row">
        <Button variant="primary" icon={PackageCheck} busy={saving || record.isPending} onClick={() => void submit()}>Registrar conferência</Button>
        {again && <Button onClick={() => setAgain(false)}>Deixar como está</Button>}
      </div>
    </div>
  );
}

export function DeparturePanel({ shipment, step, draft }: PanelProps) {
  const toast = useToast();
  const client = useQueryClient();
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const record = useRecord(() => toast('Saída registrada. Boa viagem.'));
  const outside = shipment.animals.filter((animal) => animal.loaded === false).length;
  const pending = shipment.steps.filter((item) => item.key !== 'DEPARTED' && !item.optional && (!item.done || item.warning));

  const submit = async () => {
    if (saving || record.isPending) return;
    setProblem('');
    setSaving(true);
    try {
      await draft.flush();
      // Lido depois de salvar: o que vai no registro é o que a pasta tem agora.
      const now = client.getQueryData<ShipmentDetail>(['shipments', shipment.shipmentId]) ?? shipment;
      const waiting = now.steps.at(-1)?.detail;
      if (waiting) {
        setProblem(waiting);
        return;
      }
      record.mutate({
        eventType: 'SHIPMENT_DISPATCHED',
        subjectId: now.shipmentId,
        payload: {
          shipmentId: now.shipmentId,
          animalIds: now.animals.map((animal) => animal.animalId),
          purpose: now.purpose,
          ...(now.destinationPropertyId ? { destinationPropertyId: now.destinationPropertyId } : { destinationPartnerId: now.destinationPartnerId }),
          ...(now.carrierPartnerId && { carrierPartnerId: now.carrierPartnerId }),
          ...(now.vehicleId ? { vehicleId: now.vehicleId } : now.vehiclePlate && { vehiclePlate: now.vehiclePlate }),
          ...(now.driverId && { driverId: now.driverId }),
          ...(now.routeNote && { routeNote: now.routeNote }),
          ...(now.expectedArrival && { expectedArrival: now.expectedArrival }),
        },
      });
    } catch (error) {
      if (alive.current) setProblem(messageOf(error));
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  return (
    <div className="stack">
      {(problem || record.error) && <Notice tone="warn">{problem || messageOf(record.error)}</Notice>}
      {pending.length > 0 && (
        <ul className="folder-pending">
          {pending.map((item) => (
            <li key={item.key}>
              <Badge tone={item.required && !item.done ? 'warn' : 'plain'}>{item.done ? 'Confira' : item.required ? 'Precisa' : 'Falta'}</Badge>
              <span><strong>{STEPS[item.key].name}</strong> {item.warning ?? (item.required ? 'Sem isso o embarque não sai.' : 'Dá para sair sem, mas confira se é isso mesmo.')}</span>
            </li>
          ))}
        </ul>
      )}
      {outside > 0 && (
        <Notice tone="warn">
          {outside === 1 ? '1 animal que não subiu ainda está na pasta e vai contar como embarcado.' : `${number(outside)} animais que não subiram ainda estão na pasta e vão contar como embarcados.`} Tire na etapa do carregamento.
        </Notice>
      )}
      <p>Quando o caminhão sair da porteira, registre aqui. {shipment.animals.length === 1 ? 'O animal passa' : `Os ${number(shipment.animals.length)} animais passam`} a contar como em viagem e a pasta não muda mais.</p>
      <div>
        <Button variant="primary" icon={Truck} busy={saving || record.isPending} disabled={!!step.detail} onClick={() => void submit()}>Registrar saída</Button>
      </div>
      {step.detail && <p className="folder-why">{step.detail}</p>}
    </div>
  );
}
