/**
 * O campo do alto da tela procura no que está aberto. Quem mostra lista chama
 * `usePageSearch` (a `DataTable` já chama) e recebe o texto para filtrar.
 */
import { createContext, isValidElement, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

import { hasWords } from './find.ts';

type Search = {
  query: string;
  setQuery: (query: string) => void;
  /** Quantos itens cada lista da tela mostra com o texto de agora. */
  counts: ReadonlyMap<string, number>;
  report: (id: string, count: number | null) => void;
};

const Context = createContext<Search>({ query: '', setQuery: () => {}, counts: new Map(), report: () => {} });

export function PageSearchProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  // O texto vale para a tela em que foi escrito: noutra, começa vazio.
  const [typed, setTyped] = useState({ pathname, query: '' });
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(new Map());
  const query = typed.pathname === pathname ? typed.query : '';
  const setQuery = useCallback((next: string) => setTyped({ pathname, query: next }), [pathname]);
  const report = useCallback((id: string, count: number | null) => setCounts((current) => {
    if ((current.get(id) ?? null) === count) return current;
    const next = new Map(current);
    if (count === null) next.delete(id);
    else next.set(id, count);
    return next;
  }), []);
  const value = useMemo(() => ({ query, setQuery, counts, report }), [query, setQuery, counts, report]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useSearchBox = () => useContext(Context);

/** Alguma outra lista desta tela achou o que foi escrito? `id` é o desta. */
export function useFoundElsewhere(id: string): boolean {
  const { counts } = useContext(Context);
  return [...counts].some(([list, count]) => list !== id && count > 0);
}

/**
 * Filtra a lista pelo campo do alto. `text` devolve tudo o que se pode procurar no item.
 * Cada palavra escrita precisa aparecer em algum lugar dele. Passe `text` estável
 * (fora do componente ou em `useCallback`).
 */
export function usePageSearch<T>(rows: T[], text: (row: T) => string, enabled = true): { rows: T[]; query: string; clear: () => void; elsewhere: boolean } {
  const id = useId();
  const { query: typed, setQuery, report } = useContext(Context);
  const query = enabled ? typed.trim() : '';
  const found = useMemo(
    () => query ? rows.filter((row) => hasWords(text(row), query)) : rows,
    [rows, text, query]);

  useEffect(() => { if (enabled) report(id, found.length); }, [enabled, id, found.length, report]);
  useEffect(() => () => report(id, null), [id, report]);
  const elsewhere = useFoundElsewhere(id);
  return { rows: found, query, clear: () => setQuery(''), elsewhere };
}

/** O que está escrito num pedaço de tela, para procurar sem repetir cada coluna. */
export function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (isValidElement<{ children?: ReactNode; title?: unknown; number?: unknown }>(node)) {
    // `number` é o do brinco (EarTag): está escrito na tela, mas não é filho de ninguém.
    const { children, title, number } = node.props;
    return `${textOf(children)} ${typeof title === 'string' ? title : ''} ${typeof number === 'string' ? number : ''}`;
  }
  return '';
}
