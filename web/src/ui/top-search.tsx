import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { kg, plural } from '../lib/format';
import { useSearchBox } from '../lib/page-search';
import { useAnimals } from '../lib/queries';
import { plain } from '../lib/text';
import type { Animal } from '../lib/types';
import { EarTag } from './kit';
import type { Page } from './sidebar';

type Hit = { key: string; run: () => void; animal?: Animal; label?: string };

/** Busca do alto. Filtra a lista da tela aberta e, junto, acha animal e tela. Atalho: Ctrl K. */
export function TopSearch({ pages }: { pages: Page[] }) {
  return pages.some((item) => item.path === '/rebanho') ? <WithAnimals pages={pages} /> : <Box pages={pages} animals={[]} />;
}

function WithAnimals({ pages }: { pages: Page[] }) {
  return <Box pages={pages} animals={useAnimals().data ?? []} />;
}

function Box({ pages, animals }: { pages: Page[]; animals: Animal[] }) {
  const navigate = useNavigate();
  const { query, setQuery, counts } = useSearchBox();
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
  const lists = counts.size > 0;
  const here = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const close = () => {
    setExpanded(false);
    setCursor(-1);
    input.current?.blur();
  };
  const go = (path: string) => {
    setQuery('');
    close();
    navigate(path);
  };

  const hits: Hit[] = !term ? [] : [
    ...animals
      .filter((animal) => [animal.visualTagNumber, animal.rfidCode, animal.secondaryRfidCode, animal.officialAnimalId]
        .some((value) => value && plain(value).includes(term)))
      .sort((a, b) => Number(plain(b.visualTagNumber ?? '') === term) - Number(plain(a.visualTagNumber ?? '') === term))
      .slice(0, 6)
      .map((animal) => ({ key: animal.animalId, animal, run: () => go(`/rebanho/${animal.animalId}`) })),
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
        aria-label={lists ? 'Procurar nesta tela, animal ou outra tela' : 'Procurar animal ou tela'}
        placeholder={lists ? 'Procurar nesta tela ou um brinco' : 'Procurar brinco ou tela'}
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
          {!lists && hits.length === 0 && <p>Nada com “{query.trim()}”.</p>}
          {hits.map((hit, index) => (
            <button key={hit.key} type="button" className={index === cursor ? 'on' : ''} onClick={hit.run}>
              {hit.animal ? (
                <>
                  <EarTag number={hit.animal.visualTagNumber} size={34} />
                  <span>{hit.animal.sex === 'F' ? 'Fêmea' : 'Macho'}, {kg(hit.animal.lastWeightKg)}</span>
                </>
              ) : <span>Ir para {hit.label}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
