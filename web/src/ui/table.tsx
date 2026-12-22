import { ArrowDown, ArrowUp } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { number } from '../lib/format';
import { Button } from './kit';

export type Column<T> = {
  id: string;
  label: string;
  render: (row: T) => ReactNode;
  /** Presente = coluna ordenável. */
  sort?: (row: T) => string | number | null;
  numeric?: boolean;
};

/** Tabela com ordenação e paginação no navegador; clique na linha abre o item. */
export function DataTable<T>({ rows, columns, rowKey, onOpen, pageSize = 25, noun = ['registro', 'registros'] }: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onOpen?: (row: T) => void;
  pageSize?: number;
  noun?: [string, string];
}) {
  const [sort, setSort] = useState<{ id: string; down: boolean } | null>(null);
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [rows.length]);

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

  return (
    <>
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
                onClick={onOpen && ((event) => {
                  if (!(event.target as HTMLElement).closest('a, button, input, select, label')) onOpen(row);
                })}
                onKeyDown={onOpen && ((event) => {
                  if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(row);
                })}
              >
                {columns.map((column) => (
                  <td key={column.id} className={column.numeric ? 'num' : ''}>{column.render(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pager">
        <span>{number(sorted.length)} {sorted.length === 1 ? noun[0] : noun[1]}</span>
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
