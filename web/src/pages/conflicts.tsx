import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { describe } from '../lib/describe';
import { dateTime, NONE, number, plural } from '../lib/format';
import { EVENTS, label, PROBLEMS } from '../lib/labels';
import { useAnimals, useConflicts, usePaddocks, useProducts } from '../lib/queries';
import type { Animal, Conflict } from '../lib/types';
import { Button, Card, Choice, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';

const problemCode = (item: Conflict) => item.code ?? item.conflict_type;

const problem = (code: string) => PROBLEMS[code] ?? {
  title: 'O servidor recusou este registro',
  fix: 'Confira o que foi anotado. Se o fato aconteceu, registre de novo do jeito certo.',
};

export function ConflictsPage() {
  const query = useConflicts();
  return (
    <>
      <PageHead title="Pendências">Registros dos celulares que o servidor não aceitou.</PageHead>
      <Loaded query={query}>{(items) => <Content items={items} />}</Loaded>
    </>
  );
}

function Content({ items }: { items: Conflict[] }) {
  const { hasRole } = useAuth();
  const [selected, setSelected] = useState('');
  const [limit, setLimit] = useState(20);
  const [resolving, setResolving] = useState<Conflict | null>(null);
  const animals = useAnimals().data;
  const paddocks = usePaddocks().data;
  const products = useProducts(true).data;
  const names = {
    paddock: (id: string) => paddocks?.find((paddock) => paddock.id === id)?.name,
    product: (code: string) => products?.find((product) => product.code === code)?.name,
  };

  const counts = new Map<string, number>();
  for (const item of items) counts.set(problemCode(item), (counts.get(problemCode(item)) ?? 0) + 1);
  const filter = counts.has(selected) ? selected : '';
  const shown = filter ? items.filter((item) => problemCode(item) === filter) : items;
  const canResolve = hasRole('PROD', 'TECN', 'ADMO');

  if (items.length === 0) {
    return (
      <Card>
        <Empty title="Nenhuma pendência">Nada esperando sua decisão.</Empty>
      </Card>
    );
  }

  return (
    <div className="stack">
      <div className="row">
        <strong>{plural(shown.length, 'pendência', 'pendências')}</strong>
        {counts.size > 1 && (
          <Field label="Tipo de problema">
            <select value={filter} onChange={(event) => { setSelected(event.target.value); setLimit(20); }}>
              <option value="">Todos ({number(items.length)})</option>
              {[...counts].map(([code, count]) => (
                <option key={code} value={code}>{PROBLEMS[code]?.title ?? `Outra recusa (${code})`} ({number(count)})</option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {shown.slice(0, limit).map((item) => (
        <Item
          key={item.id}
          item={item}
          animal={animals?.find((animal) => animal.animalId === item.detail?.animalId)}
          names={names}
          onResolve={canResolve ? () => setResolving(item) : undefined}
        />
      ))}
      {shown.length > limit && (
        <div className="row">
          <Button onClick={() => setLimit(limit + 20)}>Mostrar mais</Button>
          <span className="soft">{number(limit)} de {number(shown.length)}</span>
        </div>
      )}
      {resolving && <Resolve item={resolving} onClose={() => setResolving(null)} />}
    </div>
  );
}

function Item({ item, animal, names, onResolve }: {
  item: Conflict;
  animal: Animal | undefined;
  names: Parameters<typeof describe>[2];
  onResolve?: () => void;
}) {
  const code = problemCode(item);
  const { title, fix } = problem(code);
  const detail = item.detail ?? {};
  const what = describe(detail.eventType ?? '', detail.payload, names);
  return (
    <Card title={title} action={onResolve && <Button onClick={onResolve}>Resolver</Button>}>
      <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
        {animal && (
          <Link to={`/rebanho/${animal.animalId}`} aria-label={`Abrir ficha do animal ${animal.visualTagNumber ?? 'sem brinco'}`}>
            <EarTag number={animal.visualTagNumber} />
          </Link>
        )}
        <div className="break" style={{ minWidth: 0, display: 'grid', gap: 5 }}>
          <p>{fix}</p>
          <p>
            <strong>{label(EVENTS, detail.eventType)}</strong>
            {what !== NONE && `: ${what}`}
          </p>
          {detail.occurredAt && <p className="soft small">Aconteceu em {dateTime(detail.occurredAt)}</p>}
          {!PROBLEMS[code] && detail.detail && <p className="soft small">Resposta do servidor: {detail.detail}</p>}
          <p className="soft small mono">{code}</p>
        </div>
      </div>
    </Card>
  );
}

function Resolve({ item, onClose }: { item: Conflict; onClose: () => void }) {
  const { user, hasRole } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const [outcome, setOutcome] = useState<'RESOLVED' | 'DISCARDED' | ''>('');
  const [note, setNote] = useState('');
  const ready = outcome !== '' && note.trim().length >= 3;

  const resolve = useMutation({
    mutationFn: () => send('POST', `/sync/conflicts/${item.id}/resolve`, { outcome, note: note.trim() }),
    onSuccess: () => {
      for (const key of ['conflicts', 'dashboard', 'audit']) void client.invalidateQueries({ queryKey: [key] });
      toast('Pendência resolvida');
      onClose();
    },
    onError: (error) => {
      // 404: outra pessoa já resolveu; a lista precisa se atualizar.
      if (error instanceof ApiError && error.status === 404) void client.invalidateQueries({ queryKey: ['conflicts'] });
    },
  });

  return (
    <Dialog
      title="Resolver pendência"
      onClose={onClose}
      onSubmit={() => { if (ready && !resolve.isPending) resolve.mutate(); }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" disabled={!ready} busy={resolve.isPending}>Resolver pendência</Button>
        </>
      )}
    >
      <div className="form">
        {resolve.error && <Notice tone="warn">{messageOf(resolve.error)}</Notice>}
        <Notice>
          Resolver não aceita o registro recusado. Ele só sai desta lista, e o que você escrever fica em{' '}
          {hasRole('PROD', 'AUDI', 'ADMO', 'ADMP') && !user.propertyIds ? <Link to="/auditoria">Quem mexeu</Link> : 'Quem mexeu'}.
        </Notice>
        <Choice
          label="O que foi feito?"
          value={outcome}
          onChange={setOutcome}
          options={[
            { value: 'RESOLVED', label: 'Registrei de novo do jeito certo' },
            { value: 'DISCARDED', label: 'Não vale, pode descartar' },
          ]}
        />
        <Field label="Anotação" hint="Pelo menos 3 letras">
          <textarea value={note} maxLength={300} required onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
