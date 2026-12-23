import 'leaflet/dist/leaflet.css';
import './routes.css';

import { useQuery } from '@tanstack/react-query';
import L from 'leaflet';
import { Maximize2, MapPin } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { onlyDrives } from '../lib/driver';
import { date, dateTime, number, plural, time } from '../lib/format';
import { CHECKPOINTS, label, reasonText } from '../lib/labels';
import { useLiveOn } from '../lib/live';
import { usePageSearch } from '../lib/page-search';
import { useList } from '../lib/queries';
import { Bars } from '../ui/charts';
import { AnyDriverCode, TripDriverCode, useGivesCode } from '../ui/driver-code';
import { Truck } from '../ui/field-icons';
import { Badge, Button, Card, Empty, Loaded, Notice, PageHead } from '../ui/kit';
import { CheckpointForm } from './shipments';
import { km, since, situation, TRIP_CLOCK_MS, TRIP_POLL_MS, tripKeys, useServerNow, type OpenTrip, type OpenTrips } from './shipments/journey';
import { addBaseMap } from '../ui/base-map';

type Stats = {
  byStatus: { status: string; count: number }[];
  late: number;
  byMonth: { month: string; count: number }[];
  byDestination: { name: string; count: number }[];
  byCarrier: { name: string; count: number }[];
  finishedTrips: number;
  averageHours: number | null;
};

export function RoutesPage() {
  const { user: viewer, shows } = useAuth();
  const drives = onlyDrives(viewer.roles);
  const givesCode = useGivesCode();
  const every = useLiveOn() ? TRIP_CLOCK_MS : TRIP_POLL_MS;
  const query = useQuery({
    queryKey: tripKeys.open,
    queryFn: async () => (await get<{ data: OpenTrips }>('/tracking/trips')).data,
    refetchInterval: every,
  });
  return (
    <>
      <PageHead title="Viagens" actions={!drives && <>{givesCode && shows('FLEET') && <AnyDriverCode />}<Link className="btn" to="/embarques">Abrir embarques</Link></>}>
        {drives
          ? 'Suas viagens abertas. Abra uma para ver o caminho ou avisar que parou.'
          : 'Onde está cada caminhão, pelo celular do motorista. Abra a viagem para ver tudo.'}
      </PageHead>
      <Loaded query={query}>
        {(data) => <Open data={data} readAt={query.dataUpdatedAt} offline={query.isError || query.fetchStatus === 'paused'} />}
      </Loaded>
      {/* Os números são da fazenda: a API não entrega a quem só dirige. */}
      {!drives && <Numbers />}
    </>
  );
}

const wordsOf = (trip: OpenTrip) =>
  [trip.driverName, trip.vehiclePlate, trip.originName, trip.destinationName, trip.gtaNumber, trip.last?.town].filter(Boolean).join(' ');

/** Na lista: primeiro quem está ao vivo, depois quem já mandou sinal. */
const rank = (trip: OpenTrip) => trip.live ? 0 : trip.last ? 1 : 2;

function Open({ data, readAt, offline }: { data: OpenTrips; readAt: number; offline: boolean }) {
  const { user, canRecord } = useAuth();
  const givesCode = useGivesCode();
  const drives = onlyDrives(user.roles);
  const now = useServerNow(data.generatedAt, readAt);
  const navigate = useNavigate();
  const [notice, setNotice] = useState<OpenTrip | null>(null);
  // O campo do alto procura nas fichas por quem, placa, origem, destino ou cidade.
  const { rows: found, query, clear } = usePageSearch(data.trips, wordsOf);
  const trips = [...found].sort((a, b) => rank(a) - rank(b));

  if (data.trips.length === 0) {
    return (
      <Card>
        <Empty title="Nenhuma viagem aberta">
          {drives ? 'Quando a fazenda montar um embarque com você de motorista, ele aparece aqui.' : 'Monte um embarque para acompanhar a viagem aqui.'}
        </Empty>
      </Card>
    );
  }

  const trucks: TruckMark[] = trips.flatMap((trip) => trip.last ? [{
    id: trip.shipmentId,
    at: [trip.last.lat, trip.last.lon] as [number, number],
    live: !offline && trip.live,
    label: `${trip.vehiclePlate ? `${trip.vehiclePlate}, ` : ''}${trip.originName} → ${trip.destinationName}`,
  }] : []);

  return (
    <div className="stack">
      {offline && <Notice tone="warn">Sem conexão com o servidor. A tela mostra o que já tinha chegado.</Notice>}
      {query && trips.length === 0 && (
        <Card><Empty title="Nenhuma viagem com essa busca" action={<Button onClick={clear}>Limpar a busca</Button>}>Tente a placa, o motorista ou a cidade.</Empty></Card>
      )}
      <ul className="routes-list" data-guia="viagens-lista">
        {trips.map((trip) => {
          const state = situation(trip, data.enabled, now, offline);
          const last = trip.last;
          const said = trip.notice;
          const reason = said ? reasonText(said.kind, said.reason) : '';
          // Próxima coisa: quanto falta e quando deve chegar.
          const next = [
            trip.leftKm !== null && `faltam ${km(trip.leftKm)} em linha reta`,
            trip.etaAt && `deve chegar por volta das ${time(trip.etaAt)}`,
            !trip.etaAt && trip.expectedArrival && `prevista para ${date(trip.expectedArrival)}`,
          ].filter(Boolean).join(', ');
          return (
            <li key={trip.shipmentId} className="card routes-trip">
              <p className="routes-who break">
                <strong>{trip.driverName ?? (trip.watch ? 'Sem motorista' : 'Chega de fora')}</strong>
                {trip.vehiclePlate && <span className="mono">{trip.vehiclePlate}</span>}
                <span>{plural(trip.animalCount, 'animal', 'animais')}</span>
              </p>
              <h2 className="break">{trip.originName} → {trip.destinationName}</h2>
              <p className={`routes-signal ${state.kind}`}>
                <i aria-hidden />
                <span>
                  {state.text}
                  {last && <span className="routes-block soft">{last.town ? `${last.town}, ` : ''}posição {since(last.recordedAt, now)}</span>}
                </span>
              </p>
              {next && <p>{next[0]!.toUpperCase() + next.slice(1)}.</p>}
              {said && (
                <p className="break">
                  <strong>{label(CHECKPOINTS, said.kind)}{reason ? `: ${reason.toLowerCase()}` : `: ${said.place}`}</strong>
                  <span className="soft small"> {dateTime(said.occurredAt)}</span>
                </p>
              )}
              <div className="routes-badges">
                {trip.late && <Badge tone="warn">Atrasado</Badge>}
                {!trip.gtaNumber && <Badge tone="warn">Sem GTA</Badge>}
              </div>
              <div className="routes-actions">
                <Button variant="primary" icon={Maximize2} onClick={() => navigate(`/viagens/${trip.shipmentId}`)}>Abrir viagem</Button>
                {givesCode && !!trip.driverId && !!trip.driverName && !!trip.driverAccess && (
                  <TripDriverCode driver={{ id: trip.driverId, name: trip.driverName, phone: trip.driverPhone }} linked={trip.driverAccess === 'ACCESS'} />
                )}
                {(drives || trip.originPropertyId === user.propertyId || trip.destinationPropertyId === user.propertyId) && canRecord('SHIPMENT_CHECKPOINT') && (
                  <Button className={drives ? 'routes-notify' : ''} data-guia="viagens-avisar" icon={MapPin} onClick={() => setNotice(trip)}>
                    {drives ? 'Avisar da viagem' : 'Registrar aviso'}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {trucks.length > 0 && (
        <div data-guia="viagens-mapa">
          <Card title="Todos os caminhões" flush>
            <LiveMap trucks={trucks} onPick={(id) => navigate(`/viagens/${id}`)} />
          </Card>
        </div>
      )}
      {notice && <CheckpointForm shipment={notice} onClose={() => setNotice(null)} />}
    </div>
  );
}

type TruckMark = { id: string; at: [number, number]; live: boolean; label: string };

/** Todos os caminhões num mapa; tocar num deles abre a viagem. */
function LiveMap({ trucks, onPick }: { trucks: TruckMark[]; onPick: (id: string) => void }) {
  const element = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLSpanElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layer = useRef(L.layerGroup());
  const fitted = useRef('');
  const pick = useRef(onPick);
  pick.current = onPick;
  const [noTiles, setNoTiles] = useState(false);

  useEffect(() => {
    const map = L.map(element.current!, { center: [-14.2, -51.9], zoom: 4 });
    addBaseMap(map, 'mapa', setNoTiles);
    layer.current.addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      fitted.current = '';
    };
  }, []);

  useEffect(() => {
    layer.current.clearLayers();
    for (const truck of trucks) {
      const icon = L.divIcon({ className: `routes-truck ${truck.live ? 'is-live' : ''}`, html: `<span>${figure.current!.innerHTML}</span>`, iconSize: [42, 42], iconAnchor: [21, 21] });
      L.marker(truck.at, { icon, title: truck.label, alt: truck.label }).on('click', () => pick.current(truck.id)).addTo(layer.current);
    }
    // Só enquadra de novo quando entra ou sai caminhão: quem mexeu no mapa não é puxado.
    const ids = trucks.map((truck) => truck.id).sort().join();
    if (fitted.current === ids) return;
    fitted.current = ids;
    mapRef.current!.fitBounds(L.latLngBounds(trucks.map((truck) => truck.at)), { padding: [40, 40], maxZoom: 11, animate: false });
  });

  return (
    <>
      <div ref={element} className="routes-map" role="region" aria-label="Mapa das viagens" />
      {noTiles && <div className="routes-note"><Notice tone="warn">O desenho do mapa não carregou. Confira a internet. A lista continua valendo.</Notice></div>}
      <span ref={figure} hidden><Truck size={24} /></span>
    </>
  );
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function duration(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 1) return 'menos de 1 h';
  return hours < 48 ? `${number(hours, 0)} h` : `${number(hours / 24, 1)} dias`;
}

function Numbers() {
  const farm = useAuth().user.propertyName;
  const query = useList<Stats>(['shipments', 'stats'], '/shipments/stats');
  return (
    <div className="routes-numbers">
      <Loaded query={query}>
        {(stats) => {
          const of = (...status: string[]) => stats.byStatus.filter((row) => status.includes(row.status)).reduce((sum, row) => sum + row.count, 0);
          if (stats.byStatus.length === 0) return null;
          const months = stats.byMonth.filter((row) => row.count > 0);
          return (
            <div className="stack">
              <p className="soft">Os números abaixo são de {farm}.</p>
              <section className="card stats" aria-label="Resumo das viagens">
                <Stat title="Em viagem" value={number(of('DISPATCHED'))} note={plural(stats.late, 'atrasada', 'atrasadas')} />
                <Stat title="Terminadas" value={number(of('RECEIVED', 'RECEIVED_WITH_DISCREPANCY'))} note={`${number(of('RECEIVED_WITH_DISCREPANCY'))} com diferença`} />
                <Stat title="Canceladas" value={number(of('CANCELLED'))} note="Desde o começo" />
                <Stat title="Tempo médio" value={duration(stats.averageHours)} note="Da saída até anotarem a chegada" />
              </section>
              <div className="grid-2">
                {months.length > 0 && (
                  <Card title="Viagens por mês">
                    <Bars rows={months.map((row) => ({ label: `${MONTHS[Number(row.month.slice(5)) - 1]}/${row.month.slice(2, 4)}`, value: row.count }))} />
                  </Card>
                )}
                {stats.byDestination.length > 0 && (
                  <Card title="Para onde foi"><Bars rows={stats.byDestination.map((row) => ({ label: row.name, value: row.count }))} /></Card>
                )}
                {stats.byCarrier.length > 0 && (
                  <Card title="Quem levou"><Bars rows={stats.byCarrier.map((row) => ({ label: row.name, value: row.count }))} /></Card>
                )}
              </div>
            </div>
          );
        }}
      </Loaded>
    </div>
  );
}

function Stat({ title, value, note }: { title: string; value: string; note: string }) {
  return (
    <div className="stat">
      <span>{title}</span>
      <strong>{value}</strong>
      <small className="soft">{note}</small>
    </div>
  );
}
