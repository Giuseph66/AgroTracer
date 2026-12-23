import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Droplet, Fence, Megaphone, Plus, SearchX, Skull, Tag, Thermometer, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { inHerd } from '../lib/animals';
import { ApiError, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useRecord } from '../lib/record';
import { dateTime, number } from '../lib/format';
import { label, NOTICE_KINDS } from '../lib/labels';
import { byResolution, byUrgency, isUrgent, unknownSubject } from '../lib/notices';
import { useAnimals, useNotices, usePaddocks } from '../lib/queries';
import { inSupport } from '../lib/support';
import type { Animal, FieldNotice } from '../lib/types';
import { Badge, Button, Card, Dialog, EarTag, Empty, Field, Loaded, messageOf, Notice, PageHead, Tabs, useToast } from '../ui/kit';
import './notices.css';

const FIGURES: Record<string, LucideIcon> = {
  SICK: Thermometer,
  FOUND_DEAD: Skull,
  MISSING: SearchX,
  LOST_TAG: Tag,
  NO_WATER: Droplet,
  BROKEN_FENCE: Fence,
  OTHER: Megaphone,
};

const RESOLVERS = ['PROD', 'TECN', 'VETE', 'ADMO'];

type Status = 'open' | 'resolved';

export function NoticesPage() {
  const { user, hasRole, canRecord } = useAuth();
  const [adding, setAdding] = useState(false);
  const [params, setParams] = useSearchParams();
  const tab: Status = params.get('aba') === 'resolvidos' ? 'resolved' : 'open';
  const wanted = params.get('tipo') ?? '';
  const kind = wanted in NOTICE_KINDS ? wanted : '';
  const open = useNotices('open');
  const resolved = useNotices('resolved', tab === 'resolved');
  const query = tab === 'open' ? open : resolved;
  const animals = useAnimals().data;
  const [resolving, setResolving] = useState<FieldNotice | null>(null);
  const [limit, setLimit] = useState(20);
  const canResolve = hasRole(...RESOLVERS) && !inSupport(user);

  const setParam = (key: string, value: string) => {
    setLimit(20);
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  };

  return (
    <>
      <PageHead
        title="Avisos do campo"
        actions={canRecord('FIELD_NOTICE') ? <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Novo aviso</Button> : undefined}
      >
        O que a turma avisou sobre esta fazenda.
      </PageHead>
      <div className="stack">
        <div className="notices-bar">
          <Tabs<Status>
            value={tab}
            onChange={(id) => setParam('aba', id === 'resolved' ? 'resolvidos' : '')}
            tabs={[
              { id: 'open', label: open.data?.length ? `Em aberto (${number(open.data.length)})` : 'Em aberto' },
              { id: 'resolved', label: 'Resolvidos' },
            ]}
          />
          <Field label="Tipo de aviso">
            <select value={kind} onChange={(event) => setParam('tipo', event.target.value)}>
              <option value="">Todos</option>
              {Object.entries(NOTICE_KINDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
        </div>
        <Loaded key={tab} query={query}>
          {(items) => {
            if (items.length === 0) {
              return (
                <Card>
                  {tab === 'open'
                    ? <Empty title="Nenhum aviso em aberto">Quando alguém avisar, aparece aqui.</Empty>
                    : <Empty title="Nenhum aviso resolvido ainda">Os avisos marcados como resolvidos ficam guardados aqui.</Empty>}
                </Card>
              );
            }
            const shown = items
              .filter((item) => !kind || item.kind === kind)
              .sort(tab === 'open' ? byUrgency : byResolution);
            if (shown.length === 0) {
              return (
                <Card>
                  <Empty title="Nenhum aviso desse tipo" action={<Button onClick={() => setParam('tipo', '')}>Ver todos</Button>} />
                </Card>
              );
            }
            return (
              <>
                <ul className="notices">
                  {shown.slice(0, limit).map((item) => (
                    <Item
                      key={item.id}
                      item={item}
                      animal={animals?.find((animal) => animal.animalId === item.animalId)}
                      onResolve={tab === 'open' && canResolve ? () => setResolving(item) : undefined}
                    />
                  ))}
                </ul>
                {shown.length > limit && (
                  <div className="row">
                    <Button onClick={() => setLimit(limit + 20)}>Mostrar mais</Button>
                    <span className="soft">{number(limit)} de {number(shown.length)}</span>
                  </div>
                )}
              </>
            );
          }}
        </Loaded>
      </div>
      {adding && <NewNotice animals={(animals ?? []).filter(inHerd)} onClose={() => setAdding(false)} />}
      {resolving && <Resolve item={resolving} onClose={() => setResolving(null)} />}
    </>
  );
}

function Item({ item, animal, onResolve }: { item: FieldNotice; animal: Animal | undefined; onResolve?: () => void }) {
  const Figure = FIGURES[item.kind] ?? Megaphone;
  const urgent = item.status === 'OPEN' && isUrgent(item);
  const tag = item.visualTagNumber;
  return (
    <li className={`card field-notice ${urgent ? 'urgent' : ''}`}>
      <span className="field-notice-figure"><Figure size={30} aria-hidden /></span>
      <div className="field-notice-body">
        <div className="row">
          <h2>{label(NOTICE_KINDS, item.kind)}</h2>
          {urgent && <Badge tone="warn">Urgente</Badge>}
        </div>
        {item.animalId && (
          <Link className="row" to={`/rebanho/${item.animalId}`} aria-label={`Abrir ficha do animal ${tag ?? 'sem brinco'}`}>
            <EarTag number={tag} size={44} />
            <span>{tag ? `Brinco ${tag}` : 'Animal sem brinco'}</span>
          </Link>
        )}
        {item.paddockId && <p>Pasto: {item.paddockName ?? '—'}</p>}
        {!item.animalId && !item.paddockId && <p className="soft">{unknownSubject(item.kind)}</p>}
        {item.note && <p className="field-notice-note">{item.note}</p>}
        <p className="soft small">Avisado por {item.reportedBy ?? 'alguém'} em {dateTime(item.occurredAt)}</p>
        {item.status === 'RESOLVED' && (
          <>
            <p className="small">
              <strong>Resolvido</strong> por {item.resolvedBy ?? 'alguém'} em {dateTime(item.resolvedAt)}
            </p>
            {item.resolutionNote && <p className="field-notice-note small">{item.resolutionNote}</p>}
          </>
        )}
        {item.status === 'OPEN' && (
          <div className="actions">
            <Shortcut item={item} animal={animal} />
            {onResolve && <Button icon={Check} onClick={onResolve}>Resolvido</Button>}
          </div>
        )}
      </div>
    </li>
  );
}

/** Próximo passo do aviso, só para quem pode dar. Nada é gravado sozinho. */
function Shortcut({ item, animal }: { item: FieldNotice; animal: Animal | undefined }) {
  const { canRecord } = useAuth();
  // Animal que não está na lista desta fazenda não abre ficha aqui.
  if (!animal) return null;
  if (item.kind === 'FOUND_DEAD') {
    if (animal.lifecycleStatus === 'DEAD') return <Badge>Morte já registrada</Badge>;
    if (!inHerd(animal) || !canRecord('DEATH')) return null;
    return (
      <Link className="btn primary" to={`/rebanho/${animal.animalId}?registrar=morte`}>
        <Skull size={18} aria-hidden />Registrar morte na ficha
      </Link>
    );
  }
  if (item.kind === 'LOST_TAG' && inHerd(animal) && canRecord('REIDENTIFICATION')) {
    return (
      <Link className="btn primary" to={`/rebanho/${animal.animalId}`}>
        <Tag size={18} aria-hidden />Trocar brinco na ficha
      </Link>
    );
  }
  return null;
}

function Resolve({ item, onClose }: { item: FieldNotice; onClose: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [note, setNote] = useState('');
  const refresh = () => {
    for (const key of ['notices', 'dashboard', 'audit']) void client.invalidateQueries({ queryKey: [key] });
  };
  const resolve = useMutation({
    mutationFn: () => send('POST', `/notices/${item.id}/resolve`, note.trim() ? { note: note.trim() } : {}),
    onSuccess: () => {
      refresh();
      toast('Aviso resolvido');
      onClose();
    },
    onError: (error) => {
      // 404: outra pessoa já resolveu; a lista precisa se atualizar.
      if (error instanceof ApiError && error.status === 404) {
        refresh();
        toast('Outra pessoa já tinha resolvido este aviso');
        onClose();
      }
    },
  });
  const subject = item.visualTagNumber ? `brinco ${item.visualTagNumber}`
    : item.paddockName ? `pasto ${item.paddockName}` : '';

  return (
    <Dialog
      title="Marcar como resolvido"
      onClose={onClose}
      onSubmit={() => { if (!resolve.isPending) resolve.mutate(); }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={resolve.isPending}>Marcar como resolvido</Button>
        </>
      )}
    >
      <div className="form">
        {resolve.error && <Notice tone="warn">{messageOf(resolve.error)}</Notice>}
        <p className="break">
          <strong>{label(NOTICE_KINDS, item.kind)}</strong>{subject && `, ${subject}`}
        </p>
        <Field label="O que foi feito" hint="Se quiser">
          <textarea value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function NewNotice({ animals, onClose }: { animals: Animal[]; onClose: () => void }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const paddocks = usePaddocks().data ?? [];
  const [kind, setKind] = useState('');
  const [paddockId, setPaddockId] = useState('');
  const [animalId, setAnimalId] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const record = useRecord(() => {
    void client.invalidateQueries({ queryKey: ['notices'] });
    toast('Aviso registrado');
    onClose();
  });
  const tagged = animals.filter((animal) => animal.visualTagNumber)
    .sort((a, b) => a.visualTagNumber!.localeCompare(b.visualTagNumber!, 'pt-BR', { numeric: true }));

  const submit = () => {
    if (record.isPending) return;
    setProblem(kind ? '' : 'Escolha o que aconteceu.');
    if (!kind) return;
    record.mutate({
      eventType: 'FIELD_NOTICE',
      ...(animalId ? { animalId } : { subjectId: user.propertyId! }),
      payload: { kind, ...(paddockId && { paddockId }), ...(note.trim() && { note: note.trim() }) },
    });
  };

  return (
    <Dialog
      title="Novo aviso"
      onClose={() => { if (!record.isPending) onClose(); }}
      onSubmit={submit}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={record.isPending}>Registrar aviso</Button>
        </>
      )}
    >
      <div className="form">
        {record.error ? <Notice tone="warn">{messageOf(record.error)}</Notice> : problem && <Notice tone="warn">{problem}</Notice>}
        <Field label="O que aconteceu">
          <select value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">Escolha</option>
            {Object.entries(NOTICE_KINDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Field>
        <Field label="Pasto" hint="Se souber">
          <select value={paddockId} onChange={(event) => setPaddockId(event.target.value)}>
            <option value="">Nenhum</option>
            {paddocks.map((paddock) => <option key={paddock.id} value={paddock.id}>{paddock.name}</option>)}
          </select>
        </Field>
        <Field label="Animal" hint="Se for de um animal">
          <select value={animalId} onChange={(event) => setAnimalId(event.target.value)}>
            <option value="">Nenhum</option>
            {tagged.map((animal) => <option key={animal.animalId} value={animal.animalId}>Brinco {animal.visualTagNumber}</option>)}
          </select>
        </Field>
        <Field label="Observação" hint="Se quiser">
          <textarea value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
