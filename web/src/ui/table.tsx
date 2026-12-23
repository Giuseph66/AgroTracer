import { ArrowDown, ArrowUp } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { NONE, number } from '../lib/format';
import { textOf, usePageSearch } from '../lib/page-search';
import { Elsewhere } from './elsewhere';
import { Button, Empty } from './kit';
import { PAGE_SIZES, PageSizeSelect, usePageSize } from './page-size';

export type Column<T> = {
  id: string;
  label: string;
  render: (row: T) => ReactNode;
  /** Presente = coluna ordenável. */
  sort?: (row: T) => string | number | null;
  numeric?: boolean;
  /** Texto comprido: na ficha do celular ocupa a largura toda, sem o nome da coluna. */
  wide?: boolean;
  /** Fica de fora da ficha do celular; aparece ao abrir o item. */
  minor?: boolean;
  /** O que se procura nesta coluna, quando o texto dela sai de um componente e não do que `sort` devolve. */
  search?: (row: T) => string | null | undefined;
};

/** Nada a dizer nesta coluna: no celular, a ficha pula a linha. */
const blank = (value: ReactNode) => value === NONE || value === '' || value === null || value === undefined || value === false;

/**
 * Tabela com busca, ordenação e paginação no navegador; clique na linha abre o item.
 * O campo do alto da tela filtra as linhas sozinho; `searchable={false}` deixa a tabela de fora.
 * Sem `pageSize`, a pessoa escolhe quantas linhas quer; com ele, o tamanho é fixo (ex.: impressão).
 * No celular cada linha vira uma ficha, com o nome da coluna ao lado do dado.
 */
export function DataTable<T>({ rows: given, columns, rowKey, onOpen, pageSize: fixedSize, searchable = true, noun = ['registro', 'registros'] }: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onOpen?: (row: T) => void;
  pageSize?: number;
  searchable?: boolean;
  noun?: [string, string];
}) {
  const [sort, setSort] = useState<{ id: string; down: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const pressed = useRef({ x: 0, y: 0 });
  const chosenSize = usePageSize();
  const pageSize = fixedSize ?? chosenSize;
  const text = useCallback((row: T) => columns
    .map((column) => `${column.search?.(row) ?? ''} ${column.sort?.(row) ?? ''} ${textOf(column.render(row))}`)
    .join(' '), [columns]);
  const { rows, query, clear, elsewhere } = usePageSearch(given, text, searchable);
  useEffect(() => setPage(0), [rows.length, pageSize, query]);

  const sorted = useMemo(() => {
    const by = columns.find((column) => column.id === sort?.id)?.sort;
    if (!by) return rows;
    const direction = sort!.down ? -1 : 1;
    return [...rows].sort((a, b) => {
      const left = by(a);
      const right = by(b);
      // Quem não tem o dado fica no fim, nas duas direções.
      if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
      return direction * (typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right), 'pt-BR', { numeric: true }));
    });
  }, [rows, columns, sort]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pages - 1);
  const visible = sorted.slice(current * pageSize, (current + 1) * pageSize);

  const sortable = columns.filter((column) => column.sort);
  if (query && rows.length === 0 && given.length > 0) {
    if (elsewhere) return <Elsewhere />;
    return <Empty title={`Nada com “${query}” nesta lista`} action={<Button onClick={clear}>Limpar busca</Button>} />;
  }
  return (
    <>
      {sortable.length > 0 && rows.length > 1 && (
        <div className="table-sort">
          <label>
            <span>Ordenar por</span>
            <select
              value={sort ? `${sort.id}:${sort.down ? 1 : 0}` : ''}
              onChange={(event) => {
                const [id, down] = event.target.value.split(':');
                setSort(id ? { id, down: down === '1' } : null);
              }}
            >
              <option value="">Ordem normal</option>
              {sortable.map((column) => [
                <option key={column.id} value={`${column.id}:0`}>{column.label}, crescente</option>,
                <option key={`${column.id}-`} value={`${column.id}:1`}>{column.label}, decrescente</option>,
              ])}
            </select>
          </label>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map((column) => {
                const active = sort?.id === column.id;
                return (
                  <th key={column.id} className={column.numeric ? 'num' : ''} aria-sort={active ? (sort.down ? 'descending' : 'ascending') : undefined}>
                    {column.sort ? (
                      <button type="button" onClick={() => setSort({ id: column.id, down: active ? !sort.down : false })}>
                        {column.label}
                        {active && (sort.down ? <ArrowDown size={14} aria-hidden /> : <ArrowUp size={14} aria-hidden />)}
                      </button>
                    ) : column.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr
                key={rowKey(row)}
                className={onOpen ? 'link' : ''}
                tabIndex={onOpen ? 0 : undefined}
                onMouseDown={onOpen && ((event) => { pressed.current = { x: event.clientX, y: event.clientY }; })}
                onClick={onOpen && ((event) => {
                  // Quem arrastou para copiar um texto não quis abrir a linha. Clique parado abre,
                  // mesmo com texto marcado de antes: senão a linha parece travada.
                  const moved = Math.hypot(event.clientX - pressed.current.x, event.clientY - pressed.current.y) > 4;
                  if (moved && window.getSelection()?.type === 'Range') return;
                  if (!(event.target as HTMLElement).closest('a, button, input, select, label')) onOpen(row);
                })}
                onKeyDown={onOpen && ((event) => {
                  if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(row);
                })}
              >
                {columns.map((column) => {
                  const value = column.render(row);
                  return (
                    <td key={column.id} className={[column.numeric && 'num', column.wide && 'wide', (column.minor || blank(value)) && 'blank'].filter(Boolean).join(' ')} data-label={column.label || undefined}>
                      <div>{value}</div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pager">
        <span>{number(sorted.length)} {sorted.length === 1 ? noun[0] : noun[1]}{query && ` de ${number(given.length)}, com “${query}”`}</span>
        {!fixedSize && sorted.length > PAGE_SIZES[0] && <PageSizeSelect />}
        {pages > 1 && (
          <div className="row">
            <Button small disabled={current === 0} onClick={() => setPage(current - 1)}>Anterior</Button>
            <span>{current + 1} de {pages}</span>
            <Button small disabled={current === pages - 1} onClick={() => setPage(current + 1)}>Próxima</Button>
          </div>
        )}
      </div>
    </>
  );
}
