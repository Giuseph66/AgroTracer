import './audit.css';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { get } from '../lib/api';
import { AREAS } from '../lib/areas';
import { useAuth } from '../lib/auth';
import { describe } from '../lib/describe';
import { date, dateTime, number, plural, NONE } from '../lib/format';
import { AUDIT, EVENTS, label, NOTICE_KINDS, PROBLEMS, ROLES } from '../lib/labels';
import { useSearchBox } from '../lib/page-search';
import { usePaddocks, useProducts } from '../lib/queries';
import type { AuditEntry } from '../lib/types';
import { Badge, Button, Card, Dialog, Empty, Field, Loaded, PageHead } from '../ui/kit';
import { PageSizeSelect, usePageSize } from '../ui/page-size';
import { PickerField } from '../ui/picker';

const ACTIONS: Record<string, string> = {
  PARTNER_CREATED: 'Cadastro de parceiro',
  PARTNER_UPDATED: 'Mudança em parceiro',
  PARTNER_NOTE_CREATED: 'Combinado anotado',
  PARTNER_NOTE_CORRECTED: 'Combinado corrigido',
  PARTNER_NOTE_CLOSED: 'Combinado encerrado',
  VEHICLE_CREATED: 'Cadastro de veículo',
  VEHICLE_UPDATED: 'Mudança em veículo',
  DRIVER_CREATED: 'Cadastro de motorista',
  DRIVER_UPDATED: 'Mudança em motorista',
  DRIVER_MERGED: 'Motoristas juntados',
  DOCUMENT_STORED: 'Documento guardado',
  INVOICE_DRAFT_CREATED: 'Rascunho de nota',
  INVOICE_DRAFT_UPDATED: 'Mudança em rascunho de nota',
  INVOICE_DRAFT_DISCARDED: 'Rascunho de nota excluído',
  HEALTH_PROTOCOL_CREATED: 'Regra do calendário',
  HEALTH_PROTOCOL_UPDATED: 'Mudança no calendário',
  PROPERTY_UPDATED: 'Mudança em propriedade',
  ORGANIZATION_UPDATED: 'Mudança na organização',
  SETTINGS_UPDATED: 'Mudança nos ajustes',
  PASSWORD_CHANGED: 'Troca de senha',
  BACKUP_EXPORTED: 'Cópia dos dados',
  USER_CREATED: 'Cadastro de pessoa',
  USER_ACCESS_UPDATED: 'Mudança de acesso',
  PAIRING_CODE_CREATED: 'Código de entrada',
  DEVICE_UPDATED: 'Mudança em aparelho',
  DEVICE_RELEASED: 'Aparelho desligado da conta',
  PHONE_RELEASED: 'Vaga de celular liberada',
  PROPERTY_CREATED: 'Cadastro de propriedade',
  PLAN_CREATED: 'Plano criado',
  PLAN_UPDATED: 'Mudança em plano',
  PLAN_ARCHIVED: 'Plano tirado da lista',
  CLIENT_PLAN_CHANGED: 'Troca de plano',
  FARM_REQUESTED: 'Pedido de fazenda',
  FARM_APPROVED: 'Fazenda autorizada',
  FARM_DENIED: 'Pedido de fazenda recusado',
  CONFLICT_RESOLVED: 'Pendência resolvida',
  FIELD_NOTICE_RESOLVED: 'Aviso resolvido',
  TASK_CREATED: 'Tarefa criada',
  TASK_CHANGED: 'Mudança em tarefa',
  TASK_CANCELLED: 'Tarefa cancelada',
  TASK_DONE: 'Tarefa feita',
  DOCUMENT_READ: 'Documento aberto',
  CLIENT_CREATED: 'Cadastro de cliente',
  RELEASE_MARKED: 'Versão do aplicativo',
  ANNOUNCEMENT_PUBLISHED: 'Comunicado publicado',
  ANNOUNCEMENT_WITHDRAWN: 'Comunicado tirado do ar',
  BILLING_CHANGED: 'Vencimento da cobrança',
  BILLING_PAID: 'Pagamento registrado',
  HELP_OPENED: 'Pedido de ajuda',
  HELP_CLOSED: 'Pedido de ajuda encerrado',
  LOGO_CHANGED: 'Logotipo',
  LOGO_REMOVED: 'Logotipo tirado',
  CLIENT_UPDATED: 'Mudança em cliente',
  CLIENT_SUSPENDED: 'Cliente suspenso',
  CLIENT_REACTIVATED: 'Cliente reativado',
  SUPPORT_STARTED: 'Entrada do suporte',
  SUPPORT_ENDED: 'Saída do suporte',
  SUPPORT_CLOSED_BY_REQUEST: 'Acesso do suporte encerrado',
  SUPPORT_ALLOWED: 'Suporte liberado',
  SUPPORT_BLOCKED: 'Suporte fechado',
  API_KEY_CREATED: 'Criação de chave',
  API_KEY_REVOKED: 'Chave cancelada',
  PROFILE_UPDATED: 'Mudança nos próprios dados',
  SESSIONS_ENDED: 'Saída dos outros aparelhos',
  CLIENT_ADMIN_PASSWORD_RESET: 'Senha provisória de administrador',
  CATALOG_PRODUCT_CREATED: 'Cadastro de produto',
  CATALOG_PRODUCT_UPDATED: 'Mudança em produto',
  TWO_STEP_ENABLED: 'Duas etapas ligada',
  TWO_STEP_DISABLED: 'Duas etapas desligada',
  PLATFORM_ADMIN_SET: 'Administrador da plataforma',
  DEVICE_ENTERED: 'Entrada no aparelho',
  SITE_ENTERED: 'Entrada no site',
  ROLE_CREATED: 'Cadastro de papel',
  ROLE_UPDATED: 'Mudança em papel',
  ROLE_ARCHIVED: 'Papel excluído',
  DEVICE_REFUSED: 'Tentativa em aparelho bloqueado',
};

/** A pessoa fez em si mesma: repetir o nome depois da frase não diz nada. */
const OWN = ['PASSWORD_CHANGED', 'PROFILE_UPDATED', 'SESSIONS_ENDED', 'TWO_STEP_ENABLED', 'TWO_STEP_DISABLED', 'PLATFORM_ADMIN_SET', 'RELEASE_MARKED', 'LOGO_CHANGED', 'LOGO_REMOVED'];

const FIELDS: Record<string, string> = {
  kind: 'tipo', name: 'nome', cnpj: 'CNPJ', municipality: 'município', uf: 'UF', phone: 'telefone',
  inspectionCode: 'registro de inspeção', rntrc: 'RNTRC', rntrcValidUntil: 'validade do RNTRC',
  lat: 'localização', lon: 'localização', notes: 'observação', active: 'situação', plate: 'placa',
  description: 'descrição', capacityHead: 'capacidade', carrierPartnerId: 'transportadora',
  licenseValidUntil: 'validade do documento', licenseCategory: 'categoria da CNH', autonomous: 'autônomo',
  tradeName: 'nome fantasia', legalName: 'nome', email: 'e-mail', stateRegistration: 'inscrição estadual',
  officialPropertyCode: 'código oficial', productCode: 'produto', productName: 'produto', propertyName: 'fazenda',
  sex: 'sexo', minAgeMonths: 'idade mínima',
  maxAgeMonths: 'idade máxima', repeatDays: 'repetição', propertyId: 'fazenda', userId: 'entrada no sistema',
  note: 'anotação', carrierName: 'transportadora', userName: 'pessoa ligada', roleNames: 'papéis', status: 'situação', label: 'nome do aparelho', uiMode: 'modo do aplicativo', activeIngredient: 'princípio ativo', withdrawalSlaughterDays: 'carência de abate',
  withdrawalMilkDays: 'carência de leite', target: 'doença que previne',
  'alerts.documentDays': 'prazo de documento', 'alerts.gtaDays': 'prazo da GTA', 'alerts.noWeightDays': 'tempo sem pesagem',
  'alerts.calvingDays': 'prazo de parto', 'alerts.withdrawalDays': 'fim da carência', 'alerts.silentDeviceDays': 'celular sem sinal',
  'alerts.examDays': 'espera de exame', 'alerts.weaningMonths': 'idade do desmame', 'herd.targetWeightKg': 'peso de venda', 'shipment.requireGta': 'GTA na saída',
  'shipment.requireInvoice': 'nota fiscal na saída', 'shipment.requireLoaded': 'conferência do carregamento',
  'tracking.enabled': 'rastreio', 'tracking.intervalSeconds': 'tempo do rastreio', 'trough.scale': 'escala do cocho',
};

type Entry = AuditEntry & {
  source: 'admin' | 'field' | 'entry' | 'refused';
  receivedAt: string | null;
  bySupport: boolean;
  /** Nulo nas mudanças antigas: não se guardava de onde vinham. */
  origin: 'site' | 'app' | null;
  deviceName: string | null;
  payload: Record<string, unknown> | null;
  previous: Record<string, unknown> | null;
};

const text = (value: unknown) => typeof value === 'string' ? value : '';

function sentence(entry: AuditEntry): string {
  const detail = entry.detail ?? {};
  const notice = entry.action === 'FIELD_NOTICE_RESOLVED';
  const target = notice ? NOTICE_KINDS[text(detail.kind)]?.toLowerCase() ?? '' : {
    USER: entry.targetName ?? 'uma pessoa',
    DEVICE: entry.targetName ?? '',
    PROPERTY: text(detail.name),
    PARTNER: text(detail.name),
    DRIVER: text(detail.name),
    VEHICLE: text(detail.plate),
    DOCUMENT: text(detail.name),
    INVOICE_DRAFT: text(detail.name),
    HEALTH_PROTOCOL: text(detail.name),
    ROLE: text(detail.name),
    ORGANIZATION: text(detail.name),
    API_KEY: text(detail.name),
    TASK: text(detail.name),
    CONFLICT: PROBLEMS[text(detail.type)]?.title.toLowerCase() ?? '',
  }[entry.targetType ?? ''] ?? entry.targetName ?? text(detail.name);
  const separator = (notice || entry.targetType === 'CONFLICT') && target ? ': ' : ' ';
  // Ação que a tela ainda não conhece vira frase genérica, nunca o código.
  const what = AUDIT[entry.action] ?? 'fez uma mudança';
  return `${entry.actorName ?? 'Alguém'} ${what}${target && !OWN.includes(entry.action) ? separator + target : ''}`;
}

const UI_MODE_NAMES: Record<string, string> = {
  management: 'Gestão', field: 'Campo', operator: 'Operador', technical: 'Técnico',
};

function details(entry: AuditEntry): string[] {
  const detail = entry.detail ?? {};
  const device = entry.targetType === 'DEVICE';
  const status: Record<string, string> = device
    ? { ACTIVE: 'Aparelho liberado', BLOCKED: 'Aparelho bloqueado' }
    : { ACTIVE: 'Acesso liberado', SUSPENDED: 'Acesso suspenso' };
  const name = text(detail.name) || text(detail.label);
  return [
    ['USER', 'DEVICE'].includes(entry.targetType ?? '') && name && `Nome: ${name}`,
    'uiMode' in detail && `Modo do aplicativo: ${UI_MODE_NAMES[text(detail.uiMode)] ?? 'a pessoa escolhe'}`,
    detail.twoStepReset === true && 'Tirou a verificação em duas etapas',
    // Zero quer dizer todas: não pode sumir.
    typeof detail.properties === 'number' &&
      `Fazendas: ${detail.properties === 0 ? 'todas' : plural(detail.properties, 'marcada', 'marcadas')}`,
    text(detail.reason) && `Motivo: ${text(detail.reason)}`,
    Array.isArray(detail.roles) && `Papéis: ${detail.roles.map((code) => label(ROLES, String(code))).join(', ')}`,
    status[text(detail.status)],
    detail.outcome === 'RESOLVED' && 'Marcada como resolvida',
    detail.outcome === 'DISCARDED' && 'Descartada',
    text(detail.note) && `Anotação: ${text(detail.note)}`,
    entry.action === 'DRIVER_MERGED' && `Cadastro repetido: ${text(detail.other)}`,
    entry.action === 'DRIVER_MERGED' && typeof detail.trips === 'number' &&
      `Viagens que passaram para o que ficou: ${detail.trips}`,
  ].filter((item): item is string => !!item);
}

type Names = Parameters<typeof describe>[2];

/** A frase da linha: quem fez o quê. */
function headline(entry: Entry): string {
  const who = entry.actorName ?? 'Alguém';
  const what = EVENTS[entry.action] ?? 'um registro';
  const animal = entry.targetType === 'ANIMAL' && entry.targetName ? `, animal ${entry.targetName}` : '';
  if (entry.source === 'field') return `${who} registrou: ${what}${animal}`;
  if (entry.source === 'refused') return `Recusado: ${what}, de ${entry.actorName ?? 'alguém'}${animal}`;
  if (entry.action === 'SITE_ENTERED') return `${who} entrou no site`;
  if (entry.source === 'entry') return `${who} entrou no aparelho ${entry.targetName ?? ''}`.trim();
  if (entry.action === 'DEVICE_REFUSED' && entry.detail?.how === 'session') {
    return `O aplicativo aberto no aparelho bloqueado ${entry.targetName ?? ''} foi recusado (${who})`;
  }
  return sentence(entry);
}

function where(entry: Entry): string {
  if (entry.origin === 'site') return 'Site';
  if (entry.origin === 'app') return entry.deviceName ? `Aparelho: ${entry.deviceName}` : 'Aplicativo';
  return 'Não foi guardado';
}

/** Um valor de antes ou depois em palavras. */
function value(field: string, raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return 'vazio';
  if (field === 'active') return raw ? 'ativo' : 'desativado';
  if (field === 'status') {
    return ({ ACTIVE: 'liberado', SUSPENDED: 'suspenso', BLOCKED: 'bloqueado' } as Record<string, string>)[String(raw)] ?? String(raw);
  }
  if (field === 'uiMode') return UI_MODE_NAMES[String(raw)] ?? 'a pessoa escolhe';
  if (typeof raw === 'boolean') return raw ? 'sim' : 'não';
  if (typeof raw === 'number') return number(raw, Number.isInteger(raw) ? 0 : 2);
  if (Array.isArray(raw)) return raw.every((item) => typeof item !== 'object') ? raw.join(', ') || 'nenhum' : plural(raw.length, 'item', 'itens');
  if (typeof raw === 'object') return 'lista de opções';
  const word = String(raw);
  if (/^\d{4}-\d{2}-\d{2}$/.test(word)) return date(word);
  return ({ BLOCK: 'impede', WARN: 'só avisa', OFF: 'desligado' } as Record<string, string>)[word] ?? word;
}

type Change = { field: string; before: string; after: string };

/** `area.HERD` é a parte do sistema que um papel alcança. */
const fieldName = (field: string) =>
  FIELDS[field] ?? AREAS.find((area) => `area.${area.key}` === field)?.label ?? 'outro dado';

function changesOf(entry: Entry): { rows: Change[]; hidden: string[] } {
  if (entry.action === 'CORRECTED') {
    const after = (entry.payload?.correctedFields ?? {}) as Record<string, unknown>;
    return {
      hidden: [],
      rows: Object.keys(after).map((field) => ({
        field: field === 'weightKg' ? 'peso em kg' : 'valor',
        before: value(field, entry.previous?.[field]),
        after: value(field, after[field]),
      })),
    };
  }
  const detail = entry.detail ?? {};
  const before = (detail.before ?? {}) as Record<string, unknown>;
  const after = (detail.after ?? {}) as Record<string, unknown>;
  const rows = Object.keys(after).map((field) => ({
    field: fieldName(field), before: value(field, before[field]), after: value(field, after[field]),
  }));
  const listed = [detail.changed, detail.fields].flatMap((list) => Array.isArray(list) ? list.map(String) : []);
  const hidden = [...new Set([
    ...listed.filter((field) => !(field in after)).map(fieldName),
    ...(detail.phoneChanged ? ['telefone'] : []),
    ...(detail.emailChanged ? ['e-mail'] : []),
    ...(detail.passwordChanged ? ['senha'] : []),
  ])];
  // Nome da pessoa e nome do item já aparecem pelo campo quando mudam.
  return { rows, hidden: hidden.filter((name) => !rows.some((row) => row.field === name)) };
}

/** O que foi registrado, além da frase. */
function facts(entry: Entry, names: Names): string[] {
  if (entry.source === 'admin') return details(entry);
  if (entry.source === 'entry') return [entry.detail?.how === 'code' ? 'Entrou com o código de 8 números' : 'Entrou com e-mail e senha'];
  const said = describe(entry.action, entry.payload, names);
  const note = text(entry.payload?.note);
  return [
    entry.source === 'refused' && (PROBLEMS[text(entry.detail?.type)]?.title ?? 'Não passou nas regras'),
    said !== NONE && entry.action !== 'CORRECTED' && said,
    note && !said.includes(note) && `Anotação: ${note}`,
    text(entry.payload?.reason) && entry.action === 'CORRECTED' && `Motivo: ${text(entry.payload?.reason)}`,
  ].filter((item): item is string => !!item);
}

/** Onde ver o item de que a linha fala. */
function linkOf(entry: Entry): { to: string; text: string } | null {
  if (entry.source === 'refused') return { to: '/pendencias', text: 'Ver em Pendências' };
  const links: Record<string, [string, string]> = {
    USER: ['/pessoas', 'Ver em Pessoas'],
    DEVICE: [`/aparelhos?aparelho=${entry.targetId}`, 'Ver o aparelho'],
    ANIMAL: [`/rebanho/${entry.targetId}`, 'Ver o animal'],
    SHIPMENT: ['/embarques', 'Ver em Embarques'],
    PARTNER: ['/parceiros', 'Ver em Parceiros'],
    VEHICLE: ['/frota', 'Ver em Frota'],
    DRIVER: ['/frota?aba=motoristas', 'Ver em Frota'],
    PROPERTY: ['/propriedades', 'Ver em Propriedades'],
    DOCUMENT: ['/documentos', 'Ver em Documentos'],
    INVOICE_DRAFT: ['/nota-fiscal?aba=rascunhos', 'Ver em Nota fiscal'],
    HEALTH_PROTOCOL: ['/calendario', 'Ver no Calendário'],
    ROLE: ['/papeis', 'Ver em Papéis e acessos'],
    ORGANIZATION: ['/ajustes', 'Ver em Ajustes'],
    CONFLICT: ['/pendencias', 'Ver em Pendências'],
  };
  const found = links[entry.targetType ?? ''];
  return found ? { to: found[0], text: found[1] } : null;
}

export function AuditPage() {
  // O livro é da organização inteira: a API recusa quem só alcança algumas fazendas.
  const restricted = !!(useAuth().user as { propertyIds?: string[] | null }).propertyIds;
  return (
    <>
      <PageHead title="Quem mexeu">O que foi mudado no cadastro, registrado no campo e recusado. Toque numa linha para ver.</PageHead>
      <Card flush>
        {restricted
          ? <Empty title="Só para quem vê todas as fazendas">Peça ao administrador da sua organização.</Empty>
          : <Book />}
      </Card>
    </>
  );
}

const SOURCES = [
  ['admin', 'Mudanças de cadastro e acesso'],
  ['field', 'Registros do campo e do site'],
  ['entry', 'Entradas no site e em aparelho'],
  ['refused', 'Registros recusados'],
] as const;

function Book() {
  const [params, setParams] = useSearchParams();
  const size = usePageSize();
  const { query: typed, setQuery, report } = useSearchBox();
  const id = useId();
  const [words, setWords] = useState('');
  useEffect(() => {
    const wait = setTimeout(() => setWords(typed.trim()), 300);
    return () => clearTimeout(wait);
  }, [typed]);

  const names = { tipo: 'source', acao: 'action', origem: 'origin', pessoa: 'actor', de: 'from', ate: 'to', suporte: 'support', aparelho: 'device' };
  const filters = Object.fromEntries(Object.keys(names).map((key) => [key, params.get(key) ?? ''])) as Record<keyof typeof names, string>;
  const filtered = Object.values(filters).some(Boolean);
  const page = Math.max(1, Number(params.get('pagina')) || 1);

  const set = (key: string, next: string) => setParams((current) => {
    const all = new URLSearchParams(current);
    if (next) all.set(key, next);
    else all.delete(key);
    if (key !== 'pagina') all.delete('pagina');
    return all;
  }, { replace: true });
  const clear = () => {
    setParams({}, { replace: true });
    setQuery('');
  };
  useEffect(() => { if (words) set('pagina', ''); }, [words]); // eslint-disable-line react-hooks/exhaustive-deps

  const search = new URLSearchParams({ page: String(page), pageSize: String(size) });
  for (const [key, param] of Object.entries(names)) {
    const chosen = filters[key as keyof typeof names];
    if (chosen) search.set(param, chosen);
  }
  if (words) search.set('q', words);

  const query = useQuery({
    queryKey: ['audit', search.toString()],
    queryFn: () => get<{ data: Entry[]; total: number }>(`/audit?${search}`),
    placeholderData: keepPreviousData,
  });
  const options = useQuery({
    queryKey: ['audit', 'options'],
    queryFn: async () => (await get<{ data: { actions: string[]; people: { id: string; name: string }[] } }>('/audit/options')).data,
  });
  const total = query.data?.total;
  useEffect(() => { if (total !== undefined) report(id, total); }, [id, total, report]);
  useEffect(() => () => report(id, null), [id, report]);

  const actions = (options.data?.actions ?? [])
    .map((code) => ({ code, name: ACTIONS[code] ?? EVENTS[code] ?? 'Outra mudança' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const [open, setOpen] = useState<Entry | null>(null);

  return (
    <>
      <div className="filters">
        <PickerField
          label="Tipo" value={filters.tipo} onChange={(next) => set('tipo', next)}
          options={[{ value: '', label: 'Tudo' }, ...SOURCES.map(([value, label]) => ({ value, label }))]}
        />
        <PickerField
          label="O que foi feito" value={filters.acao} onChange={(next) => set('acao', next)}
          options={[{ value: '', label: 'Tudo' }, ...actions.map((item) => ({ value: item.code, label: item.name }))]}
        />
        <PickerField
          label="De onde" value={filters.origem} onChange={(next) => set('origem', next)}
          options={[{ value: '', label: 'Site e aplicativo' }, { value: 'site', label: 'Site' }, { value: 'app', label: 'Aplicativo' }]}
        />
        <PickerField
          label="Quem" value={filters.pessoa} onChange={(next) => set('pessoa', next)}
          options={[{ value: '', label: 'Todos' }, ...(options.data?.people ?? []).map((person) => ({ value: person.id, label: person.name }))]}
        />
        <Field label="Desde">
          <input type="date" value={filters.de} onChange={(event) => set('de', event.target.value)} />
        </Field>
        <Field label="Até">
          <input type="date" value={filters.ate} onChange={(event) => set('ate', event.target.value)} />
        </Field>
        <label className="check">
          <input type="checkbox" checked={!!filters.suporte} onChange={(event) => set('suporte', event.target.checked ? '1' : '')} />
          Só o que o suporte fez
        </label>
        {filters.aparelho && <Button onClick={() => set('aparelho', '')}>Ver todos os aparelhos</Button>}
        {filtered && <Button onClick={clear}>Limpar filtros</Button>}
      </div>
      <Loaded query={query}>{(found) => {
        if (found.total === 0) {
          return filtered || words
            ? <Empty title="Nada com esses filtros" action={<Button onClick={clear}>Limpar filtros</Button>} />
            : <Empty title="Nenhuma mudança registrada">Cadastros, registros do campo e bloqueios aparecem aqui.</Empty>;
        }
        const pages = Math.max(1, Math.ceil(found.total / size));
        return (
          <>
            <div className="table-wrap log audit">
              <table>
                <thead><tr><th>Quando</th><th>O que aconteceu</th><th>De onde</th></tr></thead>
                <tbody>
                  {found.data.map((entry) => (
                    <tr key={`${entry.source}-${entry.id}`} className="link" onClick={() => setOpen(entry)}>
                      <td><div style={{ whiteSpace: 'nowrap' }}>{dateTime(entry.at)}</div></td>
                      <td className="log-what">
                        <div>
                          <button type="button" className="audit-open">{headline(entry)}</button>
                          {entry.bySupport && <> <Badge tone="tag">Suporte</Badge></>}
                          
                        </div>
                      </td>
                      <td><div className="soft">{where(entry)}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pager">
              <span>{number(found.total)} {found.total === 1 ? 'linha' : 'linhas'}</span>
              <PageSizeSelect />
              {pages > 1 && (
                <div className="row">
                  <Button small disabled={page <= 1} onClick={() => set('pagina', String(page - 1))}>Anterior</Button>
                  <span>{page} de {number(pages)}</span>
                  <Button small disabled={page >= pages} onClick={() => set('pagina', String(page + 1))}>Próxima</Button>
                </div>
              )}
            </div>
          </>
        );
      }}</Loaded>
      {open && <EntryDialog entry={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function EntryDialog({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const paddocks = usePaddocks().data;
  const products = useProducts(true).data;
  const lines = facts(entry, {
    paddock: (id) => paddocks?.find((item) => item.id === id)?.name,
    product: (code) => products?.find((item) => item.code === code)?.name,
  });
  const { rows, hidden } = changesOf(entry);
  const changed = entry.source === 'admin' && [entry.detail?.changed, entry.detail?.fields].some(Array.isArray);
  const link = linkOf(entry);

  return (
    <Dialog
      title={headline(entry)}
      onClose={onClose}
      footer={(
        <>
          {link && <Link className="btn" to={link.to} onClick={onClose}>{link.text}</Link>}
          <Button variant="primary" onClick={onClose}>Fechar</Button>
        </>
      )}
    >
      <div className="stack">
        <dl className="audit-facts">
          <div><dt>Quem</dt><dd>{entry.actorName ?? 'Não foi guardado'}{entry.bySupport && ' (suporte da plataforma)'}</dd></div>
          <div><dt>Quando</dt><dd>{dateTime(entry.at)}</dd></div>
          {entry.receivedAt && Math.abs(Date.parse(entry.receivedAt) - Date.parse(entry.at)) > 60_000 && (
            <div><dt>Chegou ao sistema</dt><dd>{dateTime(entry.receivedAt)}</dd></div>
          )}
          <div><dt>De onde</dt><dd>{where(entry)}</dd></div>
        </dl>
        {lines.length > 0 && (
          <section>
            <h3>{entry.source === 'field' ? 'O que foi registrado' : entry.source === 'refused' ? 'O que foi recusado' : 'Detalhes'}</h3>
            {lines.map((line) => <p key={line} className="break">{line}</p>)}
          </section>
        )}
        {rows.length > 0 && (
          <section>
            <h3>Antes e depois</h3>
            {rows.map((row) => (
              <div key={row.field} className="audit-change">
                <strong>{row.field}</strong>
                <span><small>Antes</small>{row.before}</span>
                <span><small>Depois</small>{row.after}</span>
              </div>
            ))}
          </section>
        )}
        {hidden.length > 0 && (
          <p className="soft small">
            Também mudou: {hidden.join(', ')}. {Object.keys((entry.detail?.after ?? {}) as object).length || entry.detail?.before
              ? 'Este dado não fica guardado aqui.' : 'O valor anterior não foi guardado.'}
          </p>
        )}
        {changed && rows.length === 0 && hidden.length === 0 && <p className="soft small">O valor anterior não foi guardado.</p>}
      </div>
    </Dialog>
  );
}
