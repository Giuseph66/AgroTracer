import 'leaflet/dist/leaflet.css';
import './routes.css';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import L from 'leaflet';
import { ExternalLink, MapPin } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { onlyDrives } from '../lib/driver';
import { ago, date, dateTime, number, plural } from '../lib/format';
import { loadedCount } from '../lib/describe';
import { CHECKPOINTS, label } from '../lib/labels';
import { useList, useShipments } from '../lib/queries';
import { inSupport } from '../lib/support';
import type { Shipment, ShipmentDetail } from '../lib/types';
import { Bars } from '../ui/charts';
import { Truck } from '../ui/field-icons';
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

type Fix = { lat: number; lon: number; recordedAt: string; speedKmh: number | null };
type LiveTrip = {
  shipmentId: string;
  /** Falso: a viagem chega de outra fazenda e quem acompanha é ela. */
  watch: boolean;
  driver: 'NONE' | 'NO_ACCESS' | 'ACCESS' | null;
  last: Fix | null;
  live: boolean;
};
type Live = { enabled: boolean; trips: LiveTrip[] };
type Track = { points: Fix[]; last: Fix | null; distanceKm: number; live: boolean; cursor: string | null };

const EVERY = 12_000;

export function RoutesPage() {
  const shipments = useShipments();
  const drives = onlyDrives(useAuth().user.roles);
  return (
    <>
      <PageHead title="Viagens" actions={!drives && <Link className="btn" to="/embarques">Abrir embarques</Link>}>
        {drives
          ? 'Suas viagens abertas. Toque em Avisar da viagem para contar onde você está.'
          : 'Onde está cada caminhão, pelo celular do motorista. Sem internet na estrada, o caminho chega depois.'}
      </PageHead>
      <Loaded query={shipments}>{(list) => <Open shipments={list.filter((item) => item.status === 'DISPATCHED')} />}</Loaded>
      {/* Os números são da fazenda: a API não entrega a quem só dirige. */}
      {!drives && <Numbers />}
    </>
  );
}

/** Caminho já andado: a cada leitura só vem o que chegou depois da anterior. */
function useTrack(shipmentId: string | undefined) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ['track', shipmentId],
    enabled: !!shipmentId,
    refetchInterval: EVERY,
    queryFn: async () => {
      const old = client.getQueryData<Track>(['track', shipmentId]);
      // Com pouca coisa na tela lê tudo de novo: o primeiro ponto do GPS pode sair errado.
      const since = old?.cursor && old.points.length > 3 ? old.cursor : null;
      const { data } = await get<{ data: Track }>(
        `/shipments/${shipmentId}/track${since ? `?since=${encodeURIComponent(since)}` : ''}`);
      if (!since) return data;
      const points = new Map([...old!.points, ...data.points].map((point) => [point.recordedAt, point]));
      return { ...data, points: [...points.values()].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt)) };
    },
  });
}

function Open({ shipments }: { shipments: Shipment[] }) {
  const { user, canRecord, can } = useAuth();
  const drives = onlyDrives(user.roles);
  const client = useQueryClient();
  // Nulo: ainda não escolheu. Vazio: olhando todos os caminhões.
  const [chosen, setChosen] = useState<string | null>(null);
  const [fit, setFit] = useState(0);
  const [notice, setNotice] = useState<Shipment | null>(null);
  const mapArea = useRef<HTMLDivElement>(null);

  const live = useQuery({
    queryKey: ['tracking-live'],
    queryFn: async () => (await get<{ data: Live }>('/tracking/live')).data,
    refetchInterval: EVERY,
  });
  // Sem conexão, o que está na tela é passado: nada aparece como ao vivo.
  const offline = live.isError || live.fetchStatus === 'paused';
  const of = (id: string) => live.data?.trips.find((trip) => trip.shipmentId === id);

  const selected = shipments.find((item) => item.shipmentId === chosen);
  const detail = useQuery({
    queryKey: ['shipments', selected?.shipmentId],
    enabled: !!selected,
    refetchInterval: 60_000,
    queryFn: () => get<ShipmentDetail>(`/shipments/${selected!.shipmentId}`),
  });
  const watched = selected && of(selected.shipmentId)?.watch ? selected.shipmentId : undefined;
  const track = useTrack(watched);

  useEffect(() => {
    if (chosen !== null || !live.data) return;
    const first = live.data.trips.find((trip) => trip.live) ?? live.data.trips.find((trip) => trip.last);
    setChosen(first?.shipmentId ?? shipments[0]?.shipmentId ?? '');
  }, [chosen, live.data, shipments]);

  // Viagem que saiu ou chegou enquanto a tela estava aberta: busca a lista de novo.
  const liveIds = live.data?.trips.map((trip) => trip.shipmentId).sort().join();
  useEffect(() => {
    if (liveIds !== undefined && liveIds !== shipments.map((item) => item.shipmentId).sort().join()) {
      void client.invalidateQueries({ queryKey: ['shipments'], exact: true });
    }
  }, [liveIds]);

  if (shipments.length === 0) {
    return (
      <Card>
        <Empty title="Nenhuma viagem aberta">
          {drives ? 'Quando a fazenda montar um embarque com você de motorista, ele aparece aqui.' : 'Monte um embarque para acompanhar a viagem aqui.'}
        </Empty>
      </Card>
    );
  }

  /** A leitura do caminho pode estar um passo à frente da lista: vale a mais nova. */
  const lastOf = (id: string) => {
    const summary = of(id)?.last ?? null;
    const own = id === watched ? track.data?.last ?? null : null;
    return own && (!summary || own.recordedAt > summary.recordedAt) ? own : summary;
  };
  const trucks: TruckMark[] = shipments.flatMap((item) => {
    const last = lastOf(item.shipmentId);
    return last ? [{
      id: item.shipmentId,
      at: [last.lat, last.lon] as [number, number],
      live: !offline && !!of(item.shipmentId)?.live,
      label: `${item.vehiclePlate ? `${item.vehiclePlate}, ` : ''}${item.originName} → ${item.destinationName}`,
    }] : [];
  });
  const dots = selected && detail.data ? points(detail.data) : [];
  const path: [number, number][] = watched ? track.data?.points.map((point) => [point.lat, point.lon]) ?? [] : [];
  const ready = !live.isPending && chosen !== null && (!selected || (!detail.isPending && (!watched || !track.isPending)));
  const nothing = ready && !dots.length && !path.length && !(selected ? trucks.some((truck) => truck.id === chosen) : trucks.length);

  const show = (id: string) => {
    setChosen(id);
    setFit((current) => current + 1);
    mapArea.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  return (
    <div className="stack">
      {offline && <Notice tone="warn">Sem conexão com o servidor. O mapa mostra o que já tinha chegado.</Notice>}
      <div className="routes-live">
        <div className="routes-stage" ref={mapArea} data-guia="viagens-mapa">
          <Card
            title={selected ? `${selected.originName} → ${selected.destinationName}` : 'Todos os caminhões'}
            flush
            action={selected && shipments.length > 1 && <Button small onClick={() => show('')}>Ver todos</Button>}
          >
            <LiveMap
              trucks={trucks} chosen={selected?.shipmentId ?? ''} dots={dots} path={path}
              fitKey={`${chosen}:${fit}`} ready={ready} onPick={show}
            />
            {(detail.isError || track.isError) && selected && (
              <div className="routes-note">
                <Notice tone="warn">
                  Não deu para carregar o caminho desta viagem.{' '}
                  <Button small onClick={() => { void detail.refetch(); if (watched) void track.refetch(); }}>Tentar de novo</Button>
                </Notice>
              </div>
            )}
            {nothing && (
              <p className="routes-note">
                {selected ? 'Esta viagem ainda não tem ponto no mapa.' : 'Nenhuma viagem aberta tem ponto no mapa ainda.'}{' '}
                {selected && of(selected.shipmentId)?.watch === false
                  ? 'Quem acompanha este caminhão é a fazenda de origem.'
                  : 'Ele aparece quando o celular do motorista mandar a posição.'}
              </p>
            )}
            {(dots.length > 0 || path.length > 1) && (
              <p className="routes-note small soft">
                {path.length > 1 && <><span className="routes-key routes-walked" />Caminho andado </>}
                <span className="routes-key routes-origin" />Saída <span className="routes-key routes-notice" />Aviso <span className="routes-key routes-destination" />Destino
                {path.length < 2 && dots.length > 1 && '. A linha tracejada só liga os pontos, não é a estrada'}
              </p>
            )}
          </Card>
        </div>

        <div className="routes-panel">
          {[...shipments].sort((a, b) => rank(of(a.shipmentId)) - rank(of(b.shipmentId))).map((item) => {
            const notices = item.lastCheckpoint;
            const maps = mapsLink(item);
            const open = item.shipmentId === selected?.shipmentId;
            const trip = of(item.shipmentId);
            const last = lastOf(item.shipmentId);
            const places = open ? dots : [];
            const sign = signal(trip, last, live.data?.enabled ?? true, offline, near(last, places), drives);
            const goal = places.find((point) => point.kind === 'destination');
            const left = last && goal ? L.latLng(last.lat, last.lon).distanceTo(goal.at) / 1000 : null;
            const walked = open && watched && (track.data?.points.length ?? 0) > 1 ? track.data!.distanceKm : null;
            // Para quem dirige a lista já vem só com as viagens dele, de qualquer fazenda.
            const mine = drives || item.originPropertyId === user.propertyId || item.destinationPropertyId === user.propertyId;
            return (
              <section key={item.shipmentId} className={`card routes-trip ${open ? 'routes-chosen' : ''}`} data-guia="viagens-lista">
                <div className="routes-head">
                  <Truck size={22} aria-hidden />
                  <h2 className="break">{item.originName} → {item.destinationName}</h2>
                </div>
                {(item.driverName || item.vehiclePlate) && (
                  <p className="routes-who break">
                    {item.driverName ?? 'Sem motorista'}
                    {item.vehiclePlate && <span className="mono">{item.vehiclePlate}</span>}
                  </p>
                )}
                <p className={`routes-signal ${sign.kind}`}><i aria-hidden />{sign.text}</p>
                {trip?.driver === 'NO_ACCESS' && !last && can('users.manage') && !inSupport(user) && (
                  <Link className="routes-give" to="/frota?aba=motoristas">Dar acesso na tela Frota</Link>
                )}
                {(walked !== null || left !== null) && (
                  <div className="routes-measures">
                    {walked !== null && <div><strong>{number(walked, walked < 10 ? 1 : 0)} km</strong><span className="soft small">já andou</span></div>}
                    {left !== null && (
                      <div>
                        <strong>{left < 1 ? 'Menos de 1' : number(left, left < 10 ? 1 : 0)} km</strong>
                        <span className="soft small">até o destino, em linha reta</span>
                      </div>
                    )}
                  </div>
                )}
                <div className="routes-badges">
                  {item.late && <Badge tone="warn">Atrasado</Badge>}
                  {!item.gtaNumber && <Badge tone="warn">Sem GTA</Badge>}
                  <Badge>{plural(item.animalCount, 'animal', 'animais')}</Badge>
                </div>
                <p className="soft small">
                  Saiu em {dateTime(item.dispatchedAt)}
                  {item.expectedArrival && `. Previsão de chegada ${date(item.expectedArrival)}`}
                </p>
                <p className="break">
                  {notices
                    ? (
                      <>
                        <strong>{label(CHECKPOINTS, notices.kind)}: {notices.place}</strong>
                        {loadedCount(notices) && <span>, {loadedCount(notices)}</span>}
                        <span className="soft small"> {dateTime(notices.occurredAt)}</span>
                      </>
                    )
                    : <span className="soft">Nenhum aviso da estrada ainda.</span>}
                  {notices?.note && <span className="routes-block">{notices.note}</span>}
                </p>
                <div className="routes-actions">
                  {mine && canRecord('SHIPMENT_CHECKPOINT') && (
                    <Button variant="primary" className={drives ? 'routes-notify' : ''} data-guia="viagens-avisar" icon={MapPin} onClick={() => setNotice(item)}>
                      {drives ? 'Avisar da viagem' : 'Registrar aviso'}
                    </Button>
                  )}
                  <Button aria-pressed={open} onClick={() => show(item.shipmentId)}>Ver no mapa</Button>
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
      </div>
      {notice && <CheckpointForm shipment={notice} onClose={() => setNotice(null)} />}
    </div>
  );
}

/** Na lista: primeiro quem está ao vivo, depois quem já mandou sinal. */
const rank = (trip: LiveTrip | undefined) => trip?.live ? 0 : trip?.last ? 1 : 2;

/** Diz de onde vem (ou por que não vem) a posição, sem inventar lugar. */
function signal(trip: LiveTrip | undefined, last: Fix | null, enabled: boolean, offline: boolean, place: string | null, drives: boolean) {
  const say = (kind: 'live' | 'old' | 'none', text: string) => ({ kind, text });
  if (!trip) return say('none', offline ? 'Sem conexão: não dá para saber onde está.' : 'Procurando o sinal…');
  if (!trip.watch) return say('none', 'Quem acompanha este caminhão é a fazenda de origem.');
  if (last) {
    const where = place ? `, perto de ${place}` : '';
    if (trip.live && !offline) {
      const speed = last.speedKmh === null ? '' : last.speedKmh < 1 ? ', parado' : `, a ${number(last.speedKmh)} km/h`;
      return say('live', `Ao vivo${speed}${where}`);
    }
    return say('old', `Último sinal ${ago(last.recordedAt)}${where}${enabled ? '' : '. O rastreio está desligado'}`);
  }
  if (!enabled) return say('none', 'O rastreio está desligado nos Ajustes.');
  if (trip.driver === 'NONE') return say('none', 'Viagem sem motorista escolhido.');
  if (trip.driver === 'NO_ACCESS') return say('none', 'Motorista sem acesso ao aplicativo.');
  return say('none', drives
    ? 'Seu celular ainda não mandou a posição. Abra o aplicativo.'
    : 'O motorista tem acesso, mas o celular ainda não mandou a posição.');
}

/** Só nomes que já estão na viagem, a até 3 km. */
function near(last: Fix | null, places: Point[]): string | null {
  if (!last) return null;
  const at = L.latLng(last.lat, last.lon);
  const [closest] = places.map((point) => ({ name: point.name, meters: at.distanceTo(point.at) }))
    .sort((a, b) => a.meters - b.meters);
  return closest && closest.meters < 3000 ? closest.name : null;
}

/** Só nomes de município saem para o Google: coordenada da fazenda não (AGENTS §3.6). */
function mapsLink(item: Shipment): string | null {
  if (!item.originMunicipality || !item.destinationMunicipality) return null;
  const place = (city: string, uf: string | null) => encodeURIComponent([city, uf, 'Brasil'].filter(Boolean).join(', '));
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${place(item.originMunicipality, item.originUf)}&destination=${place(item.destinationMunicipality, item.destinationUf)}`;
}

type Point = { at: [number, number]; name: string; text: string; kind: 'origin' | 'notice' | 'destination' };

function points(trip: ShipmentDetail): Point[] {
  const list: Point[] = [];
  const add = (lat: number | null, lon: number | null, name: string, text: string, kind: Point['kind']) => {
    if (lat !== null && lon !== null) list.push({ at: [lat, lon], name, text, kind });
  };
  add(trip.originLat, trip.originLon, trip.originName, `Saída: ${trip.originName}`, 'origin');
  for (const item of trip.checkpoints) {
    const what = [`${label(CHECKPOINTS, item.kind)}: ${item.place}`, loadedCount(item), dateTime(item.occurredAt)];
    add(item.lat, item.lon, item.place, what.filter(Boolean).join(', '), 'notice');
  }
  add(trip.destinationLat, trip.destinationLon, trip.destinationName ?? 'destino', `Destino: ${trip.destinationName}`, 'destination');
  return list;
}

type TruckMark = { id: string; at: [number, number]; live: boolean; label: string };

/** Texto de gente vai como texto, nunca como HTML. */
const tip = (text: string) => Object.assign(document.createElement('span'), { textContent: text });

/** O mapa fica de pé entre as leituras: só muda o que mudou, sem pular de lugar. */
function LiveMap({ trucks, chosen, dots, path, fitKey, ready, onPick }: {
  trucks: TruckMark[];
  chosen: string;
  dots: Point[];
  path: [number, number][];
  fitKey: string;
  ready: boolean;
  onPick: (id: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLSpanElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const dotLayer = useRef(L.layerGroup());
  const pathLine = useRef(L.polyline([], { className: 'routes-path', interactive: false }));
  const fitted = useRef('');
  const pick = useRef(onPick);
  pick.current = onPick;
  const [noTiles, setNoTiles] = useState(false);

  /** Durante o zoom o Leaflet reposiciona tudo: o deslizar atrapalharia. */
  const settle = () => markers.current.forEach((marker) => marker.getElement()?.classList.remove('routes-moving'));

  useEffect(() => {
    const map = L.map(element.current!, { center: [-14.2, -51.9], zoom: 4 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap', maxZoom: 19 })
      .on('tileerror', () => setNoTiles(true))
      .on('tileload', () => setNoTiles(false))
      .addTo(map);
    pathLine.current.addTo(map);
    dotLayer.current.addTo(map);
    map.on('zoomstart viewreset', settle);
    mapRef.current = map;
    return () => {
      map.remove();
      markers.current.clear();
      fitted.current = '';
    };
  }, []);

  const dotsKey = JSON.stringify(dots);
  useEffect(() => {
    dotLayer.current.clearLayers();
    // Sem caminho gravado, a linha tracejada mostra a ordem dos pontos informados.
    if (path.length < 2 && dots.length > 1) {
      L.polyline(dots.map((point) => point.at), { className: 'routes-line', interactive: false }).addTo(dotLayer.current);
    }
    for (const point of dots) {
      L.circleMarker(point.at, { radius: 9, className: `routes-dot routes-${point.kind}` }).bindTooltip(tip(point.text)).addTo(dotLayer.current);
    }
  }, [dotsKey, path.length < 2]);

  useEffect(() => {
    pathLine.current.setLatLngs(path);
  }, [path.length, path[path.length - 1]?.join()]);

  useEffect(() => {
    const map = mapRef.current!;
    for (const [id, marker] of markers.current) {
      if (!trucks.some((truck) => truck.id === id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    for (const truck of trucks) {
      let marker = markers.current.get(truck.id);
      if (!marker) {
        const icon = L.divIcon({ className: 'routes-truck', html: `<span>${figure.current!.innerHTML}</span>`, iconSize: [42, 42], iconAnchor: [21, 21] });
        marker = L.marker(truck.at, { icon, title: truck.label, alt: truck.label }).on('click', () => pick.current(truck.id)).addTo(map);
        const node = marker.getElement()!;
        // O fim da transição da figura de dentro também chega aqui: só o do marcador conta.
        node.addEventListener('transitionend', (event) => event.target === node && node.classList.remove('routes-moving'));
        markers.current.set(truck.id, marker);
      }
      const from = marker.getLatLng();
      const node = marker.getElement()!;
      if (!from.equals(truck.at)) {
        // A figura olha para onde o caminhão está indo.
        if (from.lng !== truck.at[1]) node.classList.toggle('is-west', truck.at[1] < from.lng);
        const follow = truck.id === chosen && map.getBounds().contains(from) && !map.getBounds().contains(truck.at);
        node.classList.add('routes-moving');
        marker.setLatLng(truck.at);
        if (follow) map.panTo(truck.at);
      }
      node.classList.toggle('is-live', truck.live);
      node.classList.toggle('is-chosen', truck.id === chosen);
      node.classList.toggle('is-other', !!chosen && truck.id !== chosen);
      marker.setZIndexOffset(truck.id === chosen ? 1000 : 0);
    }
  });

  useEffect(() => {
    if (!ready || fitted.current === fitKey) return;
    const all: [number, number][] = [
      ...dots.map((point) => point.at), ...path,
      ...trucks.filter((truck) => !chosen || truck.id === chosen).map((truck) => truck.at),
    ];
    // Viagem sem ponto nenhum: mostra onde estão os outros caminhões.
    const bounds = all.length ? all : trucks.map((truck) => truck.at);
    if (!bounds.length) return;
    fitted.current = fitKey;
    settle();
    mapRef.current!.fitBounds(L.latLngBounds(bounds), { padding: [40, 40], maxZoom: 13, animate: false });
  });

  return (
    <>
      <div ref={element} className="routes-map" role="region" aria-label="Mapa das viagens" />
      {noTiles && <div className="routes-note"><Notice tone="warn">O desenho do mapa não carregou. Confira a internet. Os pontos e a lista continuam valendo.</Notice></div>}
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
