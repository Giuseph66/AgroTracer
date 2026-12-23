/** Avisos: tudo o que precisa da pessoa, em todas as fazendas dela. */
import { Check, CheckCheck, ClipboardList, Clock, EyeOff, Undo2 } from 'lucide-react';
import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { useAuth } from '../lib/auth';
import { canNotify, setNotify, useNotify } from '../lib/desktop';
import { date, number, plural } from '../lib/format';
import {
  actionOf, idOf, isMuted, isOpen, latestDay, matches, ruleOf, SUBJECTS, VIEWS,
  type Filters, type Inbox, type Notification, type View,
} from '../lib/inbox';
import { useInbox, useMark, type Mark } from '../lib/inbox-data';
import { usePageSearch } from '../lib/page-search';
import { usePreferences } from '../lib/settings';
import { inSupport } from '../lib/support';
import { ICONS, useOpenNotification } from '../ui/attention';
import { Badge, Button, Card, Empty, Field, Loaded, messageOf, PageHead, useToast } from '../ui/kit';
import './settings.css';
import './inbox.css';

const GROUPS = [
  { tone: 'urgent', title: 'Urgente' },
  { tone: 'warn', title: 'Precisa de atenção' },
  { tone: 'info', title: 'Lembretes' },
] as const;

const NONE: string[] = [];

export function InboxPage() {
  const query = useInbox();
  return (
    <>
      <PageHead title="Avisos">O que precisa de você. Some sozinho quando o problema acaba.</PageHead>
      <div className="stack">
        <Loaded query={query}>{(inbox) => <List inbox={inbox} />}</Loaded>
        <Desktop />
      </div>
    </>
  );
}

function List({ inbox }: { inbox: Inbox }) {
  const { user } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const preferences = usePreferences();
  const muted = preferences.data?.mutedAlerts ?? NONE;
  const mark = useMark();
  const open = useOpenNotification();
  const writes = !inSupport(user);

  const wanted = params.get('ver') ?? '';
  const filters: Filters = {
    view: wanted in VIEWS ? wanted as View : 'abertos',
    subject: params.get('assunto') ?? '',
    farm: params.get('fazenda') ?? '',
    from: params.get('de') ?? '',
    to: params.get('ate') ?? '',
  };
  const setParam = (key: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });

  const items = inbox.items;
  const heard = items.filter((item) => !isMuted(item, muted));
  const text = useCallback((item: Notification) =>
    [item.title, item.detail, item.farmName, ...item.examples.map((one) => one.label)].filter(Boolean).join(' '), []);
  const { rows: shown, query, clear } = usePageSearch(heard.filter((item) => matches(item, filters)), text);

  const act = (change: Mark, said?: string) => mark.mutate(change, {
    onSuccess: () => { if (said) toast(said); },
    onError: (error) => toast(messageOf(error)),
  });
  const fresh = shown.filter((item) => item.status === 'NEW');
  const present = [...new Set(heard.map((item) => ruleOf(item)))];
  const off = items.length - heard.length;
  const filtering = !!(filters.subject || filters.farm || filters.from || filters.to || query || filters.view !== 'abertos');

  return (
    <>
      <div className="card">
        <div className="filters inbox-filters">
          <Field label="Mostrar">
            <select value={filters.view} onChange={(event) => setParam('ver', event.target.value === 'abertos' ? '' : event.target.value)}>
              {Object.entries(VIEWS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
          <Field label="Assunto">
            <select value={filters.subject} onChange={(event) => setParam('assunto', event.target.value)}>
              <option value="">Todos</option>
              {Object.entries(SUBJECTS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
          {inbox.farms.length > 1 && (
            <Field label="Fazenda">
              <select value={filters.farm} onChange={(event) => setParam('fazenda', event.target.value)}>
                <option value="">Todas</option>
                {inbox.farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Do dia">
            <input type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => setParam('de', event.target.value)} />
          </Field>
          <Field label="Até o dia">
            <input type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => setParam('ate', event.target.value)} />
          </Field>
          {writes && fresh.length > 0 && (
            <Button icon={CheckCheck} onClick={() => act({ action: 'seen', items: fresh }, 'Marcados como vistos')}>
              Marcar tudo como visto
            </Button>
          )}
        </div>
      </div>

      {shown.length === 0 && (
        <Card>
          {filtering && heard.length > 0 ? (
            <Empty
              title="Nenhum aviso com este filtro"
              action={<Button onClick={() => { clear(); setParams({}, { replace: true }); }}>Limpar filtros</Button>}
            />
          ) : <Empty title="Tudo em dia">Nada precisa de você agora.</Empty>}
        </Card>
      )}

      {GROUPS.map(({ tone, title }) => {
        const group = shown.filter((item) => item.tone === tone);
        if (group.length === 0) return null;
        return (
          <section key={tone} aria-labelledby={`avisos-${tone}`}>
            <h2 id={`avisos-${tone}`} className="inbox-group">{title} <span>{number(group.length)}</span></h2>
            <ul className="inbox">
              {group.map((item) => (
                <Row
                  key={idOf(item)} item={item} farms={inbox.farms.length} writes={writes} act={act}
                  onOpen={(to) => open(item, to)}
                  onMute={present.includes(ruleOf(item)) && preferences.data ? () => {
                    preferences.save.mutate({ mutedAlerts: [...muted, ruleOf(item)] });
                    toast('Você não vai mais ver este tipo de aviso');
                  } : undefined}
                />
              ))}
            </ul>
          </section>
        );
      })}

      {off > 0 && (
        <p className="soft">
          Você desligou {plural(off, 'aviso', 'avisos')}. <Link to="/ajustes">Ligar de novo em Ajustes</Link>
        </p>
      )}
    </>
  );
}

function Row({ item, farms, writes, act, onOpen, onMute }: {
  item: Notification;
  farms: number;
  writes: boolean;
  act: (change: Mark, said?: string) => void;
  onOpen: (to?: string) => void;
  onMute?: () => void;
}) {
  const Icon = ICONS[ruleOf(item)] ?? ClipboardList;
  const day = latestDay(item);
  const rest = item.count - item.examples.length;
  return (
    <li className={`card inbox-item ${item.tone} ${item.status === 'NEW' ? 'new' : ''}`}>
      <span className="inbox-figure" aria-hidden><Icon size={26} /></span>
      <div className="inbox-body">
        <div className="inbox-head">
          <h3><b>{number(item.count)}</b> {item.title}</h3>
          {item.status === 'NEW' && <Badge tone="tag">Novo</Badge>}
          {item.status === 'DONE' && <Badge tone="ok">Feito</Badge>}
          {item.status === 'SNOOZED' && <Badge>Adiado até {date(item.snoozeUntil)}</Badge>}
        </div>
        <p className="soft">{item.detail}</p>
        {item.examples.length > 0 && (
          <ul className="inbox-things">
            {item.examples.map((one, index) => (
              <li key={index}>
                {one.to
                  ? <a href={one.to} onClick={(event) => { event.preventDefault(); onOpen(one.to!); }}>{one.label}</a>
                  : <span>{one.label}</span>}
              </li>
            ))}
            {rest > 0 && item.examples.length >= 5 && <li className="soft">e mais {number(rest)}</li>}
          </ul>
        )}
        <p className="soft small">
          {[farms > 1 ? item.farmName ?? 'Vale para todas as fazendas' : null, day && `Data: ${date(day)}`]
            .filter(Boolean).join(' · ')}
        </p>
        <div className="actions">
          <Button variant="primary" onClick={() => onOpen()}>{actionOf(item)}</Button>
          {writes && (isOpen(item) ? (
            <>
              <Button icon={Check} onClick={() => act({ action: 'done', items: [item] }, 'Aviso dado por feito')}>Feito</Button>
              <label className="inbox-snooze">
                <Clock size={18} aria-hidden />
                <select
                  aria-label="Adiar este aviso" value=""
                  onChange={(event) => act({ action: 'snooze', days: Number(event.target.value), items: [item] }, 'Aviso adiado')}
                >
                  <option value="" disabled>Adiar</option>
                  <option value="1">Até amanhã</option>
                  <option value="3">Por 3 dias</option>
                  <option value="7">Por 7 dias</option>
                </select>
              </label>
              {item.status === 'NEW' && <Button variant="quiet" onClick={() => act({ action: 'seen', items: [item] })}>Já vi</Button>}
              {item.tone !== 'urgent' && onMute && <Button variant="quiet" icon={EyeOff} onClick={onMute}>Não avisar disto</Button>}
            </>
          ) : (
            <Button icon={Undo2} onClick={() => act({ action: 'reopen', items: [item] }, 'Voltou para a lista')}>Voltar para a lista</Button>
          ))}
        </div>
      </div>
    </li>
  );
}

function Desktop() {
  const { user } = useAuth();
  const on = useNotify(user.actorId);
  const toast = useToast();
  if (!canNotify()) return null;
  return (
    <Card>
      <label className="switch-row inbox-desktop">
        <span>
          <strong>Avisar neste computador</strong>
          <small>Com o site aberto em outra aba, o navegador mostra quando chega aviso novo.</small>
        </span>
        <input
          type="checkbox" role="switch" className="switch" checked={on}
          onChange={(event) => {
            void setNotify(user.actorId, event.target.checked).then((done) => {
              if (!done) toast('O navegador não deixou. Libere os avisos nas configurações dele.');
            });
          }}
        />
      </label>
    </Card>
  );
}
