import 'leaflet/dist/leaflet.css';
import './paddocks.css';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import L from 'leaflet';
import { Fence, PenLine, Save, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { ApiError, get, send } from '../lib/api';
import { average, inHerd, inWithdrawal, onFarm } from '../lib/animals';
import { useAuth } from '../lib/auth';
import { nextPaddock, STOCKING, stockingOf, words } from '../lib/find';
import { date, kg, NONE, number, plural, today } from '../lib/format';
import { usePageSearch } from '../lib/page-search';
import { useAnimals, usePaddocks } from '../lib/queries';
import { useRecord } from '../lib/record';
import type { Animal, Paddock } from '../lib/types';
import { AnimalPicker } from '../ui/animal-picker';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { DataTable, type Column } from '../ui/table';
import { addBaseMap } from '../ui/base-map';

type Corner = [lat: number, lng: number];
type Draft = { paddock?: Paddock; name: string; points: Corner[] };
type Info = {
  animals: number;
  alerts: number;
  females: number;
  quarantined: number;
  withdrawal: number;
  weight: number | null;
  /** Saíram num embarque e ainda não chegaram: não ocupam o pasto. */
  travelling: number;
  /** Unidades animais (450 kg); nula se falta o peso de alguém. */
  units: number | null;
  lots: string[];
  tags: string[];
};
type Counts = Map<string, Info>;
type Focus = { id: string } | null;

/** O anel GeoJSON repete o primeiro ponto no fim; ele não é um canto. */
const corners = (paddock: Paddock): Corner[] =>
  paddock.geometry.coordinates[0].slice(0, -1).map(([lng, lat]) => [lat, lng]);

export function PaddocksPage() {
  const { user } = useAuth();
  return <Content key={user.propertyId} />;
}

function Content() {
  const { allows, user, can, canRecord } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const paddocks = usePaddocks();
  const animals = useAnimals();
  const rotation = useQuery({
    queryKey: ['paddocks', user.propertyId, 'rotation'],
    queryFn: async () => (await get<{ data: Rotation[] }>(`/properties/${user.propertyId}/paddocks/rotation`)).data,
    enabled: allows('PADDOCKS'),
  });
  const turns = useMemo(() => new Map(rotation.data?.map((item) => [item.paddockId, item])), [rotation.data]);
  const [params, setParams] = useSearchParams();
  // A busca do alto traz o pasto escolhido no endereço.
  const asked = params.get('pasto');
  const [selectedId, setSelectedId] = useState<string | null>(asked);
  const [focus, setFocus] = useState<Focus>(asked ? { id: asked } : null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [bringTo, setBringTo] = useState<Paddock | null>(null);
  const mapArea = useRef<HTMLDivElement>(null);
  const canDraw = can('field.operate') && allows('PADDOCKS');
  const alert = params.get('alerta') ?? '';
  const stocking = params.get('lotacao') ?? '';
  const lot = params.get('lote') ?? '';
  const setParam = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    next.delete('pasto');
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  useEffect(() => {
    if (!asked) return;
    setSelectedId(asked);
    setFocus({ id: asked });
  }, [asked]);

  // A contagem da API inclui mortos e abatidos, que continuam ligados ao último pasto.
  const counts = useMemo<Counts>(() => {
    const places = new Map<string, Animal[]>();
    for (const animal of animals.data ?? []) {
      if (!onFarm(animal) || !animal.paddockId) continue;
      const there = places.get(animal.paddockId);
      if (there) there.push(animal);
      else places.set(animal.paddockId, [animal]);
    }
    return new Map((paddocks.data ?? []).map((paddock) => {
      const there = places.get(paddock.id) ?? [];
      return [paddock.id, {
        travelling: (animals.data ?? []).filter((item) => item.paddockId === paddock.id && inHerd(item) && !onFarm(item)).length,
        animals: animals.data ? there.length : paddock.animalCount,
        alerts: animals.data ? there.filter((item) => item.quarantined || inWithdrawal(item)).length : paddock.alertCount,
        females: there.filter((item) => item.sex === 'F').length,
        quarantined: there.filter((item) => item.quarantined).length,
        withdrawal: there.filter(inWithdrawal).length,
        weight: average(there.map((item) => item.lastWeightKg)),
        // Soma pela metade diria que o pasto está mais folgado do que está.
        units: there.length > 0 && there.every((item) => item.lastWeightKg !== null)
          ? there.reduce((sum, item) => sum + Number(item.lastWeightKg), 0) / 450 : null,
        lots: [...new Set(there.flatMap((item) => item.herdLot?.trim() || []))].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })),
        tags: there.flatMap((item) => item.visualTagNumber || []),
      }];
    }));
  }, [paddocks.data, animals.data]);
  // Só com o rebanho e o rodízio na mão: a contagem da API inclui quem já morreu.
  const next = useMemo(() => animals.data && rotation.data && nextPaddock((paddocks.data ?? []).map((paddock) => ({
    id: paddock.id, name: paddock.name, areaHa: areaOf(paddock), animals: counts.get(paddock.id)!.animals, turn: turns.get(paddock.id),
  })), today()), [paddocks.data, animals.data, rotation.data, counts, turns]);
  const herd = animals.data?.filter(inHerd) ?? [];
  const loose = herd.filter((animal) => !animal.paddockId).length;
  const lotNames = [...new Set([...counts.values()].flatMap((info) => info.lots))].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));

  const chosen = useMemo(() => (paddocks.data ?? []).filter((paddock) => {
    const info = counts.get(paddock.id)!;
    if (alert && (alert === 'com') !== info.alerts > 0) return false;
    if (stocking === 'com' ? info.animals === 0 : stocking && stockingOf(info.animals, areaOf(paddock)) !== stocking) return false;
    return !lot || info.lots.includes(lot);
  }), [paddocks.data, counts, alert, stocking, lot]);
  const text = useCallback((paddock: Paddock) => {
    const info = counts.get(paddock.id)!;
    return words(
      paddock.name, ...info.lots, ...info.tags,
      info.quarantined > 0 && 'quarentena', info.withdrawal > 0 && 'carência',
      info.animals === 0 && 'vazio sem animais',
    );
  }, [counts]);
  const { rows: found, query, clear } = usePageSearch(chosen, text);
  const filtered = !!(alert || stocking || lot);
  const narrowed = filtered || !!query;
  // Os que a busca e os filtros deixaram: o mapa destaca estes e apaga o resto.
  const marked = useMemo(() => narrowed ? new Set(found.map((paddock) => paddock.id)) : null, [narrowed, found]);
  const clearAll = () => {
    clear();
    setParams({}, { replace: true });
  };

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

  const densest = Math.max(0, ...(paddocks.data ?? []).map((paddock) => densityOf(paddock, counts.get(paddock.id)!.animals) ?? 0));
  const columns: Column<Paddock>[] = [
    {
      id: 'name',
      label: 'Nome',
      sort: (paddock) => paddock.name,
      render: (paddock) => {
        // Achou pelo brinco: diz qual está ali, senão a pessoa não entende por que o pasto apareceu.
        const tag = query && counts.get(paddock.id)!.tags.find((item) => query.split(' ').includes(item));
        return (
          <>
            <button type="button" className="paddock-name" aria-pressed={paddock.id === selectedId} onClick={() => select(paddock.id)}>
              {paddock.name}
            </button>
            {tag && <div className="soft small">Brinco {tag} está aqui</div>}
          </>
        );
      },
    },
    {
      id: 'animals',
      label: 'Animais',
      numeric: true,
      sort: (paddock) => counts.get(paddock.id)!.animals,
      render: (paddock) => {
        const info = counts.get(paddock.id)!;
        const turn = (
          <>
            <Turn turn={turns.get(paddock.id)} />
            {info.travelling > 0 && <div className="soft small">{number(info.travelling)} em viagem</div>}
          </>
        );
        if (info.animals === 0) return <><span className="soft">Vazio</span>{turn}</>;
        return (
          <>
            <Link to={`/rebanho?pasto=${paddock.id}`}>{plural(info.animals, 'animal', 'animais')}</Link>
            {animals.data && <div className="soft small">{plural(info.females, 'fêmea', 'fêmeas')}, {plural(info.animals - info.females, 'macho', 'machos')}</div>}
            {turn}
          </>
        );
      },
    },
    {
      id: 'lots',
      label: 'Lotes',
      search: (paddock) => counts.get(paddock.id)!.lots.join(' '),
      render: (paddock) => {
        const { lots } = counts.get(paddock.id)!;
        return lots.length === 0 ? NONE : (
          <div className="paddock-lots">
            {lots.map((name) => <Link key={name} to={`/lotes?lote=${encodeURIComponent(name)}`}>{name}</Link>)}
          </div>
        );
      },
    },
    { id: 'weight', label: 'Peso médio', numeric: true, sort: (paddock) => counts.get(paddock.id)!.weight, render: (paddock) => kg(counts.get(paddock.id)!.weight) },
    { id: 'area', label: 'Tamanho', numeric: true, sort: (paddock) => areaOf(paddock), render: (paddock) => paddock.areaHa === null ? NONE : `${number(paddock.areaHa, 2)} ha` },
    {
      id: 'density',
      label: 'Animais por ha',
      numeric: true,
      sort: (paddock) => densityOf(paddock, counts.get(paddock.id)!.animals),
      render: (paddock) => {
        const density = densityOf(paddock, counts.get(paddock.id)!.animals);
        if (density === null) return NONE;
        const { units } = counts.get(paddock.id)!;
        return (
          <>
            <span className="paddock-density">
              {number(density, 1)}
              {densest > 0 && <i aria-hidden><b style={{ width: `${(density / densest) * 100}%` }} /></i>}
            </span>
            {units !== null && <div className="soft small">{number(units / areaOf(paddock)!, 2)} UA/ha</div>}
          </>
        );
      },
    },
    {
      id: 'alerts',
      label: 'Alertas',
      sort: (paddock) => counts.get(paddock.id)!.alerts,
      render: (paddock) => {
        const info = counts.get(paddock.id)!;
        if (info.alerts === 0) return <span className="soft">Nenhum</span>;
        return (
          <span className="paddock-alerts">
            {info.quarantined > 0 && <Badge tone="warn">{number(info.quarantined)} em quarentena</Badge>}
            {info.withdrawal > 0 && <Badge tone="warn">{number(info.withdrawal)} em carência</Badge>}
            {!animals.data && <Badge tone="warn">{plural(info.alerts, 'alerta', 'alertas')}</Badge>}
          </span>
        );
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
            {list.length > 0 && (
              <Card flush>
                <div className="stats">
                  <div className="stat"><span>Pastos</span><strong>{number(list.length)}</strong><small className="soft">{number(list.reduce((sum, item) => sum + Number(item.areaHa ?? 0), 0), 1)} ha ao todo</small></div>
                  <div className="stat"><span>Animais nos pastos</span><strong>{number([...counts.values()].reduce((sum, info) => sum + info.animals, 0))}</strong></div>
                  <div className="stat"><span>Pastos vazios</span><strong>{number([...counts.values()].filter((info) => info.animals === 0).length)}</strong></div>
                  <div className="stat"><span>Pastos com alerta</span><strong>{number([...counts.values()].filter((info) => info.alerts > 0).length)}</strong><small className="soft">quarentena ou carência</small></div>
                </div>
              </Card>
            )}
            {next && (
              <Card title="Próximo pasto">
                <div className="paddock-next">
                  <div>
                    <strong>{next.name}</strong>
                    <p>
                      Está vazio e descansa há {plural(next.days, 'dia', 'dias')}
                      {next.others === 0 ? ': é o único pasto vazio com o descanso registrado.'
                        : next.tied.length ? `, o mesmo que ${next.tied.join(', ')}.${next.largest ? ' Entre eles, este é o maior.' : ''}`
                          : ', o maior entre os pastos vazios com descanso registrado.'}
                      {next.areaHa !== null && ` Tem ${number(next.areaHa, 2)} ha.`}
                    </p>
                    {next.unknown > 0 && (
                      <p className="soft small">
                        {plural(next.unknown, 'pasto vazio ficou de fora', 'pastos vazios ficaram de fora')} por não ter registro de descanso.
                      </p>
                    )}
                  </div>
                  <Button onClick={() => select(next.id)}>Ver no mapa</Button>
                </div>
              </Card>
            )}
            {loose > 0 && (
              <Notice>
                {plural(loose, 'animal do rebanho está sem pasto.', 'animais do rebanho estão sem pasto.')} <Link to="/rebanho">Ver animais</Link>
              </Notice>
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
                  marked={draft ? null : marked}
                  draft={draft}
                  onSelect={setSelectedId}
                  onPoints={(points) => setDraft((current) => current && { ...current, points })}
                />
              </Card>
            </div>
            <Card flush>
              {list.length > 0 && (
                <div className="filters">
                  <Field label="Alerta">
                    <select value={alert} onChange={(event) => setParam('alerta', event.target.value)}>
                      <option value="">Todos</option>
                      <option value="com">Com alerta</option>
                      <option value="sem">Sem alerta</option>
                    </select>
                  </Field>
                  <Field label="Lotação">
                    <select value={stocking} onChange={(event) => setParam('lotacao', event.target.value)}>
                      <option value="">Todos</option>
                      <option value="com">Com animais</option>
                      {STOCKING.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </Field>
                  {(lotNames.length > 0 || lot) && (
                    <Field label="Lote">
                      <select value={lot} onChange={(event) => setParam('lote', event.target.value)}>
                        <option value="">Todos os lotes</option>
                        {lotNames.map((name) => <option key={name} value={name}>{name}</option>)}
                      </select>
                    </Field>
                  )}
                  {filtered && <Button variant="quiet" onClick={clearAll}>Limpar filtros</Button>}
                </div>
              )}
              {list.length === 0 ? (
                <Empty title="Nenhum pasto desenhado" action={canDraw && !draft && <Button icon={Fence} onClick={() => startDrawing()}>Desenhar pasto</Button>}>
                  {canDraw ? 'Desenhe os cantos do primeiro pasto no mapa.' : 'Peça a quem cuida do campo para desenhar os pastos.'}
                </Empty>
              ) : found.length === 0 ? (
                <Empty
                  title={query ? `Nenhum pasto com “${query}”` : 'Nenhum pasto com esses filtros'}
                  action={<Button onClick={clearAll}>{query ? 'Limpar busca e filtros' : 'Limpar filtros'}</Button>}
                />
              ) : <div className="paddock-table"><DataTable rows={found} columns={columns} rowKey={(paddock) => paddock.id} searchable={false} noun={['pasto', 'pastos']} /></div>}
            </Card>
          </div>
        )}
      </Loaded>
      {bringTo && <BringDialog paddock={bringTo} onClose={() => setBringTo(null)} />}
    </>
  );
}

type Rotation = { paddockId: string; occupied: boolean; since: string | null };

/** Rodízio: há quantos dias o pasto está com gado, ou descansando. */
function Turn({ turn }: { turn: Rotation | undefined }) {
  if (!turn) return null;
  if (!turn.since) return <div className="soft small">Sem registro de quando</div>;
  const days = Math.round((Date.parse(today()) - Date.parse(turn.since)) / 86_400_000);
  return (
    <div className="small" title={`Desde ${date(turn.since)}`}>
      <strong>{turn.occupied ? 'Ocupado' : 'Descansa'} {days <= 0 ? 'desde hoje' : `há ${plural(days, 'dia', 'dias')}`}</strong>
    </div>
  );
}

const areaOf = (paddock: Paddock) => paddock.areaHa === null ? null : Number(paddock.areaHa);

function densityOf(paddock: Paddock, animals: number): number | null {
  const area = areaOf(paddock);
  return area ? animals / area : null;
}

function PaddockMap({ paddocks, counts, selectedId, focus, marked, draft, onSelect, onPoints }: {
  paddocks: Paddock[];
  counts: Counts;
  selectedId: string | null;
  focus: Focus;
  /** O que a busca e os filtros acharam; nulo = nada está sendo procurado. */
  marked: ReadonlySet<string> | null;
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
    addBaseMap(map, 'satelite');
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
        className: [
          'paddock-shape', count.alerts > 0 && 'paddock-alert', paddock.id === selectedId && 'paddock-selected',
          marked && (marked.has(paddock.id) ? 'paddock-found' : 'paddock-dim'),
        ].filter(Boolean).join(' '),
      });
      const label = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = paddock.name;
      const total = document.createElement('span');
      total.textContent = plural(count.animals, 'animal', 'animais');
      label.append(name, total);
      const tone = paddock.id === selectedId ? ' chosen' : marked ? marked.has(paddock.id) ? ' found' : ' dim' : '';
      polygon.bindTooltip(label, { permanent: true, direction: 'center', className: `paddock-label${tone}` });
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
      const rank = (item: Element) => item.classList.contains('chosen') ? 2 : item.classList.contains('found') ? 1 : 0;
      labels.sort((a, b) => rank(b) - rank(a));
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
  }, [paddocks, counts, selectedId, marked, drawing, editingId, onSelect]);

  // Pasto pequeno some no mapa aberto: aproxima dos achados, e volta ao todo quando a busca acaba.
  const ids = marked ? [...marked].join() : '';
  const narrowed = useRef(false);
  useEffect(() => {
    if (ids === '' && !narrowed.current) return;
    const timer = setTimeout(() => {
      const shown = ids ? paddocks.filter((paddock) => marked!.has(paddock.id)) : paddocks;
      narrowed.current = ids !== '';
      if (shown.length > 0) mapRef.current!.fitBounds(L.latLngBounds(shown.flatMap(corners)), { padding: [40, 40] });
    }, 400);
    return () => clearTimeout(timer);
    // Só a lista de achados move o mapa.
  }, [ids]);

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
