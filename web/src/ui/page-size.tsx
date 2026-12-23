import { useSyncExternalStore } from 'react';

/** Quantas linhas por página. A escolha vale para todas as tabelas deste navegador. */
export const PAGE_SIZES = [15, 30, 50, 100, 150, 300, 500];
const KEY = 'soberano.tabela.linhas';
const listeners = new Set<() => void>();

const read = () => {
  try {
    const saved = Number(localStorage.getItem(KEY));
    return PAGE_SIZES.includes(saved) ? saved : memory;
  } catch {
    return memory;
  }
};
let memory = 30;

function choose(size: number) {
  memory = size;
  try { localStorage.setItem(KEY, String(size)); } catch { /* sem espaço ou bloqueado: vale até fechar */ }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const usePageSize = () => useSyncExternalStore(subscribe, read);

export function PageSizeSelect() {
  const size = usePageSize();
  return (
    <label className="page-size">
      <span>Linhas por página</span>
      <select value={size} onChange={(event) => choose(Number(event.target.value))}>
        {PAGE_SIZES.map((item) => <option key={item} value={item}>{item}</option>)}
      </select>
    </label>
  );
}
