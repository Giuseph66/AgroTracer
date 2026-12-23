import { Ban, FileText, LocateFixed, MapPin, PackageCheck, Phone, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import '../shipments.css';

import { useAuth } from '../../lib/auth';
import { loadedCount } from '../../lib/describe';
import { onlyDrives } from '../../lib/driver';
import { date, dateTime, kg, NONE, number, plural } from '../../lib/format';
import { CHECKPOINT_REASONS, CHECKPOINTS, label, PURPOSES, reasonText } from '../../lib/labels';
import { useShipments } from '../../lib/queries';
import { useRecord } from '../../lib/record';
import type { ShipmentDetail } from '../../lib/types';
import { AttachedDocuments } from '../../ui/documents';
import { Badge, Button, Card, Choice, Dialog, EarTag, Field, messageOf, Notice, useToast } from '../../ui/kit';
import { GtaForm } from '../gta';
import { AnimalName, holdEnter, Info, route, type FolderAnimal } from './parts';
import { PrintCard } from './print';

const stillMissing = (animal: FolderAnimal) => animal.discrepancy === 'MISSING' && animal.lifecycleStatus === 'IN_TRANSIT';

/** O que dá para fazer com uma viagem aberta, conforme o lado em que a pessoa está. */
export function TripActions({ shipment }: { shipment: ShipmentDetail }) {
  const { user, canRecord } = useAuth();
  const [view, setView] = useState<'gta' | 'receive' | 'notice' | 'cancel' | null>(null);
  const back = () => setView(null);
  const open = shipment.status === 'DISPATCHED';
  const isOrigin = shipment.originPropertyId === user.propertyId;
  const isDestination = shipment.destinationPropertyId === user.propertyId;
  const toPartner = !!shipment.destinationPartnerId;
  const drives = onlyDrives(user.roles);
  // Parceiro não entra no sistema: quem anota a entrega é a fazenda que mandou.
  const canReceive = open && canRecord('SHIPMENT_RECEIVED') && (isDestination || (toPartner && isOrigin));
  const canGta = open && isOrigin && canRecord('GTA_REGISTERED');
  const canNotice = open && (drives || isOrigin || isDestination) && canRecord('SHIPMENT_CHECKPOINT');
  const canCancel = open && isOrigin && canRecord('SHIPMENT_CANCELLED');
  // Registros antigos têm só o número, sem a guia inteira.
  const current = shipment.gta ?? (shipment.gtaNumber && shipment.gtaUf ? { number: shipment.gtaNumber, uf: shipment.gtaUf } : null);
  const shipmentAnimals = shipment.animals.filter((animal) => animal.discrepancy !== 'EXCESS').length;

  return (
    <>
      {(canReceive || canGta || canNotice || canCancel) && (
        <div className="ship-actions">
          {canCancel && <Button variant="danger" icon={Ban} onClick={() => setView('cancel')}>Cancelar viagem</Button>}
          {canNotice && (
            <Button variant={drives ? 'primary' : undefined} icon={MapPin} onClick={() => setView('notice')}>{drives ? 'Avisar da viagem' : 'Registrar aviso'}</Button>
          )}
          {canGta && <Button icon={FileText} onClick={() => setView('gta')}>{shipment.gtaNumber ? 'Alterar GTA' : 'Informar GTA'}</Button>}
          {canReceive && (
            <Button variant="primary" icon={PackageCheck} onClick={() => setView('receive')}>{toPartner ? 'Registrar entrega' : 'Receber'}</Button>
          )}
        </div>
      )}
      {view === 'gta' && <GtaForm target={{ ...shipment, shipmentAnimals, current }} onClose={back} />}
      {view === 'receive' && <ReceiveForm shipment={shipment} onClose={back} />}
      {view === 'notice' && <CheckpointForm shipment={shipment} onClose={back} />}
      {view === 'cancel' && <CancelForm shipment={shipment} onClose={back} />}
    </>
  );
}

const CARGO_PAGE = 24;

/** `story`: falso na tela da viagem, que tem a história completa ao lado do mapa. */
export function Trip({ shipment: data, story = true }: { shipment: ShipmentDetail; story?: boolean }) {
  const { user, canRecord, sees } = useAuth();
  const toast = useToast();
  const found = useRecord(() => toast('Entrada registrada. O animal está nesta fazenda.'));
  // O peso total só vem na lista.
  // A tela da viagem já traz o peso, mesmo de outra fazenda.
  const own = useShipments().data?.find((row) => row.shipmentId === data.shipmentId)?.totalWeightKg;
  const weight = (data as { totalWeightKg?: string | number | null }).totalWeightKg ?? own;
  const isOrigin = data.originPropertyId === user.propertyId;
  const isDestination = data.destinationPropertyId === user.propertyId;
  const toPartner = !!data.destinationPartnerId;
  const drives = onlyDrives(user.roles);
  const travelled = data.status !== 'DRAFT';
  const [all, setAll] = useState(false);

  return (
    <div className="folder-desk">
      <div className="stack">
        {data.status === 'CANCELLED' && data.cancelReason && <Notice tone="warn">Viagem cancelada: {data.cancelReason}</Notice>}
        {data.status === 'DISPATCHED' && !isDestination && !toPartner && <Notice>A chegada é confirmada pela fazenda de destino.</Notice>}
        {found.error && <Notice tone="warn">{messageOf(found.error)}</Notice>}
        {data.animals.some(stillMissing) && (
          <Notice tone="warn">
            Animal que faltou continua em viagem até alguém resolver. Se ele está nesta fazenda, use "Está aqui". Se morreu, abra o animal e registre a morte.
          </Notice>
        )}
        <Card title="Dados da viagem">
          <div className="stack">
            <div className="form-row ship-facts">
              <Info title="Finalidade">{label(PURPOSES, data.purpose)}</Info>
              <Info title="Saída">{dateTime(data.dispatchedAt)}</Info>
              <Info title="Previsão de chegada">{date(data.expectedArrival)}</Info>
              <Info title="Chegada">{dateTime(data.receivedAt)}</Info>
              <Info title="Transportadora">{data.carrierName ?? NONE}</Info>
              <Info title="Placa">{data.vehiclePlate ? <span className="mono">{data.vehiclePlate}</span> : NONE}</Info>
              {data.driverName && (
                <Info title="Motorista">
                  {data.driverName}
                  {data.driverPhone && <a className="ship-phone" href={`tel:${data.driverPhone.replace(/[^\d+]/g, '')}`}><Phone size={14} aria-hidden />{data.driverPhone}</a>}
                </Info>
              )}
              <Info title="Peso total (última pesagem)">{kg(weight)}</Info>
              <Info title="GTA">
                {data.gtaNumber
                  ? <span className="mono break">{[data.gtaNumber, data.gta?.series, data.gtaUf].filter(Boolean).join(' ')}</span>
                  : <Badge tone="warn">Sem GTA</Badge>}
              </Info>
              {data.gta?.validUntil && <Info title="GTA vale até">{date(data.gta.validUntil)}</Info>}
            </div>
            {data.routeNote && <Info title="Observação da rota"><span className="break">{data.routeNote}</span></Info>}
          </div>
        </Card>
        <Card
          title={plural(data.animals.length, 'animal', 'animais')}
          action={data.animals.length > CARGO_PAGE && (
            <Button small onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver todos os ${number(data.animals.length)}`}</Button>
          )}
        >
          <ul className="cargo">
            {/* Quem faltou ou sobrou não pode ficar escondido depois do corte. */}
            {(all ? data.animals : [...data.animals].sort((a, b) => Number(!!b.discrepancy) - Number(!!a.discrepancy)).slice(0, CARGO_PAGE)).map((animal) => (
              <li key={animal.animalId}>
                <EarTag number={animal.visualTagNumber} size={34} />
                <span className="cargo-what">
                  <strong>{animal.visualTagNumber ? `Brinco ${animal.visualTagNumber}` : 'Sem brinco'}</strong>
                  <span className="soft small">
                    {[animal.sex && (animal.sex === 'F' ? 'Fêmea' : 'Macho'), animal.lastWeightKg != null && kg(animal.lastWeightKg)].filter(Boolean).join(' · ') || NONE}
                  </span>
                  {animal.rfidCode && <span className="mono soft small break">{animal.rfidCode}</span>}
                </span>
                {stillMissing(animal) && canRecord('PROPERTY_ENTRY') && (
                  <Button
                    small
                    disabled={found.isPending}
                    onClick={() => found.mutate({
                      eventType: 'PROPERTY_ENTRY',
                      animalId: animal.animalId,
                      payload: { propertyId: user.propertyId, shipmentId: data.shipmentId, reason: 'MISSING_FOUND' },
                    })}
                  >
                    Está aqui
                  </Button>
                )}
                {/* A ficha só abre na fazenda onde o animal ainda consta: a de origem. */}
                {stillMissing(animal) && !drives && isOrigin && <Link to={`/rebanho/${animal.animalId}`} className="small">Abrir animal</Link>}
                {animal.discrepancy === 'MISSING' ? <Badge tone="warn">Faltou</Badge>
                  : animal.discrepancy === 'EXCESS' ? <Badge tone="warn">A mais</Badge>
                    : animal.received ? <Badge tone="ok">{toPartner ? 'Entregue' : 'Chegou'}</Badge> : null}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <div className="stack">
        {travelled && story && (
          <Card>
            <Timeline shipment={data} />
            {!drives && (
              <div className="row">
                <Link className="btn small" to={`/viagens/${data.shipmentId}`}><MapPin size={18} aria-hidden />Abrir a viagem no mapa</Link>
                {sees('REPORTS') && <Link className="btn small" to={`/provas?viagem=${data.shipmentId}`}><ShieldCheck size={18} aria-hidden />Ver as provas</Link>}
              </div>
            )}
          </Card>
        )}
        {/* Só a origem monta os papéis: nota e motorista são dela. */}
        {isOrigin && !drives && data.status !== 'CANCELLED' && !user.support && <PrintCard shipment={data} />}
        {/* A lista de documentos é da fazenda: a API não entrega a quem só dirige. */}
        {!drives && <AttachedDocuments subjectType="SHIPMENT" subjectId={data.shipmentId} />}
        {/* Na tela da viagem as provas ficam aqui: a história está ao lado do mapa. */}
        {!story && !drives && sees('REPORTS') && <Link className="btn small" to={`/provas?viagem=${data.shipmentId}`}><ShieldCheck size={18} aria-hidden />Ver as provas</Link>}
      </div>
    </div>
  );
}

function Timeline({ shipment }: { shipment: ShipmentDetail }) {
  // Carregado ainda na fazenda: vem antes da saída.
  const before = (point: ShipmentDetail['checkpoints'][number]) => !!shipment.dispatchedAt && point.occurredAt < shipment.dispatchedAt;
  const show = (point: ShipmentDetail['checkpoints'][number]) => (
    <li key={point.id} className={point.kind === 'PROBLEM' ? 'ship-problem' : ''}>
      <strong className="break">{label(CHECKPOINTS, point.kind)}: {point.place}</strong>
      {reasonOf(point) && <span>{reasonOf(point)}</span>}
      {loadedCount(point) && <span>{loadedCount(point)}</span>}
      {point.note && <span className="break">{point.note}</span>}
      <span>{dateTime(point.occurredAt)}</span>
    </li>
  );
  return (
    <div>
      <h3>Como foi a viagem</h3>
      <ol className="ship-timeline">
        {shipment.checkpoints.filter(before).map(show)}
        <li><strong>Saiu de {shipment.originName}</strong><span>{dateTime(shipment.dispatchedAt)}</span></li>
        {shipment.checkpoints.filter((point) => !before(point)).map(show)}
        {shipment.receivedAt && (
          <li><strong>{shipment.destinationPartnerId ? 'Entregue' : 'Chegou'} em {shipment.destinationName}</strong><span>{dateTime(shipment.receivedAt)}</span></li>
        )}
        {shipment.cancelledAt && <li className="ship-problem"><strong>Viagem cancelada</strong><span>{dateTime(shipment.cancelledAt)}</span></li>}
        {shipment.status === 'DISPATCHED' && shipment.checkpoints.every(before) && (
          <li className="ship-waiting"><span>Nenhum aviso da estrada ainda.</span></li>
        )}
      </ol>
    </div>
  );
}

const reasonOf = (point: object) => {
  const { kind, reason } = point as { kind?: string; reason?: string | null };
  return reasonText(kind, reason);
};

type Position = { lat: number; lon: number };

export function CheckpointForm({ shipment, onClose }: {
  shipment: { shipmentId: string; originName: string; destinationName: string | null };
  onClose: () => void;
}) {
  const toast = useToast();
  const title = onlyDrives(useAuth().user.roles) ? 'Avisar da viagem' : 'Registrar aviso';
  const [kind, setKind] = useState('');
  const [reason, setReason] = useState('');
  const [place, setPlace] = useState('');
  const [note, setNote] = useState('');
  const [position, setPosition] = useState<Position | null>(null);
  const [locating, setLocating] = useState<'idle' | 'busy' | 'failed'>('idle');
  const [problem, setProblem] = useState('');
  const record = useRecord(() => {
    toast('Aviso registrado.');
    onClose();
  });

  // Só pede a localização quando a pessoa toca no botão.
  const locate = () => {
    if (!navigator.geolocation) {
      setLocating('failed');
      return;
    }
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setPosition({ lat: Number(coords.latitude.toFixed(6)), lon: Number(coords.longitude.toFixed(6)) });
        setLocating('idle');
      },
      () => setLocating('failed'),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const submit = () => {
    if (record.isPending) return;
    const missing = !kind ? 'Escolha o que aconteceu.' : !reason ? 'Escolha o motivo.' : !place.trim() ? 'Escreva onde foi.' : '';
    setProblem(missing);
    if (missing) return;
    record.mutate({
      eventType: 'SHIPMENT_CHECKPOINT',
      subjectId: shipment.shipmentId,
      payload: {
        shipmentId: shipment.shipmentId,
        kind,
        place: place.trim(),
        reason,
        ...(note.trim() && { note: note.trim() }),
        ...position,
      },
    });
  };

  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={submit}
      footer={<Button type="submit" variant="primary" busy={record.isPending}>{title}</Button>}
    >
      <div className="form">
        {(problem || record.error) && <Notice tone="warn">{problem || messageOf(record.error)}</Notice>}
        <p className="soft break">{route(shipment)}</p>
        {/* Passar, voltar a andar e chegar o mapa já conta sozinho. */}
        <Choice label="O que aconteceu" value={kind} options={Object.keys(CHECKPOINT_REASONS)
          .map((value) => ({ value, label: CHECKPOINTS[value]! }))} onChange={(value) => { setKind(value); setReason(''); }} />
        {kind && (
          <Choice label="Por quê" value={reason} options={Object.entries(CHECKPOINT_REASONS[kind]!)
            .map(([value, text]) => ({ value, label: text }))} onChange={setReason} />
        )}
        <Field label="Onde"><input value={place} maxLength={120} placeholder="Posto, trevo ou cidade" onChange={(event) => setPlace(event.target.value)} /></Field>
        <Field label="Observação (opcional)"><textarea value={note} maxLength={300} rows={2} onChange={(event) => setNote(event.target.value)} /></Field>
        <div className="row ship-title">
          <Button icon={LocateFixed} busy={locating === 'busy'} onClick={locate}>Usar minha localização</Button>
          {position && <><span className="small">Ponto marcado.</span><Button small onClick={() => setPosition(null)}>Tirar ponto</Button></>}
        </div>
        {locating === 'failed' && <Notice tone="warn">Não deu para pegar a localização. O aviso vale só com o nome do lugar.</Notice>}
        <p className="small soft">Use a localização apenas se você está no lugar do aviso.</p>
      </div>
    </Dialog>
  );
}

function CancelForm({ shipment, onClose }: { shipment: ShipmentDetail; onClose: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const record = useRecord(() => {
    toast('Viagem cancelada. Os animais voltaram para a fazenda.');
    onClose();
  });
  return (
    <Dialog
      title="Cancelar viagem"
      onClose={onClose}
      onSubmit={() => {
        if (record.isPending) return;
        setProblem(reason.trim() ? '' : 'Escreva o motivo do cancelamento.');
        if (!reason.trim()) return;
        record.mutate({
          eventType: 'SHIPMENT_CANCELLED',
          subjectId: shipment.shipmentId,
          payload: { shipmentId: shipment.shipmentId, reason: reason.trim() },
        });
      }}
      footer={<Button type="submit" variant="danger" busy={record.isPending}>Cancelar viagem</Button>}
    >
      <div className="form">
        {(problem || record.error) && <Notice tone="warn">{problem || messageOf(record.error)}</Notice>}
        <p className="soft break">{route(shipment)}, {plural(shipment.animals.length, 'animal', 'animais')}</p>
        <p>Use quando o gado não vai mais. Os animais voltam a contar na fazenda de origem.</p>
        <Field label="Motivo"><textarea value={reason} maxLength={300} rows={3} onChange={(event) => setReason(event.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function ReceiveForm({ shipment, onClose }: { shipment: ShipmentDetail; onClose: () => void }) {
  const toast = useToast();
  const [arrived, setArrived] = useState<Set<string>>(new Set());
  const toPartner = !!shipment.destinationPartnerId;
  const record = useRecord(() => {
    toast(toPartner ? 'Entrega registrada.' : 'Chegada registrada.');
    onClose();
  });
  const missing = shipment.animals.filter((animal) => !arrived.has(animal.animalId)).length;

  const toggle = (id: string, on: boolean) => {
    const next = new Set(arrived);
    if (on) next.add(id);
    else next.delete(id);
    setArrived(next);
  };

  return (
    <Dialog
      title={toPartner ? 'Registrar entrega' : 'Receber embarque'}
      onClose={onClose}
      onSubmit={() => {
        if (record.isPending) return;
        record.mutate({
          eventType: 'SHIPMENT_RECEIVED',
          subjectId: shipment.shipmentId,
          payload: { shipmentId: shipment.shipmentId, readAnimalIds: [...arrived] },
        });
      }}
      footer={<Button type="submit" variant="primary" busy={record.isPending}>{toPartner ? 'Registrar entrega' : 'Confirmar chegada'}</Button>}
    >
      <div className="stack" onKeyDown={holdEnter}>
        {record.error && <Notice tone="warn">{messageOf(record.error)}</Notice>}
        <div className="row">
          <span style={{ flex: 1 }}>{toPartner ? `Marque os animais entregues em ${shipment.destinationName}. Eles saem do rebanho.` : 'Marque os animais que chegaram.'}</span>
          <Button small onClick={() => setArrived(new Set(shipment.animals.map((animal) => animal.animalId)))}>Marcar todos</Button>
        </div>
        <div>
          {shipment.animals.map((animal) => (
            <label key={animal.animalId} className="check" style={{ alignItems: 'center', borderBottom: '1px solid var(--line)' }}>
              <input type="checkbox" checked={arrived.has(animal.animalId)} onChange={(event) => toggle(animal.animalId, event.target.checked)} />
              <EarTag number={animal.visualTagNumber} size={34} />
              <AnimalName animal={animal} />
            </label>
          ))}
        </div>
        {missing > 0
          ? <Notice tone="warn">{missing === 1 ? '1 animal será registrado como faltando.' : `${number(missing)} animais serão registrados como faltando.`}</Notice>
          : <Notice tone="ok">{toPartner ? 'Todos os animais marcados como entregues.' : 'Todos os animais marcados como chegados.'}</Notice>}
      </div>
    </Dialog>
  );
}

