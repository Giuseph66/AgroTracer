import 'leaflet/dist/leaflet.css';
import './paddocks.css';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import L from 'leaflet';
import { Fence, PenLine, Save, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError, send } from '../lib/api';
import { inHerd, inWithdrawal, onFarm } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { NONE, number, plural } from '../lib/format';
import { useAnimals, usePaddocks } from '../lib/queries';
import { useRecord } from '../lib/record';
import type { Animal, Paddock } from '../lib/types';
import { AnimalPicker } from '../ui/animal-picker';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';

type Corner = [lat: number, lng: number];
type Draft = { paddock?: Paddock; name: string; points: Corner[] };
type Counts = Map<string, { animals: number; alerts: number }>;
type Focus = { id: string } | null;

/** O anel GeoJSON repete o primeiro ponto no fim; ele não é um canto. */
const corners = (paddock: Paddock): Corner[] =>
  paddock.geometry.coordinates[0].slice(0, -1).map(([lng, lat]) => [lat, lng]);

export function PaddocksPage() {
  const { user } = useAuth();
  return <Content key={user.propertyId} />;
}

function Content() {
  const { user, can, canRecord } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const paddocks = usePaddocks();
  const animals = useAnimals();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<Focus>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [bringTo, setBringTo] = useState<Paddock | null>(null);
  const mapArea = useRef<HTMLDivElement>(null);
  const canDraw = can('field.operate');

  // A contagem da API inclui mortos e abatidos, que continuam ligados ao último pasto.
  const counts = useMemo<Counts>(() => new Map((paddocks.data ?? []).map((paddock) => {
    if (!animals.data) return [paddock.id, { animals: paddock.animalCount, alerts: paddock.alertCount }];
    const there = animals.data.filter((animal) => inHerd(animal) && animal.paddockId === paddock.id);
    return [paddock.id, {
      animals: there.length,
      alerts: there.filter((animal) => animal.quarantined || inWithdrawal(animal)).length,
    }];
  })), [paddocks.data, animals.data]);
  const loose = animals.data?.filter((animal) => inHerd(animal) && !animal.paddockId).length ?? 0;

  const save = useMutation({
    mutationFn: ({ paddock, name, points }: Draft) => {
      const base = `/properties/${user.propertyId}/paddocks`;
      const body = { points: points.map(([lat, lng]) => ({ x: lng, y: lat })) };
      return paddock
        ? send<{ id: string }>('PUT', `${base}/${paddock.id}/boundary`, body)
        : send<{ id: string }>('POST', base, { name: name.trim(), ...body });
    },
    onSuccess: async (saved, sent) => {
      await client.invalidateQueries();
      toast(sent.paddock ? 'Divisa salva' : 'Pasto salvo');
      setDraft(null);
      setSelectedId(saved.id);
    },
  });

  const showMap = () => mapArea.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  const select = (id: string) => {
    setSelectedId(id);
    setFocus({ id });
    showMap();
  };
  const startDrawing = (paddock?: Paddock) => {
    save.reset();
    setDraft({ paddock, name: paddock?.name ?? '', points: paddock ? corners(paddock) : [] });
    if (paddock) select(paddock.id);
    else showMap();
  };

  const taken = !save.isPending && !!draft && !draft.paddock && !!paddocks.data?.some(
    (paddock) => paddock.name.toLocaleLowerCase('pt-BR') === draft.name.trim().toLocaleLowerCase('pt-BR'));
  const ready = !!draft && draft.points.length >= 3 && draft.name.trim() !== '' && !taken;

  const columns: Column<Paddock>[] = [
    {
      id: 'name',
      label: 'Nome',
      sort: (paddock) => paddock.name,
      render: (paddock) => (
        <button type="button" className="paddock-name" aria-pressed={paddock.id === selectedId} onClick={() => select(paddock.id)}>
          {paddock.name}
        </button>
      ),
    },
    { id: 'area', label: 'Tamanho (ha)', numeric: true, sort: (paddock) => areaOf(paddock), render: (paddock) => number(paddock.areaHa, 2) },
    {
      id: 'animals',
      label: 'Animais',
      numeric: true,
      sort: (paddock) => counts.get(paddock.id)!.animals,
      render: (paddock) => <Link to={`/rebanho?pasto=${paddock.id}`}>{number(counts.get(paddock.id)!.animals)}</Link>,
    },
    {
      id: 'density',
      label: 'Animais por ha',
      numeric: true,
      sort: (paddock) => densityOf(paddock, counts.get(paddock.id)!.animals),
      render: (paddock) => {
        const density = densityOf(paddock, counts.get(paddock.id)!.animals);
        return density === null ? NONE : number(density, 1);
      },
    },
    {
      id: 'alerts',
      label: 'Alertas',
      sort: (paddock) => counts.get(paddock.id)!.alerts,
      render: (paddock) => {
        const { alerts } = counts.get(paddock.id)!;
        return alerts > 0 ? <Badge tone="warn">{plural(alerts, 'alerta', 'alertas')}</Badge> : <span className="soft">Nenhum</span>;
      },
    },
    {
      id: 'actions',
      label: '',
      render: (paddock) => (
        <div className="paddock-actions">
          {canRecord('PADDOCK_CHANGE') && <Button small disabled={!!draft} onClick={() => setBringTo(paddock)}>Trazer animais</Button>}
          {canDraw && <Button small disabled={!!draft} onClick={() => startDrawing(paddock)}>Mudar divisa</Button>}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHead
        title="Pastos"
        actions={canDraw && (
          <Button variant="primary" icon={PenLine} disabled={!!draft || !paddocks.data} onClick={() => startDrawing()}>Desenhar pasto</Button>
        )}
      >
        Onde fica cada pasto e quantos animais estão nele.
      </PageHead>
      <Loaded query={paddocks}>
        {(list) => (
          <div className="stack">
            {loose > 0 && (
              <Notice>{plural(loose, 'animal do rebanho está sem pasto.', 'animais do rebanho estão sem pasto.')}</Notice>
            )}
            <div className="paddock-map-area" ref={mapArea}>
              <Card flush>
                {draft && (
                  <form
                    className="paddock-draw"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (ready && !save.isPending) save.mutate(draft);
                    }}
                  >
                    {save.error && <Notice tone="warn">{messageOf(save.error)}</Notice>}
                    {draft.paddock ? (
                      <div>
                        <h2>Nova divisa de {draft.paddock.name}</h2>
                        <p className="soft">Arraste os cantos ou toque no mapa para incluir outro. A divisa antiga fica guardada no histórico.</p>
                      </div>
                    ) : (
                      <>
                        <p className="soft">Toque no mapa em cada canto do pasto. Arraste um canto para ajustar.</p>
                        <Field label="Nome do pasto">
                          <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
                        </Field>
                        {taken && <Notice tone="warn">Já existe um pasto com esse nome. Escolha outro.</Notice>}
                      </>
                    )}
                    <div className="row">
                      <span className="paddock-count">{plural(draft.points.length, 'canto', 'cantos')}{draft.points.length < 3 && ', faltam ao menos 3'}</span>
                      <Button icon={Undo2} disabled={draft.points.length === 0 || save.isPending} onClick={() => setDraft({ ...draft, points: draft.points.slice(0, -1) })}>Tirar último canto</Button>
                      <Button disabled={save.isPending} onClick={() => setDraft(null)}>Cancelar</Button>
                      <Button type="submit" variant="primary" icon={Save} busy={save.isPending} disabled={!ready}>Salvar pasto</Button>
                    </div>
                  </form>
                )}
                <PaddockMap
                  paddocks={list}
                  counts={counts}
                  selectedId={selectedId}
                  focus={focus}
                  draft={draft}
                  onSelect={setSelectedId}
                  onPoints={(points) => setDraft((current) => current && { ...current, points })}
                />
              </Card>
            </div>
            <Card flush>
              {list.length === 0 ? (
                <Empty title="Nenhum pasto desenhado" action={canDraw && !draft && <Button icon={Fence} onClick={() => startDrawing()}>Desenhar pasto</Button>}>
                  {canDraw ? 'Desenhe os cantos do primeiro pasto no mapa.' : 'Peça a quem cuida do campo para desenhar os pastos.'}
                </Empty>
              ) : <DataTable rows={list} columns={columns} rowKey={(paddock) => paddock.id} noun={['pasto', 'pastos']} />}
            </Card>
          </div>
        )}
      </Loaded>
      {bringTo && <BringDialog paddock={bringTo} onClose={() => setBringTo(null)} />}
    </>
  );
}

const areaOf = (paddock: Paddock) => paddock.areaHa === null ? null : Number(paddock.areaHa);

function densityOf(paddock: Paddock, animals: number): number | null {
  const area = areaOf(paddock);
  return area ? animals / area : null;
}

function PaddockMap({ paddocks, counts, selectedId, focus, draft, onSelect, onPoints }: {
  paddocks: Paddock[];
  counts: Counts;
  selectedId: string | null;
  focus: Focus;
  draft: Draft | null;
  onSelect: (id: string) => void;
  onPoints: (points: Corner[]) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const shapes = useRef(L.layerGroup());
  const sketch = useRef(L.layerGroup());
  const fitted = useRef(false);
  const drawing = draft !== null;
  const editingId = draft?.paddock?.id;
  const points = draft?.points;

  useEffect(() => {
    const map = L.map(element.current!, { center: [-14.2, -51.9], zoom: 4 });
    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      attribution: 'Imagens &copy; Esri, Maxar, Earthstar Geographics',
    }).addTo(map);
    const streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; colaboradores do OpenStreetMap',
    });
    L.control.layers({ 'Foto de satélite': satellite, Mapa: streets }).addTo(map);
    shapes.current = L.layerGroup().addTo(map);
    sketch.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      fitted.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current!;
    shapes.current.clearLayers();
    for (const paddock of paddocks) {
      if (paddock.id === editingId) continue;
      const count = counts.get(paddock.id)!;
      const polygon = L.polygon(corners(paddock), {
        interactive: !drawing,
        className: ['paddock-shape', count.alerts > 0 && 'paddock-alert', paddock.id === selectedId && 'paddock-selected'].filter(Boolean).join(' '),
      });
      const label = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = paddock.name;
      const total = document.createElement('span');
      total.textContent = plural(count.animals, 'animal', 'animais');
      label.append(name, total);
      polygon.bindTooltip(label, { permanent: true, direction: 'center', className: `paddock-label${paddock.id === selectedId ? ' chosen' : ''}` });
      polygon.on('click', () => onSelect(paddock.id));
      polygon.addTo(shapes.current);
    }
    if (!fitted.current && paddocks.length > 0) {
      map.fitBounds(L.latLngBounds(paddocks.flatMap(corners)), { padding: [24, 24], animate: false });
      fitted.current = true;
    }
    // De longe os nomes caem uns sobre os outros: fica o primeiro que coube, a começar pelo escolhido.
    const spread = () => {
      const taken: DOMRect[] = [];
      const labels = [...element.current!.querySelectorAll('.paddock-label')];
      labels.sort((a, b) => Number(b.classList.contains('chosen')) - Number(a.classList.contains('chosen')));
      for (const item of labels) {
        const box = item.getBoundingClientRect();
        const crowded = taken.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
        item.classList.toggle('crowded', crowded);
        if (!crowded) taken.push(box);
      }
    };
    spread();
    map.on('zoomend', spread);
    return () => { map.off('zoomend', spread); };
  }, [paddocks, counts, selectedId, drawing, editingId, onSelect]);

  useEffect(() => {
    const paddock = paddocks.find((item) => item.id === focus?.id);
    if (paddock) mapRef.current!.fitBounds(L.latLngBounds(corners(paddock)), { padding: [40, 40] });
    // Só um novo pedido de foco move o mapa; recarregar os dados não.
  }, [focus]);

  useEffect(() => {
    const map = mapRef.current!;
    if (!points) return;
    const style = { interactive: false, className: 'paddock-sketch' };
    const outline = points.length >= 3 ? L.polygon(points, style) : L.polyline(points, style);
    outline.addTo(sketch.current);
    const markers = points.map((point, index) => L.marker(point, {
      draggable: true,
      title: `Canto ${index + 1}`,
      icon: L.divIcon({ className: 'paddock-corner', html: String(index + 1), iconSize: [30, 30] }),
    }).addTo(sketch.current));
    const current = (): Corner[] => markers.map((marker) => [marker.getLatLng().lat, marker.getLatLng().lng]);
    for (const marker of markers) {
      marker.on('drag', () => outline.setLatLngs(current()));
      marker.on('dragend', () => onPoints(current()));
    }
    const add = (event: L.LeafletMouseEvent) => {
      const { lat, lng } = event.latlng.wrap();
      onPoints([...points, [lat, lng]]);
    };
    map.on('click', add);
    map.doubleClickZoom.disable();
    return () => {
      map.off('click', add);
      map.doubleClickZoom.enable();
      sketch.current.clearLayers();
    };
  }, [points]);

  return (
    <div className={drawing ? 'paddock-frame paddock-drawing' : 'paddock-frame'}>
      <div ref={element} className="paddock-map" role="region" aria-label="Mapa dos pastos" />
    </div>
  );
}

function BringDialog({ paddock, onClose }: { paddock: Paddock; onClose: () => void }) {
  const animals = useAnimals();
  const paddocks = usePaddocks();
  const toast = useToast();
  const record = useRecord();
  const client = useQueryClient();
  const [selected, setSelected] = useState(() => new Set<string>());
  const [refused, setRefused] = useState<{ animalId: string; message: string }[]>([]);
  // Falha no meio do envio: a repetição precisa mandar a mesma lista, na mesma ordem.
  const refusal = record.error instanceof ApiError && record.error.status === 422;
  const locked = !!record.error && !refusal;
  const close = () => {
    if (!record.isPending) onClose();
  };
  const candidates = animals.data?.filter((animal) => onFarm(animal) && animal.paddockId !== paddock.id) ?? [];
  const tagOf = (animalId: string) => {
    const tag = animals.data?.find((animal: Animal) => animal.animalId === animalId)?.visualTagNumber;
    return tag ? `Brinco ${tag}` : 'Animal sem brinco';
  };

  const submit = () => {
    if (selected.size === 0 || record.isPending) return;
    setRefused([]);
    record.mutate(
      [...selected].map((animalId) => ({ eventType: 'PADDOCK_CHANGE', animalId, payload: { paddockId: paddock.id } })),
      {
        onError: () => void client.invalidateQueries(),
        onSuccess: (result) => {
          const failed = result.refused.map(({ fact, message }) => ({ animalId: fact.animalId!, message }));
          const moved = result.total - failed.length;
          if (moved > 0) toast(`${plural(moved, 'animal foi', 'animais foram')} para ${paddock.name}`);
          if (failed.length === 0) onClose();
          else {
            setRefused(failed);
            setSelected(new Set(failed.map((item) => item.animalId)));
          }
        },
      },
    );
  };

  return (
    <Dialog
      wide
      title={`Trazer animais para ${paddock.name}`}
      onClose={close}
      onSubmit={submit}
      footer={(
        <>
          <Button disabled={record.isPending} onClick={close}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={record.isPending} disabled={selected.size === 0}>Trazer animais</Button>
        </>
      )}
    >
      <div className="form">
        {record.error && (
          <Notice tone="warn">
            {refusal && selected.size === 1 && `${tagOf([...selected][0])}: `}{messageOf(record.error)}
            {locked && ' Toque em "Trazer animais" para tentar de novo, ou feche para escolher outra vez.'}
          </Notice>
        )}
        {refused.length > 0 && (
          <Notice tone="warn">
            <strong>{plural(refused.length, 'animal não foi movido', 'animais não foram movidos')}</strong>
            <ul className="paddock-refused">
              {refused.map((item) => <li key={item.animalId}>{tagOf(item.animalId)}: {item.message}</li>)}
            </ul>
          </Notice>
        )}
        <Loaded query={animals}>
          {() => candidates.length === 0 && selected.size === 0 ? (
            <Empty title="Nenhum animal para trazer">Todos os animais da fazenda já estão neste pasto.</Empty>
          ) : (
            <fieldset
              className="paddock-picker"
              disabled={locked || record.isPending}
              onKeyDown={(event) => {
                // Enter na busca não pode gravar a troca de pasto.
                if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
              }}
            >
              <AnimalPicker
                animals={candidates}
                paddocks={paddocks.data ?? []}
                selected={selected}
                onChange={(next) => {
                  record.reset();
                  setSelected(next);
                }}
              />
            </fieldset>
          )}
        </Loaded>
      </div>
    </Dialog>
  );
}
