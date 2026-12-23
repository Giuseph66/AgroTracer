import 'leaflet/dist/leaflet.css';

import L from 'leaflet';
import { Maximize2, Minimize2, Scan } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Truck } from '../../ui/field-icons';
import { Button, Notice } from '../../ui/kit';
import { itemTitle, span, type Item } from './journey';

/** Texto de gente vai como texto, nunca como HTML. */
const text = (value: string) => Object.assign(document.createElement('span'), { textContent: value });

type Spot = [number, number];
export type MapFocus = { id: string; at: Spot; nonce: number };

type Props = {
  lines: { dashed: boolean; points: Spot[] }[];
  items: Item[];
  origin: { at: Spot; name: string } | null;
  destination: { at: Spot; name: string } | null;
  truck: { at: Spot; heading: number | null; kind: 'live' | 'stop' | 'old' | 'none'; label: string } | null;
  focus: MapFocus | null;
};

/** O mapa de uma viagem: só muda o que mudou, sem pular de lugar a cada leitura. */
export function TripMap({ lines, items, origin, destination, truck, focus }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const element = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLSpanElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const roadLayer = useRef(L.layerGroup());
  const markLayer = useRef(L.layerGroup());
  const truckMarker = useRef<L.Marker | null>(null);
  const stops = useRef(new Map<string, L.Layer>());
  const fitted = useRef(false);
  const [full, setFull] = useState(false);
  const [noTiles, setNoTiles] = useState(false);

  const everything = (): Spot[] => [
    ...lines.flatMap((line) => line.points),
    ...[origin?.at, truck?.at].filter((at): at is Spot => !!at),
  ];
  const fit = () => {
    // Com o caminhão na estrada o destino também entra: mostra quanto falta.
    const points = [...everything(), ...(destination ? [destination.at] : [])];
    if (points.length) mapRef.current?.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 14, animate: false });
  };

  useEffect(() => {
    const map = L.map(element.current!, { center: [-14.2, -51.9], zoom: 4 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap', maxZoom: 19 })
      .on('tileerror', () => setNoTiles(true))
      .on('tileload', () => setNoTiles(false))
      .addTo(map);
    L.control.scale({ imperial: false }).addTo(map);
    roadLayer.current.addTo(map);
    markLayer.current.addTo(map);
    mapRef.current = map;
    const watch = new ResizeObserver(() => map.invalidateSize());
    watch.observe(element.current!);
    return () => {
      watch.disconnect();
      map.remove();
      truckMarker.current = null;
      fitted.current = false;
    };
  }, []);

  const roadKey = `${lines.length}:${lines.reduce((sum, line) => sum + line.points.length, 0)}:${lines.at(-1)?.points.at(-1)?.join()}`;
  useEffect(() => {
    roadLayer.current.clearLayers();
    for (const line of lines) {
      // Por baixo um contorno claro: a linha aparece em cima de qualquer desenho do mapa.
      if (!line.dashed) L.polyline(line.points, { className: 'trip-casing', interactive: false }).addTo(roadLayer.current);
      L.polyline(line.points, { className: line.dashed ? 'trip-gap' : 'trip-line', interactive: line.dashed })
        .bindTooltip(text('Trecho sem sinal: a linha só liga o antes ao depois'), { sticky: true })
        .addTo(roadLayer.current);
    }
  }, [roadKey]);

  const marks = items.filter((item) => item.lat !== null && item.lon !== null
    && (item.kind === 'STOPPED' || item.kind === 'PROBLEM' || item.kind === 'PASSED'));
  const marksKey = JSON.stringify([marks.map((item) => [item.id, item.minutes, item.ongoing, item.reason]), origin?.at, destination?.at]);
  useEffect(() => {
    markLayer.current.clearLayers();
    stops.current.clear();
    const end = (at: Spot, name: string, kind: string) =>
      L.circleMarker(at, { radius: 10, className: `trip-dot ${kind}` })
        .bindTooltip(text(name), { permanent: true, direction: 'bottom', offset: [0, 8], className: 'trip-tag' })
        .addTo(markLayer.current);
    if (origin) end(origin.at, `Saída: ${origin.name}`, 'origin');
    if (destination) end(destination.at, `Destino: ${destination.name}`, 'destination');
    for (const item of marks) {
      const title = [itemTitle(item), item.minutes ? span(item.minutes) : ''].filter(Boolean).join(', ');
      const marker = item.kind === 'PASSED'
        ? L.circleMarker([item.lat!, item.lon!], { radius: 5, className: 'trip-dot passed' }).bindTooltip(text(title))
        : L.marker([item.lat!, item.lon!], {
          icon: L.divIcon({ className: `trip-stop ${item.kind === 'PROBLEM' ? 'problem' : ''}`, html: `<span>${item.kind === 'PROBLEM' ? '!' : 'P'}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
          title,
        }).bindTooltip(text(title), { direction: 'top', offset: [0, -14], className: 'trip-tag' });
      marker.bindPopup(text(title)).addTo(markLayer.current);
      stops.current.set(item.id, marker);
    }
  }, [marksKey]);

  useEffect(() => {
    const map = mapRef.current!;
    if (!truck) {
      truckMarker.current?.remove();
      truckMarker.current = null;
      return;
    }
    let marker = truckMarker.current;
    if (!marker) {
      const icon = L.divIcon({
        className: 'trip-truck',
        html: `<i></i><span>${figure.current!.innerHTML}</span>`,
        iconSize: [48, 48], iconAnchor: [24, 24],
      });
      marker = truckMarker.current = L.marker(truck.at, { icon, zIndexOffset: 1000, alt: 'Caminhão' }).addTo(map);
      marker.bindTooltip('', { permanent: true, direction: 'top', offset: [0, -28], className: 'trip-tag now' });
    }
    const from = marker.getLatLng();
    // Acompanha quem estava na tela e saiu dela; quem olha outro lugar não é puxado.
    if (!from.equals(truck.at) && map.getBounds().contains(from) && !map.getBounds().contains(truck.at)) map.panTo(truck.at);
    marker.setLatLng(truck.at);
    marker.setTooltipContent(text(truck.label));
    const node = marker.getElement()!;
    node.classList.toggle('is-live', truck.kind === 'live');
    node.classList.toggle('is-stop', truck.kind === 'stop');
    node.classList.toggle('no-heading', truck.heading === null);
    node.style.setProperty('--heading', `${truck.heading ?? 0}deg`);
  });

  useEffect(() => {
    if (fitted.current || !(everything().length || destination)) return;
    fitted.current = true;
    fit();
  });

  useEffect(() => {
    if (!focus) return;
    mapRef.current!.setView(focus.at, 14, { animate: true });
    (stops.current.get(focus.id) as L.Marker | undefined)?.openPopup();
    frame.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [focus?.nonce]);

  useEffect(() => {
    if (!full) return;
    document.body.style.overflow = 'hidden';
    const leave = (event: KeyboardEvent) => event.key === 'Escape' && setFull(false);
    addEventListener('keydown', leave);
    return () => {
      document.body.style.overflow = '';
      removeEventListener('keydown', leave);
    };
  }, [full]);

  return (
    <div ref={frame} className={`trip-map ${full ? 'full' : ''}`}>
      <div ref={element} className="trip-canvas" role="region" aria-label="Mapa da viagem" />
      <div className="trip-tools">
        <Button small icon={full ? Minimize2 : Maximize2} onClick={() => setFull(!full)}>{full ? 'Sair da tela toda' : 'Mapa na tela toda'}</Button>
        <Button small icon={Scan} onClick={fit}>Ver o caminho todo</Button>
        {truck && <Button small onClick={() => mapRef.current!.setView(truck.at, 14)}>Ir ao caminhão</Button>}
      </div>
      <span ref={figure} hidden><Truck size={26} /></span>
      {noTiles && <div className="trip-note"><Notice tone="warn">O desenho do mapa não carregou. Confira a internet.</Notice></div>}
    </div>
  );
}
