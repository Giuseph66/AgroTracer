import './journey.css';

import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, CircleAlert, CircleCheck, CircleParking, FileText, Flag, MapPin, Package, Phone, Play, Signpost, TriangleAlert, WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { get } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { onlyDrives } from '../../lib/driver';
import { date, dateTime, number, plural, time } from '../../lib/format';
import { label, SHIPMENT_STATUS } from '../../lib/labels';
import { useLiveOn } from '../../lib/live';
import { Badge, Button, Card, Loaded, Notice, PageHead } from '../../ui/kit';
import { itemSource, itemTitle, itemWhen, km, since, situation, span, TRIP_CLOCK_MS, TRIP_POLL_MS, tripKeys, useServerNow, type Item, type Journey } from './journey';
import { statusTone } from './parts';
import { Trip, TripActions } from './trip';
import { TripMap, type MapFocus } from './trip-map';

const ICONS: Record<string, LucideIcon> = {
  GTA: FileText, DOCUMENT: FileText, LOADED: Package, DEPARTED: Flag, PASSED: Signpost, STOPPED: CircleParking, RESUMED: Play,
  PROBLEM: TriangleAlert, NEAR: MapPin, NO_SIGNAL: WifiOff, ARRIVED: CircleCheck, CANCELLED: CircleAlert,
  NO_GPS: MapPin, LOCATION_OFF: TriangleAlert, PERMISSION_OFF: TriangleAlert, MOCK_ON: TriangleAlert, LOGOUT: TriangleAlert,
  TRACKING_OFF: TriangleAlert, APP_CLOSED: TriangleAlert, PHONE_OFF: TriangleAlert, NET_OFF: WifiOff, AIRPLANE_ON: WifiOff,
};

/** Uma viagem em tela cheia: onde está, o que já aconteceu e o que vai no caminhão. */
export function JourneyPage() {
  const { shipmentId } = useParams();
  const every = useLiveOn() ? TRIP_CLOCK_MS : TRIP_POLL_MS;
  const query = useQuery({
    queryKey: tripKeys.one(shipmentId),
    queryFn: async () => (await get<{ data: Journey }>(`/tracking/trips/${shipmentId}`)).data,
    // Terminada, não muda mais sozinha.
    refetchInterval: (current) => current.state.data && current.state.data.shipment.status !== 'DISPATCHED' ? false : every,
  });
  return (
    <>
      <Link className="folder-back" to="/viagens"><ArrowLeft size={18} aria-hidden />Todas as viagens</Link>
      <Loaded query={query}>
        {(journey) => <Opened journey={journey} readAt={query.dataUpdatedAt} offline={query.isError || query.fetchStatus === 'paused'} />}
      </Loaded>
    </>
  );
}

function Opened({ journey, readAt, offline }: { journey: Journey; readAt: number; offline: boolean }) {
  const { shipment, last, items } = journey;
  const { user, chooseProperty } = useAuth();
  const drives = onlyDrives(user.roles);
  const now = useServerNow(journey.generatedAt, readAt);
  const open = shipment.status === 'DISPATCHED';
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const state = situation(journey, journey.enabled, now, offline);
  const elsewhere = !drives && journey.farmId !== user.propertyId;
  const spot = (lat: number | null, lon: number | null, name: string) => lat === null || lon === null ? null : { at: [lat, lon] as [number, number], name };
  const truck = open && last ? {
    at: [last.lat, last.lon] as [number, number],
    heading: last.heading,
    kind: state.kind,
    label: state.kind === 'old' ? state.text : since(last.recordedAt, now),
  } : null;

  return (
    <div className="stack">
      <PageHead
        title={`${shipment.originName} → ${shipment.destinationName}`}
        actions={!elsewhere && <TripActions shipment={shipment} />}
      >
        <Badge tone={statusTone(shipment.status)}>{label(SHIPMENT_STATUS, shipment.status)}</Badge>
        {shipment.late && <Badge tone="warn">Atrasado</Badge>}
        <span>
          {[shipment.driverName, shipment.vehiclePlate, plural(shipment.animals.length, 'animal', 'animais')].filter(Boolean).join(' · ')}
        </span>
      </PageHead>

      {offline && <Notice tone="warn">Sem conexão com o servidor. A tela mostra o que já tinha chegado.</Notice>}
      {elsewhere && (
        <Notice>
          Esta viagem é de {shipment.originName}. Para registrar algo nela, troque a fazenda.{' '}
          <Button small onClick={() => chooseProperty(journey.farmId)}>Trocar para {shipment.originName}</Button>
        </Notice>
      )}

      {open && (
        <section className="card trip-now" aria-label="Agora">
          <p className={`trip-signal ${state.kind}`}>
            <i aria-hidden />
            <span>
              <strong>{state.text}</strong>
              {last && journey.watch && (
                <span className="soft"> {last.town ? `${last.town}. ` : ''}Última posição {since(last.recordedAt, now)}.</span>
              )}
            </span>
          </p>
          {journey.watch && state.kind === 'old' && !offline && (
            <div className="trip-quiet">
              {!journey.trouble && <p>Pode ser falta de internet, GPS desligado ou o aplicativo fechado no celular. O caminho guardado sobe quando voltar.</p>}
              {shipment.driverPhone && !drives && (
                <a className="btn" href={`tel:${shipment.driverPhone.replace(/[^\d+]/g, '')}`}><Phone size={18} aria-hidden />Ligar para o motorista</a>
              )}
            </div>
          )}
          {journey.watch && (
            <dl>
              <div><dt>Já andou</dt><dd>{last ? km(journey.walkedKm) : '—'}</dd></div>
              <div><dt>Falta, em linha reta</dt><dd>{journey.leftKm === null ? '—' : km(journey.leftKm)}</dd></div>
              <div><dt>Chegada pelo ritmo (estimativa)</dt><dd>{journey.etaAt ? time(journey.etaAt) : '—'}</dd></div>
              <div><dt>Prevista pela fazenda</dt><dd>{date(shipment.expectedArrival)}</dd></div>
            </dl>
          )}
        </section>
      )}

      <div className="trip-desk">
        <div className="trip-stage">
          {journey.watch && (
            <TripMap
              lines={journey.lines}
              items={items}
              origin={spot(shipment.originLat, shipment.originLon, shipment.originName)}
              destination={spot(shipment.destinationLat, shipment.destinationLon, shipment.destinationName ?? 'destino')}
              truck={truck}
              focus={focus}
            />
          )}
          {journey.watch && !last && (
            <Notice>Ainda não há caminho no mapa. Ele aparece quando o celular do motorista mandar a posição.</Notice>
          )}
          {journey.watch && journey.lines.some((line) => line.dashed) && (
            <p className="small soft">Linha tracejada: buraco sem nenhum ponto. Liga o antes ao depois e não é o caminho.</p>
          )}
        </div>
        <Card title="Como está indo">
          <ol className="trip-story">
            {[...items].reverse().map((item) => (
              <Line key={item.id} item={item} picked={focus?.id === item.id} onPick={journey.watch && item.lat !== null
                ? () => setFocus({ id: item.id, at: [item.lat!, item.lon!], nonce: Date.now() }) : undefined} />
            ))}
          </ol>
          {items.length === 0 && <p className="soft">Nada registrado ainda.</p>}
          <p className="soft small">
            O mais novo em cima. "Automático" sai do caminho; "o celular registrou" é o próprio aparelho; o resto alguém avisou.
          </p>
        </Card>
      </div>
      <Trip shipment={shipment} story={false} />
      <p className="soft small">
        {open ? `A tela se atualiza sozinha. Lida ${since(journey.generatedAt, now)}.` : `Saiu em ${dateTime(shipment.dispatchedAt)}.`}
        {journey.watch && last?.speedKmh != null && open && ` Velocidade no último ponto: ${number(last.speedKmh)} km/h.`}
      </p>
    </div>
  );
}

function Line({ item, picked, onPick }: { item: Item; picked: boolean; onPick?: () => void }) {
  const Icon = ICONS[item.kind] ?? MapPin;
  const body = (
    <>
      <span className="trip-mark" aria-hidden><Icon size={18} /></span>
      <span className="trip-text">
        <strong>{itemTitle(item)}{item.minutes ? <em>{span(item.minutes)}</em> : null}</strong>
        <span>
          {itemWhen(item)}
          {item.town ? `, ${item.town}` : ''}
        </span>
        {item.source === 'SAID' && item.place && item.kind !== 'PASSED' && item.kind !== 'NEAR' && <span>{item.place}</span>}
        {item.kind === 'LOADED' && item.expectedCount != null && <span>{item.loadedCount} de {item.expectedCount} subiram</span>}
        {item.note && <span className="break">{item.note}</span>}
        <span className={`trip-source ${item.source === 'SAID' ? 'said' : ''}`}>{itemSource(item)}</span>
      </span>
    </>
  );
  return (
    <li className={`${item.kind === 'PROBLEM' || ['LOCATION_OFF', 'PERMISSION_OFF', 'MOCK_ON', 'LOGOUT', 'TRACKING_OFF'].includes(item.kind) ? 'problem' : ''} ${picked ? 'picked' : ''}`}>
      {onPick ? <button type="button" onClick={onPick} title="Mostrar no mapa">{body}</button> : <div>{body}</div>}
    </li>
  );
}
