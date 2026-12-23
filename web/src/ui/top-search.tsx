import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { inHerd } from '../lib/animals';
import { get } from '../lib/api';
import { findHits, type Sources } from '../lib/find';
import { kg, plural } from '../lib/format';
import { useSearchBox } from '../lib/page-search';
import { useAnimals, usePaddocks, usePartners, useShipments } from '../lib/queries';
import { plain } from '../lib/text';
import type { Animal } from '../lib/types';
import { EarTag } from './kit';
import type { Page } from './sidebar';

type Hit = { key: string; run: () => void; animal?: Animal; kind?: string; label?: string };

/**
 * Busca do alto. Filtra a lista da tela aberta e, junto, acha animal, pasto, lote, embarque,
 * pessoa, parceiro e tela, só do que a pessoa pode abrir. Atalho: Ctrl K.
 */
export function TopSearch({ pages }: { pages: Page[] }) {
  const navigate = useNavigate();
  const { query, setQuery, counts } = useSearchBox();
  const location = useLocation();
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [cursor, setCursor] = useState(-1);
  /** No celular a busca fica recolhida num botão. */
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (expanded) input.current?.focus(); }, [expanded]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setExpanded(true);
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const term = plain(query);
  // Nada é baixado antes de a pessoa escrever; depois vem do que a tela já guardou.
  const can = (path: string) => !!term && pages.some((item) => item.path === path);
  const animals = useAnimals(can('/rebanho') || can('/lotes'));
  const paddocks = usePaddocks(can('/pastos'));
  const shipments = useShipments(can('/embarques'));
  const partners = usePartners(false, can('/parceiros'));
  const people = useQuery({
    queryKey: ['people'],
    enabled: can('/pessoas'),
    queryFn: async () => (await get<{ data: NonNullable<Sources['people']> }>('/admin/users')).data,
  });
  const asked = [animals, paddocks, shipments, partners, people];
  const loading = asked.some((item) => item.isLoading);
  const failed = asked.some((item) => item.isError);

  // Quem vem de um achado chega com o nome já escrito na busca da tela.
  useEffect(() => {
    const busca = (location.state as { busca?: string } | null)?.busca;
    if (busca) setQuery(busca);
    // Só ao trocar de endereço: `setQuery` muda junto com ele.
  }, [location.key]);

  const lists = counts.size > 0;
  const here = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const close = () => {
    setExpanded(false);
    setCursor(-1);
    input.current?.blur();
  };
  const go = (path: string, busca?: string) => {
    setQuery('');
    close();
    navigate(path, busca ? { state: { busca } } : undefined);
  };

  const herd = can('/rebanho') ? animals.data ?? [] : [];
  const hits: Hit[] = !term ? [] : [
    ...herd
      .filter((animal) => [animal.visualTagNumber, animal.rfidCode, animal.secondaryRfidCode, animal.officialAnimalId]
        .some((value) => value && plain(value).includes(term)))
      .sort((a, b) => Number(plain(b.visualTagNumber ?? '') === term) - Number(plain(a.visualTagNumber ?? '') === term))
      .slice(0, 6)
      .map((animal) => ({ key: animal.animalId, animal, run: () => go(`/rebanho/${animal.animalId}`) })),
    ...findHits(query, {
      paddocks: can('/pastos') ? paddocks.data : undefined,
      lots: can('/lotes')
        ? [...new Set((animals.data ?? []).filter(inHerd).map((animal) => animal.herdLot?.trim() ?? '').filter(Boolean))]
        : undefined,
      shipments: can('/embarques') ? shipments.data : undefined,
      people: can('/pessoas') ? people.data : undefined,
      partners: can('/parceiros') ? partners.data : undefined,
    }).map((found) => ({ key: found.key, kind: found.kind, label: found.label, run: () => go(found.path, found.busca) })),
    ...pages.filter((item) => plain(item.label).includes(term)).slice(0, 4)
      .map((item) => ({ key: item.path, label: item.label, run: () => go(item.path) })),
  ];

  return (
    <div className={`search ${expanded ? 'expanded' : ''} ${query ? 'filled' : ''}`} role="search">
      <button type="button" className="btn search-open" aria-label="Procurar" onClick={() => setExpanded(true)}><Search size={18} aria-hidden /></button>
      <Search size={18} aria-hidden />
      <input
        ref={input}
        type="search"
        aria-label={lists ? 'Procurar nesta tela ou na fazenda' : 'Procurar na fazenda'}
        placeholder={lists ? 'Procurar nesta tela ou um brinco' : pages.some((item) => item.path === '/pastos') ? 'Procurar brinco, pasto, nome…' : 'Procurar na fazenda'}
        title="Atalho: Ctrl K"
        autoComplete="off"
        value={query}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); setExpanded(false); setCursor(-1); }}
        onChange={(event) => { setQuery(event.target.value); setCursor(-1); }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setCursor((value) => Math.min(value + 1, hits.length - 1)); }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setCursor((value) => Math.max(value - 1, -1)); }
          else if (event.key === 'Enter') {
            // Sem escolher nada, a lista da tela já está filtrada: basta sair da frente.
            const hit = hits[cursor] ?? (here === 0 ? hits[0] : undefined);
            if (hit) hit.run();
            else close();
          } else if (event.key === 'Escape') { setQuery(''); close(); }
        }}
      />
      {term && focused && (
        // O clique não tira o foco do campo, senão a lista some antes de abrir o item.
        <div className="search-results" onMouseDown={(event) => event.preventDefault()}>
          {lists && <p>{here === 0 ? `Nada com “${query.trim()}” nesta tela.` : `${plural(here, 'resultado', 'resultados')} nesta tela.`}</p>}
          {loading && <p>Procurando…</p>}
          {!loading && failed && <p>Não deu para procurar em tudo. Tente de novo.</p>}
          {!lists && !loading && !failed && hits.length === 0 && <p>Nada com “{query.trim()}”.</p>}
          {hits.map((hit, index) => (
            <button key={hit.key} type="button" className={index === cursor ? 'on' : ''} onClick={hit.run}>
              {hit.animal ? (
                <>
                  <EarTag number={hit.animal.visualTagNumber} size={34} />
                  <span>{hit.animal.sex === 'F' ? 'Fêmea' : 'Macho'}, {kg(hit.animal.lastWeightKg)}</span>
                </>
              ) : <span>{hit.kind ? `${hit.kind}: ${hit.label}` : `Ir para ${hit.label}`}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
