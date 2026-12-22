import 'leaflet/dist/leaflet.css';
import './routes.css';

import { useQueries } from '@tanstack/react-query';
import L from 'leaflet';
import { ExternalLink, MapPin, Truck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { onlyDrives } from '../lib/driver';
import { date, dateTime, number, plural } from '../lib/format';
import { loadedCount } from '../lib/describe';
import { CHECKPOINTS, label } from '../lib/labels';
import { useList, useShipments } from '../lib/queries';
import type { Shipment, ShipmentDetail } from '../lib/types';
import { Bars } from '../ui/charts';
import { Badge, Button, Card, Empty, Loaded, Notice, PageHead } from '../ui/kit';
import { CheckpointForm } from './shipments';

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
  const shipments = useShipments();
  const drives = onlyDrives(useAuth().user.roles);
  return (
    <>
      <PageHead title="Viagens" actions={!drives && <Link className="btn" to="/embarques">Abrir embarques</Link>}>
        {drives
          ? 'Suas viagens abertas. Toque em Avisar da viagem para contar onde você está.'
          : 'Onde está cada carga, pelo que as pessoas informaram. Não é rastreador ao vivo.'}
      </PageHead>
      <Loaded query={shipments}>{(list) => <Open shipments={list.filter((item) => item.status === 'DISPATCHED')} />}</Loaded>
      {/* Os números são da fazenda: a API não entrega a quem só dirige. */}
      {!drives && <Numbers />}
    </>
  );
}

function Open({ shipments }: { shipments: Shipment[] }) {
  const { user, canRecord } = useAuth();
  const drives = onlyDrives(user.roles);
  const [chosen, setChosen] = useState<string | null>(null);
  const [notice, setNotice] = useState<Shipment | null>(null);
  const mapArea = useRef<HTMLDivElement>(null);
  // O mapa precisa dos pontos, que só vêm no detalhe de cada viagem.
  const details = useQueries({
    queries: shipments.map((item) => ({
      queryKey: ['shipments', item.shipmentId],
      queryFn: () => get<ShipmentDetail>(`/shipments/${item.shipmentId}`),
    })),
  });
  const loading = details.some((query) => query.isPending);
  const failed = details.filter((query) => query.isError);
  const loaded = details.flatMap((query) => query.data ? [query.data] : []);
  const stamp = details.map((query) => query.dataUpdatedAt).join();
  const shown = loaded.filter((item) => !chosen || item.shipmentId === chosen);
  const trips = useMemo(() => shown.map(points).filter((list) => list.length > 0), [stamp, chosen]);

  if (shipments.length === 0) {
    return (
      <Card>
        <Empty title="Nenhuma viagem aberta">
          {drives ? 'Quando a fazenda montar um embarque com você de motorista, ele aparece aqui.' : 'Monte um embarque para acompanhar a viagem aqui.'}
        </Empty>
      </Card>
    );
  }

  return (
    <div className="stack">
      <div ref={mapArea}>
        <Card title="Mapa dos pontos informados" flush action={chosen && <Button small onClick={() => setChosen(null)}>Mostrar todas</Button>}>
          {failed.length > 0 && (
            <div className="routes-note">
              <Notice tone="warn">
                Não deu para carregar os pontos de {plural(failed.length, 'viagem', 'viagens')}.{' '}
                <Button small onClick={() => failed.forEach((query) => void query.refetch())}>Tentar de novo</Button>
              </Notice>
            </div>
          )}
          {loading ? <p className="routes-note soft">Buscando os pontos…</p>
            : trips.length > 0 ? <TripMap trips={trips} />
              : failed.length === 0 && (
                <p className="routes-note">
                  {chosen ? 'Esta viagem não tem ponto no mapa.' : 'Nenhuma viagem aberta tem ponto no mapa.'} Ele aparece quando a fazenda,
                  o destino ou um aviso tiver a localização marcada. A lista abaixo mostra o que já foi informado.
                </p>
              )}
        </Card>
      </div>

      <div className="routes-list">
        {shipments.map((item) => {
          const last = item.lastCheckpoint;
          const maps = mapsLink(item);
          // Para quem dirige a lista já vem só com as viagens dele, de qualquer fazenda.
          const mine = drives || item.originPropertyId === user.propertyId || item.destinationPropertyId === user.propertyId;
          return (
            <section key={item.shipmentId} className={`card routes-trip ${chosen === item.shipmentId ? 'routes-chosen' : ''}`}>
              <div className="routes-head">
                <Truck size={20} aria-hidden />
                <h2 className="break">{item.originName} → {item.destinationName}</h2>
              </div>
              <div className="routes-badges">
                {item.late && <Badge tone="warn">Atrasado</Badge>}
                {!item.gtaNumber && <Badge tone="warn">Sem GTA</Badge>}
                <Badge>{plural(item.animalCount, 'animal', 'animais')}</Badge>
                {item.vehiclePlate && <Badge><span className="mono">{item.vehiclePlate}</span></Badge>}
              </div>
              <p className="soft small">
                Saiu em {dateTime(item.dispatchedAt)}
                {item.expectedArrival && `. Previsão de chegada ${date(item.expectedArrival)}`}
                {item.driverName && `. Motorista ${item.driverName}`}
              </p>
              <p className="break">
                {last
                  ? (
                    <>
                      <strong>{label(CHECKPOINTS, last.kind)}: {last.place}</strong>
                      {loadedCount(last) && <span>, {loadedCount(last)}</span>}
                      <span className="soft small"> {dateTime(last.occurredAt)}</span>
                    </>
                  )
                  : <span className="soft">Nenhum aviso da estrada ainda.</span>}
                {last?.note && <span className="routes-block">{last.note}</span>}
              </p>
              <div className="routes-actions">
                {mine && canRecord('SHIPMENT_CHECKPOINT') && (
                  <Button variant="primary" className={drives ? 'routes-notify' : ''} icon={MapPin} onClick={() => setNotice(item)}>
                    {drives ? 'Avisar da viagem' : 'Registrar aviso'}
                  </Button>
                )}
                <Button
                  onClick={() => {
                    setChosen(item.shipmentId);
                    mapArea.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  }}
                >
                  Ver no mapa
                </Button>
                {maps && (
                  <a className="btn" href={maps} target="_blank" rel="noreferrer">
                    <ExternalLink size={18} aria-hidden />Ver rota no Google Maps
                  </a>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {notice && <CheckpointForm shipment={notice} onClose={() => setNotice(null)} />}
    </div>
  );
}

/** Só nomes de município saem para o Google: coordenada da fazenda não (AGENTS §3.6). */
function mapsLink(item: Shipment): string | null {
  if (!item.originMunicipality || !item.destinationMunicipality) return null;
  const place = (city: string, uf: string | null) => encodeURIComponent([city, uf, 'Brasil'].filter(Boolean).join(', '));
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${place(item.originMunicipality, item.originUf)}&destination=${place(item.destinationMunicipality, item.destinationUf)}`;
}

type Point = { at: [number, number]; text: string; kind: 'origin' | 'notice' | 'destination' };

function points(trip: ShipmentDetail): Point[] {
  const list: Point[] = [];
  const add = (lat: number | null, lon: number | null, text: string, kind: Point['kind']) => {
    if (lat !== null && lon !== null) list.push({ at: [lat, lon], text, kind });
  };
  add(trip.originLat, trip.originLon, `Saída: ${trip.originName}`, 'origin');
  for (const item of trip.checkpoints) {
    const what = [`${label(CHECKPOINTS, item.kind)}: ${item.place}`, loadedCount(item), dateTime(item.occurredAt)];
    add(item.lat, item.lon, what.filter(Boolean).join(', '), 'notice');
  }
  add(trip.destinationLat, trip.destinationLon, `Destino: ${trip.destinationName}`, 'destination');
  return list;
}

function TripMap({ trips }: { trips: Point[][] }) {
  const element = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layer = useRef(L.layerGroup());
  const [noTiles, setNoTiles] = useState(false);

  useEffect(() => {
    const map = L.map(element.current!, { center: [-14.2, -51.9], zoom: 4 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap', maxZoom: 19 })
      .on('tileerror', () => setNoTiles(true))
      .on('tileload', () => setNoTiles(false))
      .addTo(map);
    layer.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
    };
  }, []);

  useEffect(() => {
    layer.current.clearLayers();
    for (const trip of trips) {
      if (trip.length > 1) L.polyline(trip.map((point) => point.at), { className: 'routes-line' }).addTo(layer.current);
      for (const point of trip) {
        // Texto do aviso vai como texto, nunca como HTML.
        const tip = document.createElement('span');
        tip.textContent = point.text;
        L.circleMarker(point.at, { radius: 9, className: `routes-dot routes-${point.kind}` }).bindTooltip(tip).addTo(layer.current);
      }
    }
    mapRef.current!.fitBounds(L.latLngBounds(trips.flat().map((point) => point.at)), { padding: [40, 40], maxZoom: 12, animate: false });
  }, [trips]);

  return (
    <>
      {noTiles && <div className="routes-note"><Notice tone="warn">O desenho do mapa não carregou. Confira a internet. A lista abaixo continua valendo.</Notice></div>}
      <div ref={element} className="routes-map" role="region" aria-label="Mapa dos pontos informados" />
      <p className="routes-note small soft">
        <span className="routes-key routes-origin" />Saída <span className="routes-key routes-notice" />Aviso <span className="routes-key routes-destination" />Destino.
        A linha tracejada liga os pontos, não é o caminho da estrada.
      </p>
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
