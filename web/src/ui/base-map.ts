/** Fundo dos mapas, com a troca entre desenho e foto de satélite. A escolha fica no navegador. */
import L from 'leaflet';

export type Base = 'mapa' | 'satelite';

const KEY = 'soberano.mapa.fundo';
const NAMES: Record<Base, string> = { mapa: 'Mapa', satelite: 'Satélite' };

function saved(): Base | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'mapa' || value === 'satelite' ? value : null;
  } catch {
    return null;
  }
}

export function addBaseMap(map: L.Map, preferred: Base = 'mapa', onTiles?: (failed: boolean) => void) {
  const layers: Record<Base, L.TileLayer> = {
    mapa: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }),
    satelite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      attribution: 'Imagens &copy; Esri, Maxar, Earthstar Geographics',
    }),
  };
  if (onTiles) {
    for (const layer of Object.values(layers)) layer.on('tileerror', () => onTiles(true)).on('tileload', () => onTiles(false));
  }
  layers[saved() ?? preferred].addTo(map);
  L.control.layers({ [NAMES.mapa]: layers.mapa, [NAMES.satelite]: layers.satelite }, undefined, { collapsed: false }).addTo(map);
  map.on('baselayerchange', (event: L.LayersControlEvent) => {
    try {
      localStorage.setItem(KEY, event.name === NAMES.satelite ? 'satelite' : 'mapa');
    } catch { /* bloqueado: vale até fechar */ }
  });
}
