/**
 * Fundo dos mapas. Como nos mapas de celular: um quadrado no canto mostra um
 * pedaço da outra vista, e tocar nele troca. A escolha fica no navegador.
 */
import L from 'leaflet';

import './base-map.css';

export type Base = 'mapa' | 'satelite';

const KEY = 'soberano.mapa.fundo';
const SOURCES: Record<Base, { name: string; url: string; attribution: string }> = {
  mapa: { name: 'Mapa', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '&copy; OpenStreetMap' },
  satelite: {
    name: 'Satélite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Imagens &copy; Esri, Maxar, Earthstar Geographics',
  },
};

function saved(): Base | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'mapa' || value === 'satelite' ? value : null;
  } catch {
    return null;
  }
}

/** O quadrado de mapa que cobre o ponto do meio da tela: serve de miniatura. */
function preview(map: L.Map, base: Base): string {
  const zoom = Math.max(3, Math.min(16, Math.round(map.getZoom()) - 1));
  const tile = map.project(map.getCenter(), zoom).divideBy(256).floor();
  const limit = 2 ** zoom;
  return L.Util.template(SOURCES[base].url, {
    z: zoom,
    x: ((tile.x % limit) + limit) % limit,
    y: Math.max(0, Math.min(limit - 1, tile.y)),
  });
}

export function addBaseMap(map: L.Map, preferred: Base = 'mapa', onTiles?: (failed: boolean) => void) {
  const make = (base: Base) => {
    const layer = L.tileLayer(SOURCES[base].url, { maxZoom: 19, attribution: SOURCES[base].attribution });
    if (onTiles) layer.on('tileerror', () => onTiles(true)).on('tileload', () => onTiles(false));
    return layer;
  };
  const layers: Record<Base, L.TileLayer> = { mapa: make('mapa'), satelite: make('satelite') };
  let current = saved() ?? preferred;
  layers[current].addTo(map);

  const control = new L.Control({ position: 'bottomleft' });
  control.onAdd = () => {
    const button = L.DomUtil.create('button', 'base-switch');
    button.type = 'button';
    const label = L.DomUtil.create('span', '', button);
    const other = (): Base => (current === 'mapa' ? 'satelite' : 'mapa');
    const paint = () => {
      const next = other();
      label.textContent = SOURCES[next].name;
      button.title = `Ver em ${SOURCES[next].name.toLowerCase()}`;
      button.setAttribute('aria-label', button.title);
      button.style.backgroundImage = `url("${preview(map, next)}")`;
    };
    L.DomEvent.disableClickPropagation(button);
    L.DomEvent.on(button, 'click', () => {
      layers[current].remove();
      current = other();
      layers[current].addTo(map);
      try {
        localStorage.setItem(KEY, current);
      } catch { /* bloqueado: vale até fechar */ }
      paint();
    });
    map.on('moveend', paint);
    map.whenReady(paint);
    return button;
  };
  control.addTo(map);
}
