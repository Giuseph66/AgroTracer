import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { get } from '../lib/api';
import { describe } from '../lib/describe';
import { dateTime, NONE, number, today } from '../lib/format';
import { EVENTS, label } from '../lib/labels';
import { usePaddocks, useProducts } from '../lib/queries';
import type { JournalEvent } from '../lib/types';
import { Badge, Button, Card, EarTag, Empty, Field, Loaded, PageHead } from '../ui/kit';

type Journal = { data: JournalEvent[]; total: number; page: number; pageSize: number };

const START = { type: '', from: '', to: '', q: '', page: 1 };

/** Por onde o registro entrou. */
const source = (row: { sourceSystem: string; deviceLabel: string | null }) => (row.sourceSystem === 'WEB' ? 'Site' : row.deviceLabel || 'Aparelho sem nome');

export function JournalPage() {
  const [filters, setFilters] = useState(START);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      const q = search.trim();
      setFilters((current) => (current.q === q ? current : { ...current, q, page: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const query = useQuery({
    queryKey: ['events', filters],
    placeholderData: keepPreviousData,
    queryFn: () => {
      const params = new URLSearchParams({ page: String(filters.page) });
      for (const key of ['type', 'from', 'to', 'q'] as const) {
        if (filters[key]) params.set(key, filters[key]);
      }
      return get<Journal>(`/events?${params}`);
    },
  });

  const paddocks = usePaddocks().data;
  const products = useProducts(true).data;
  const names = {
    paddock: (id: string) => paddocks?.find((paddock) => paddock.id === id)?.name,
    product: (code: string) => products?.find((product) => product.code === code)?.name,
  };

  const change = (patch: Partial<typeof START>) => setFilters((current) => ({ ...current, ...patch, page: 1 }));
  const filtered = !!(filters.type || filters.from || filters.to || filters.q);
  const clear = () => {
    setSearch('');
    setFilters(START);
  };

  return (
    <>
      <PageHead title="Registros do campo">Tudo que foi anotado nesta propriedade, do mais novo para o mais antigo.</PageHead>
      <Card flush>
        <div className="filters">
          <Field label="Tipo">
            <select value={filters.type} onChange={(event) => change({ type: event.target.value })}>
              <option value="">Todos</option>
              {Object.entries(EVENTS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
          <Field label="De">
            <input type="date" value={filters.from} max={filters.to || today()} onChange={(event) => change({ from: event.target.value })} />
          </Field>
          <Field label="Até">
            <input type="date" value={filters.to} min={filters.from || undefined} max={today()} onChange={(event) => change({ to: event.target.value })} />
          </Field>
          <Field label="Brinco ou pessoa" className="grow">
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
          {(filtered || search) && <Button variant="quiet" onClick={clear}>Limpar filtros</Button>}
        </div>
        <Loaded query={query}>
          {(result) => {
            if (result.data.length === 0) {
              return filtered
                ? <Empty title="Nenhum registro com estes filtros" action={<Button onClick={clear}>Limpar filtros</Button>}>Mude o período, o tipo ou a busca.</Empty>
                : <Empty title="Nenhum registro ainda">Quando o campo registrar e enviar, aparece aqui.</Empty>;
            }
            const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
            return (
              <>
                <div className="table-wrap log" aria-busy={query.isPlaceholderData}>
                  <table>
                    <thead>
                      <tr><th>Quando</th><th>O quê</th><th>Animal</th><th>Detalhe</th><th>Quem</th><th>Por onde</th></tr>
                    </thead>
                    <tbody>
                      {result.data.map((row) => (
                        <tr key={row.eventId}>
                          <td className="log-more" style={{ whiteSpace: 'nowrap' }}><div>{dateTime(row.occurredAt)}</div></td>
                          <td className="log-what"><div>
                            {label(EVENTS, row.eventType)}
                            {row.corrected && <> <Badge>Corrigido</Badge></>}
                          </div></td>
                          <td className="log-tag"><div>
                            {row.animalId
                              ? <Link to={`/rebanho/${row.animalId}`} aria-label={`Abrir ficha do animal ${row.visualTagNumber ?? 'sem brinco'}`}><EarTag number={row.visualTagNumber} size={34} /></Link>
                              : NONE}
                          </div></td>
                          <td style={{ minWidth: 180 }}><div>
                            {describe(row.eventType, row.payload, names)}
                            <small className="log-line">{dateTime(row.occurredAt)}, {row.actorName}, {source(row)}</small>
                          </div></td>
                          <td className="log-more"><div>{row.actorName}</div></td>
                          <td className="log-more"><div>{source(row)}</div></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="pager">
                  <span>{number(result.total)} {result.total === 1 ? 'registro' : 'registros'}</span>
                  {pages > 1 && (
                    <div className="row">
                      <Button small disabled={query.isPlaceholderData || result.page <= 1} onClick={() => setFilters({ ...filters, page: result.page - 1 })}>Anterior</Button>
                      <span>{number(result.page)} de {number(pages)}</span>
                      <Button small disabled={query.isPlaceholderData || result.page >= pages} onClick={() => setFilters({ ...filters, page: result.page + 1 })}>Próxima</Button>
                    </div>
                  )}
                </div>
              </>
            );
          }}
        </Loaded>
      </Card>
    </>
  );
}
