import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Droplet, Fence, Megaphone, MessageCircle, Phone, Plus, SearchX, Send, Skull, Tag, Thermometer, type LucideIcon } from 'lucide-react';
import 'leaflet/dist/leaflet.css';

import L from 'leaflet';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { inHerd } from '../lib/animals';
import { ApiError, fileUrl, send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useRecord } from '../lib/record';
import { firstName } from '../lib/text';
import { dateTime, number } from '../lib/format';
import { label, NOTICE_KINDS } from '../lib/labels';
import { byResolution, byUrgency, isUrgent, phoneNumber, unknownSubject, whatsappLink } from '../lib/notices';
import { usePageSearch } from '../lib/page-search';
import { useAnimals, useList, useNotices, usePaddocks } from '../lib/queries';
import { inSupport } from '../lib/support';
import type { Animal, FieldNotice, NoticeDetail } from '../lib/types';
import { addBaseMap } from '../ui/base-map';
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
  const who = params.get('quem') ?? '';
  const from = params.get('de') ?? '';
  const to = params.get('ate') ?? '';
  const opened = params.get('aviso');
  const open = useNotices('open');
  // Pessoa e dia são filtrados no servidor: a lista tem limite.
  const search = new URLSearchParams({ status: tab, ...(who && { who }), ...(from && { from }), ...(to && { to }) });
  const query = useList<FieldNotice[]>(['notices', tab, who, from, to], `/notices?${search}`);
  const people = useList<{ id: string; name: string }[]>(['notices', 'people'], '/notices/people').data ?? [];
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
  const clearFilters = () => setParams((current) => {
    const next = new URLSearchParams();
    const aba = current.get('aba');
    if (aba) next.set('aba', aba);
    return next;
  }, { replace: true });

  const ofKind = (query.data ?? [])
    .filter((item) => !kind || item.kind === kind)
    .sort(tab === 'open' ? byUrgency : byResolution);
  const text = useCallback((item: FieldNotice) => [
    label(NOTICE_KINDS, item.kind), item.note, item.reportedBy, item.paddockName,
    item.visualTagNumber, item.resolvedBy, item.resolutionNote,
  ].filter(Boolean).join(' '), []);
  const found = usePageSearch(ofKind, text);
  const filtered = !!(kind || who || from || to || found.query);

  return (
    <>
      <PageHead
        title="Avisos do campo"
        actions={canRecord('FIELD_NOTICE') ? <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Novo aviso</Button> : undefined}
      >
        O que a turma avisou sobre esta fazenda.
      </PageHead>
      <div className="stack">
        <Tabs<Status>
          value={tab}
          onChange={(id) => setParam('aba', id === 'resolved' ? 'resolvidos' : '')}
          tabs={[
            { id: 'open', label: open.data?.length ? `Em aberto (${number(open.data.length)})` : 'Em aberto' },
            { id: 'resolved', label: 'Resolvidos' },
          ]}
        />
        <div className="card">
          <div className="filters notices-filters">
            <Field label="Tipo de aviso">
              <select value={kind} onChange={(event) => setParam('tipo', event.target.value)}>
                <option value="">Todos</option>
                {Object.entries(NOTICE_KINDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
              </select>
            </Field>
            <Field label="Quem avisou">
              <select value={who} onChange={(event) => setParam('quem', event.target.value)}>
                <option value="">Todos</option>
                {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </Field>
            <Field label="Do dia">
              <input type="date" value={from} max={to || undefined} onChange={(event) => setParam('de', event.target.value)} />
            </Field>
            <Field label="Até o dia">
              <input type="date" value={to} min={from || undefined} onChange={(event) => setParam('ate', event.target.value)} />
            </Field>
          </div>
        </div>
        <Loaded key={tab} query={query}>
          {() => {
            if (found.rows.length === 0) {
              return (
                <Card>
                  {filtered ? (
                    <Empty
                      title="Nenhum aviso com este filtro"
                      action={<Button onClick={() => { found.clear(); clearFilters(); }}>Limpar filtros</Button>}
                    />
                  ) : tab === 'open'
                    ? <Empty title="Nenhum aviso em aberto">Quando alguém avisar, aparece aqui.</Empty>
                    : <Empty title="Nenhum aviso resolvido ainda">Os avisos marcados como resolvidos ficam guardados aqui.</Empty>}
                </Card>
              );
            }
            return (
              <>
                <ul className="notices">
                  {found.rows.slice(0, limit).map((item) => (
                    <Item
                      key={item.id}
                      item={item}
                      animal={animals?.find((animal) => animal.animalId === item.animalId)}
                      onOpen={() => setParam('aviso', item.id)}
                      onResolve={tab === 'open' && canResolve ? () => setResolving(item) : undefined}
                    />
                  ))}
                </ul>
                {found.rows.length > limit && (
                  <div className="row">
                    <Button onClick={() => setLimit(limit + 20)}>Mostrar mais</Button>
                    <span className="soft">{number(limit)} de {number(found.rows.length)}</span>
                  </div>
                )}
              </>
            );
          }}
        </Loaded>
      </div>
      {adding && <NewNotice animals={(animals ?? []).filter(inHerd)} onClose={() => setAdding(false)} />}
      {opened && !resolving && (
        <Opened
          key={opened}
          id={opened}
          canResolve={canResolve}
          onClose={() => setParam('aviso', '')}
          onResolve={setResolving}
        />
      )}
      {resolving && <Resolve item={resolving} onClose={() => setResolving(null)} />}
    </>
  );
}

/** O aviso aberto: falar com quem mandou, conversar e resolver. */
function Opened({ id, canResolve, onClose, onResolve }: {
  id: string; canResolve: boolean; onClose: () => void; onResolve: (item: FieldNotice) => void;
}) {
  const { user } = useAuth();
  const client = useQueryClient();
  const query = useList<NoticeDetail>(['notices', 'one', id], `/notices/${encodeURIComponent(id)}`);
  const [body, setBody] = useState('');
  const reply = useMutation({
    mutationFn: () => send('POST', `/notices/${id}/replies`, { body: body.trim() }),
    onSuccess: () => {
      setBody('');
      void client.invalidateQueries({ queryKey: ['notices'] });
    },
  });
  const item = query.data;
  // Mesmos papéis que a API deixa responder.
  const talks = !inSupport(user) && ['OPER', 'PROD', 'TECN', 'VETE', 'ADMO', 'ADMP'].some((role) => user.roles.includes(role));
  const number_ = phoneNumber(item?.phone);

  return (
    <Dialog
      title={item ? label(NOTICE_KINDS, item.kind) : 'Aviso'}
      onClose={onClose}
      onSubmit={() => { if (body.trim() && !reply.isPending) reply.mutate(); }}
      footer={(
        <>
          <Button onClick={onClose}>Fechar</Button>
          {item?.status === 'OPEN' && canResolve && <Button variant="primary" icon={Check} onClick={() => onResolve(item)}>Resolvido</Button>}
        </>
      )}
    >
      <Loaded query={query}>
        {(notice) => (
          <div className="form notice-open">
            <div>
              <p><strong>{notice.reportedBy}</strong> avisou em {dateTime(notice.occurredAt)}</p>
              <p className="soft">
                {[notice.propertyName, notice.paddockName && `Pasto ${notice.paddockName}`].filter(Boolean).join(' · ')}
              </p>
              {notice.animalId && (
                <Link className="row" to={`/rebanho/${notice.animalId}`}>
                  <EarTag number={notice.visualTagNumber} size={44} />
                  <span>{notice.visualTagNumber ? `Brinco ${notice.visualTagNumber}` : 'Animal sem brinco'}</span>
                </Link>
              )}
              {notice.note && <p className="field-notice-note">{notice.note}</p>}
              {notice.hasPhoto && <Photo id={notice.id} />}
              {notice.place && <Place {...notice.place} />}
              <p className="soft small">
                {notice.seenBy.length
                  ? `Visto por ${notice.seenBy.map((one) => one.name).join(', ')}`
                  : 'Ninguém além de quem avisou abriu ainda'}
              </p>
            </div>

            {notice.mayCall && (number_ ? (
              <div className="actions">
                <a className="btn" href={`tel:+${number_}`}><Phone size={18} aria-hidden />Ligar</a>
                <a
                  className="btn" target="_blank" rel="noreferrer"
                  href={whatsappLink(number_, `Oi, ${firstName(notice.reportedBy ?? '')}. Vi seu aviso "${label(NOTICE_KINDS, notice.kind)}"${
                    notice.paddockName ? ` no pasto ${notice.paddockName}` : ''}, de ${dateTime(notice.occurredAt)}.`)}
                >
                  <MessageCircle size={18} aria-hidden />Chamar no WhatsApp
                </a>
              </div>
            ) : (
              <p className="soft">
                Sem telefone para ligar. Cadastre em <Link to="/pessoas">Pessoas</Link>, ou a própria pessoa em Meu perfil.
              </p>
            ))}

            {notice.talk.length > 0 && (
              <ul className="notice-talk" aria-label="Conversa">
                {notice.talk.map((one) => (
                  <li key={one.id} className={one.authorId === user.actorId ? 'mine' : ''}>
                    <p>{one.body}</p>
                    <small className="soft">{one.author}, {dateTime(one.createdAt)}</small>
                  </li>
                ))}
              </ul>
            )}

            {notice.status === 'RESOLVED' && (
              <p><strong>Resolvido</strong> por {notice.resolvedBy} em {dateTime(notice.resolvedAt)}
                {notice.resolutionNote && `: ${notice.resolutionNote}`}</p>
            )}

            {talks && (
              <>
                {reply.error && <Notice tone="warn">{messageOf(reply.error)}</Notice>}
                <Field label="Responder" hint="Quem avisou vê no celular">
                  <textarea value={body} maxLength={500} onChange={(event) => setBody(event.target.value)} />
                </Field>
                <div className="actions">
                  <Button type="submit" icon={Send} busy={reply.isPending} disabled={!body.trim()}>Enviar resposta</Button>
                </div>
              </>
            )}
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

/** A foto de quem avisou. Toque nela abre grande. */
function Photo({ id }: { id: string }) {
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState('');
  const [big, setBig] = useState(false);
  useEffect(() => {
    let gone = false;
    let made = '';
    fileUrl(`/notices/${encodeURIComponent(id)}/photo`).then(
      (value) => {
        made = value;
        if (gone) URL.revokeObjectURL(value);
        else setUrl(value);
      },
      (error) => { if (!gone) setProblem(messageOf(error)); },
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id]);
  if (problem) return <p className="soft">A foto não abriu. {problem}</p>;
  if (!url) return <p className="soft">Abrindo a foto…</p>;
  return (
    <>
      <button type="button" className="notice-photo" onClick={() => setBig(true)} aria-label="Ver a foto grande">
        <img src={url} alt="Foto mandada por quem avisou" />
      </button>
      {big && (
        <Dialog title="Foto do aviso" wide onClose={() => setBig(false)} footer={<Button onClick={() => setBig(false)}>Fechar foto</Button>}>
          <img className="notice-photo-big" src={url} alt="Foto mandada por quem avisou" />
        </Dialog>
      )}
    </>
  );
}

/** Onde a pessoa estava quando avisou. Só aparece quando ela mandou. */
function Place({ lat, lon, accuracyM }: { lat: number; lon: number; accuracyM: number | null }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const map = L.map(element.current!, { center: [lat, lon], zoom: 16 });
    addBaseMap(map, 'satelite');
    L.circle([lat, lon], { radius: accuracyM ?? 0, className: 'notice-spot' }).addTo(map);
    L.circleMarker([lat, lon], { radius: 8, className: 'notice-spot' }).addTo(map);
    return () => { map.remove(); };
  }, [lat, lon, accuracyM]);
  return (
    <figure className="notice-place">
      <div ref={element} className="notice-map" role="img" aria-label="Mapa do lugar do aviso" />
      <figcaption className="soft small">
        Lugar mandado por quem avisou
        {accuracyM !== null && `, com erro de até ${number(Math.round(accuracyM))} m`}
      </figcaption>
    </figure>
  );
}

function Item({ item, animal, onOpen, onResolve }: {
  item: FieldNotice; animal: Animal | undefined; onOpen: () => void; onResolve?: () => void;
}) {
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
        <div className="actions">
          {item.status === 'OPEN' && <Shortcut item={item} animal={animal} />}
          <Button icon={MessageCircle} onClick={onOpen}>
            {item.replies ? `Abrir conversa (${item.replies})` : 'Abrir aviso'}
          </Button>
          {onResolve && <Button icon={Check} onClick={onResolve}>Resolvido</Button>}
        </div>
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
  const [missing, setMissing] = useState(false);
  const refresh = () => {
    for (const key of ['notices', 'dashboard', 'audit']) void client.invalidateQueries({ queryKey: [key] });
  };
  const resolve = useMutation({
    mutationFn: () => send('POST', `/notices/${item.id}/resolve`, { note: note.trim() }),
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
      onSubmit={() => {
        setMissing(!note.trim());
        if (note.trim() && !resolve.isPending) resolve.mutate();
      }}
      footer={(
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" busy={resolve.isPending}>Marcar como resolvido</Button>
        </>
      )}
    >
      <div className="form">
        {resolve.error ? <Notice tone="warn">{messageOf(resolve.error)}</Notice>
          : missing && !note.trim() && <Notice tone="warn">Escreva o que foi feito.</Notice>}
        <p className="break">
          <strong>{label(NOTICE_KINDS, item.kind)}</strong>{subject && `, ${subject}`}
        </p>
        <Field label="O que foi feito" hint="Quem avisou vai ler">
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
