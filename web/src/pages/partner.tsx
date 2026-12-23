import { useMutation, useQueryClient } from '@tanstack/react-query';
import { NotebookPen, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { send } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, dateTime, NONE, number, today } from '../lib/format';
import { PARTNER_KINDS } from '../lib/labels';
import { useList, usePartners } from '../lib/queries';
import type { Partner } from '../lib/types';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, messageOf, Notice, PageHead, useToast } from '../ui/kit';
import { PickerField } from '../ui/picker';
import { DataTable } from '../ui/table';
import { KINDS, NOTE_KINDS, timeline, totals, versions, type History, type Item, type Kind, type Note } from './partner.data';
import { ActiveButton, cnpjText, FormDialog, PartnerDialog, Phone, useCanEdit } from './partners';
import './partners.css';

const STATE: Record<string, string> = {
  DRAFT: 'Ainda não saiu', DISPATCHED: 'Na estrada', RECEIVED: 'Recebido',
  RECEIVED_WITH_DISCREPANCY: 'Recebido com diferença', CANCELLED: 'Cancelado',
};
const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const late = (note: Note) => !note.closedAt && !!note.dueOn && note.dueOn < today();

export function PartnerPage() {
  const { partnerId = '' } = useParams();
  const partners = usePartners(true);
  return (
    <Loaded query={partners}>{(all) => {
      const partner = all.find((item) => item.id === partnerId);
      return partner
        ? <Content partner={partner} />
        : (
          <Card>
            <Empty title="Parceiro não encontrado" action={<Link className="btn" to="/parceiros">Ver os parceiros</Link>} />
          </Card>
        );
    }}
    </Loaded>
  );
}

function Content({ partner }: { partner: Partner }) {
  // Os mesmos papéis que a API deixa anotar.
  const canNote = useAuth().hasRole('PROD', 'TECN', 'ADMO');
  const canEdit = useCanEdit();
  const query = useList<History>(['partners', partner.id, 'history'], `/registry/partners/${partner.id}/history`);
  const [editing, setEditing] = useState(false);
  const [writing, setWriting] = useState<{ correct?: Note } | null>(null);
  const place = [partner.municipality, partner.uf].filter(Boolean).join(', ');

  return (
    <>
      <p><Link to="/parceiros">← Parceiros</Link></p>
      <PageHead
        title={partner.name}
        actions={canNote && query.data?.notes && (
          <Button variant="primary" icon={NotebookPen} onClick={() => setWriting({})}>Anotar combinado</Button>
        )}
      >
        {[PARTNER_KINDS[partner.kind] ?? partner.kind, place].filter(Boolean).join(', ')}
      </PageHead>
      <div className="stack">
        <Card>
          <div className="partner-facts">
            {!partner.active && <Badge tone="warn">Desativado</Badge>}
            <Phone value={partner.phone} />
            {partner.cnpj && <p>CNPJ <span className="mono">{cnpjText(partner.cnpj)}</span></p>}
            {partner.inspectionCode && <p>Inspeção <span className="mono">{partner.inspectionCode}</span></p>}
            {partner.rntrc && <p>RNTRC <span className="mono">{partner.rntrc}</span></p>}
            {partner.notes && <p className="soft">{partner.notes}</p>}
            {canEdit && (
              <div className="row">
                <Button small icon={Pencil} onClick={() => setEditing(true)}>Editar</Button>
                <ActiveButton name="partners" id={partner.id} active={partner.active} />
              </div>
            )}
          </div>
        </Card>
        <Loaded query={query}>
          {(history) => <Timeline history={history} onCorrect={canNote ? (note) => setWriting({ correct: note }) : undefined} partnerId={partner.id} />}
        </Loaded>
      </div>
      {editing && <PartnerDialog partner={partner} onClose={() => setEditing(false)} />}
      {writing && <NoteDialog partnerId={partner.id} correct={writing.correct} onClose={() => setWriting(null)} />}
    </>
  );
}

function Timeline({ history, partnerId, onCorrect }: { history: History; partnerId: string; onCorrect?: (note: Note) => void }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<Note | null>(null);
  const get = (key: string) => params.get(key) ?? '';
  const setParam = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });
  const kind = get('tipo');
  const from = get('de');
  const to = get('ate');

  const all = timeline(history);
  const inPeriod = all.filter((item) => (!from || item.day >= from) && (!to || item.day <= to));
  const rows = inPeriod.filter((item) => !kind || item.kind === kind);
  const sum = totals(inPeriod);
  const stats: [string, number][] = [
    ['Cabeças compradas', sum.bought], ['Cabeças vendidas', sum.sold], ['Enviadas para abate', sum.sentToSlaughter], ['Abatidas', sum.slaughtered],
    ['Viagens como transportador', sum.carried],
  ];
  const openDue = (history.notes ?? []).filter((note) => !note.correctedBy && !note.closedAt);

  return (
    <>
      {openDue.length > 0 && (
        <Card title="Combinados em aberto" flush>
          <ul className="partner-open">
            {openDue.map((note) => (
              <li key={note.id}>
                <button type="button" onClick={() => setOpen(note)}>
                  <span>
                    <strong>{NOTE_KINDS[note.kind] ?? note.kind}</strong> {note.note}
                    <small className="soft">
                      {date(note.day)}{note.amount !== null && `, ${money(note.amount)}`}{note.dueOn && `, prazo ${date(note.dueOn)}`}
                    </small>
                  </span>
                  {late(note) && <Badge tone="warn">Prazo passou</Badge>}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Histórico" flush>
        {all.length === 0
          ? (
            <Empty title="Nada registrado com este parceiro">
              As compras dele, os embarques para ele, o transporte, os abates e os combinados aparecem aqui.
            </Empty>
          )
          : (
            <>
              <div className="filters">
                <PickerField
                  label="Tipo" value={kind} onChange={(value) => setParam('tipo', value)}
                  options={[
                    { value: '', label: 'Tudo' },
                    ...(Object.keys(KINDS) as Kind[]).filter((id) => all.some((item) => item.kind === id)).map((id) => ({ value: id, label: KINDS[id] })),
                  ]}
                />
                <Field label="De"><input type="date" value={from} max={to || undefined} onChange={(event) => setParam('de', event.target.value)} /></Field>
                <Field label="Até"><input type="date" value={to} min={from} onChange={(event) => setParam('ate', event.target.value)} /></Field>
              </div>
              <div className="stats partner-stats">
                {stats.map(([name, value]) => <div key={name} className="stat"><span>{name}</span><strong>{number(value)}</strong></div>)}
              </div>
              {rows.length === 0
                ? <Empty title="Nada com esses filtros" action={<Button onClick={() => setParams({}, { replace: true })}>Limpar filtros</Button>} />
                : (
                  <div><DataTable
                    rows={rows}
                    rowKey={(item) => item.id}
                    noun={['registro', 'registros']}
                    onOpen={(item: Item) => { if (item.note) setOpen(item.note); else if (item.to) navigate(item.to); }}
                    columns={[
                      {
                        id: 'title', label: 'O que foi', search: (item) => `${item.title} ${KINDS[item.kind]}`,
                        render: (item) => <><strong>{KINDS[item.kind]}</strong><div className="soft small break">{item.title}</div></>,
                      },
                      { id: 'day', label: 'Dia', sort: (item) => item.day, search: (item) => date(item.day), render: (item) => date(item.day) },
                      {
                        id: 'state', label: 'Situação',
                        search: (item) => item.status ? STATE[item.status] : null,
                        render: (item) => item.note
                          ? <Badge tone={item.note.closedAt ? 'ok' : late(item.note) ? 'warn' : 'tag'}>{item.note.closedAt ? 'Resolvido' : 'Em aberto'}</Badge>
                          : item.status ? STATE[item.status] ?? item.status : NONE,
                      },
                    ]}
                  /></div>
                )}
            </>
          )}
      </Card>
      <p className="soft small">
        A compra aparece quando o vendedor é escolhido no cadastro do animal, pelo site.
      </p>
      {open && (
        <NoteView
          note={open}
          all={history.notes ?? []}
          partnerId={partnerId}
          onCorrect={onCorrect && (() => { setOpen(null); onCorrect(open); })}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function useRefresh() {
  const client = useQueryClient();
  return () => Promise.all(['partners', 'audit'].map((key) => client.invalidateQueries({ queryKey: [key] })));
}

function NoteView({ note, all, partnerId, onCorrect, onClose }: {
  note: Note; all: Note[]; partnerId: string; onCorrect?: () => void; onClose: () => void;
}) {
  const toast = useToast();
  const refresh = useRefresh();
  const [closing, setClosing] = useState('');
  const canClose = !!onCorrect && !note.closedAt;
  const close = useMutation({
    mutationFn: () => send('POST', `/registry/partners/${partnerId}/notes/${note.id}/close`, { note: closing.trim() }),
    onSuccess: async () => { await refresh(); toast('Combinado resolvido.'); onClose(); },
  });
  const [current, ...older] = versions(note, all) as [Note, ...Note[]];

  return (
    <Dialog
      title={NOTE_KINDS[current.kind] ?? current.kind}
      onClose={onClose}
      onSubmit={canClose ? () => { if (closing.trim().length >= 3 && !close.isPending) close.mutate(); } : undefined}
      footer={(
        <>
          {canClose ? <Button onClick={onCorrect}>Corrigir</Button> : <Button onClick={onClose}>Fechar</Button>}
          {canClose && <Button type="submit" variant="primary" disabled={closing.trim().length < 3} busy={close.isPending}>Marcar como resolvido</Button>}
        </>
      )}
    >
      <div className="form">
        {close.error && <Notice tone="warn">{messageOf(close.error)}</Notice>}
        <p className="break">{current.note}</p>
        <dl className="facts">
          <div><dt>Dia</dt><dd>{date(current.day)}</dd></div>
          <div><dt>Valor</dt><dd>{current.amount === null ? NONE : money(current.amount)}</dd></div>
          <div><dt>Prazo</dt><dd>{current.dueOn ? date(current.dueOn) : NONE}{late(current) && ' (passou)'}</dd></div>
          <div><dt>Anotado por</dt><dd>{current.createdByName ?? NONE} em {dateTime(current.createdAt)}</dd></div>
        </dl>
        {current.closedAt && (
          <Notice tone="ok">Resolvido por {current.closedByName ?? NONE} em {dateTime(current.closedAt)}. {current.closingNote}</Notice>
        )}
        {older.length > 0 && (
          <div>
            <h3>Antes da correção</h3>
            {older.map((old) => (
              <p key={old.id} className="soft small break">
                {date(old.day)}: {old.note}{old.amount !== null && `, ${money(old.amount)}`} ({old.createdByName ?? NONE}, {dateTime(old.createdAt)})
              </p>
            ))}
          </div>
        )}
        {canClose && (
          <Field label="Como foi resolvido?" hint="Pelo menos 3 letras">
            <textarea value={closing} maxLength={300} onChange={(event) => setClosing(event.target.value)} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function NoteDialog({ partnerId, correct, onClose }: { partnerId: string; correct?: Note; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh();
  const [kind, setKind] = useState(correct?.kind ?? '');
  const [day, setDay] = useState(correct?.day ?? today());
  const [text, setText] = useState(correct?.note ?? '');
  const [amount, setAmount] = useState(correct?.amount === null || correct?.amount === undefined ? '' : String(correct.amount));
  const [due, setDue] = useState(correct?.dueOn ?? '');
  const [problem, setProblem] = useState('');
  const save = useMutation({
    mutationFn: () => send('POST', `/registry/partners/${partnerId}/notes`, {
      kind, happenedOn: day, note: text.trim(),
      amount: amount === '' ? null : Number(amount), dueOn: due || null,
      ...(correct && { correctionOf: correct.id }),
    }),
    onSuccess: async () => { await refresh(); toast(correct ? 'Combinado corrigido.' : 'Combinado anotado.'); onClose(); },
  });

  return (
    <FormDialog
      title={correct ? 'Corrigir combinado' : 'Anotar combinado'}
      action={correct ? 'Salvar correção' : 'Anotar combinado'}
      busy={save.isPending}
      error={problem || (save.error ? messageOf(save.error) : '')}
      onClose={onClose}
      onSubmit={() => {
        const missing = !kind ? 'Escolha o tipo.' : !day ? 'Escolha o dia.' : text.trim().length < 3 ? 'Escreva o que foi combinado.' : '';
        setProblem(missing);
        if (!missing) save.mutate();
      }}
    >
      {correct && <Notice>O texto antigo continua guardado.</Notice>}
      <div className="form-row">
        <Field label="Tipo">
          <select value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">Escolha</option>
            {Object.entries(NOTE_KINDS).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Field>
        <Field label="Dia">
          <input type="date" value={day} max={today()} onChange={(event) => setDay(event.target.value)} />
        </Field>
      </div>
      <Field label="O que foi combinado">
        <textarea value={text} maxLength={1000} onChange={(event) => setText(event.target.value)} />
      </Field>
      <div className="form-row">
        <Field label="Valor em reais" hint="Se tiver">
          <input type="number" inputMode="decimal" step="0.01" min={0} value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="Prazo" hint="Se tiver">
          <input type="date" value={due} onChange={(event) => setDue(event.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}
