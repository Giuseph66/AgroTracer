/**
 * Plano do cliente (Doc 26): o que ele pode usar, por cima dos papéis. Fica
 * fora deles de propósito: `grants`, `areas` e `permissions` seguem só do
 * papel, e este é o único lugar que decide pelo plano.
 */
import { Pool, PoolClient } from 'pg';

import { Area, EVENT_AREA, hiddenEvents, Grant, isFullAdmin } from '../auth/access';
import { EventType } from '../events/event.dto';

export const STATES = ['USE', 'VIEW', 'HIDE'] as const;
/** Usa · só consulta · não aparece. */
export type State = (typeof STATES)[number];

type Definition = { label: string; hint: string; needs?: string };

/** O que se vende. O básico do rebanho não está aqui: nunca se desliga. */
export const RESOURCES = {
  HEALTH: { label: 'Sanidade', hint: 'Vacinas, remédios, exames, quarentena e calendário' },
  REPRODUCTION: { label: 'Reprodução', hint: 'Cobertura, inseminação, toque e cria' },
  PADDOCKS: { label: 'Pastos', hint: 'Mapa dos pastos e mudança de pasto' },
  LOTS: { label: 'Lotes', hint: 'Separar os animais em lotes' },
  TROUGH: { label: 'Leitura de cocho', hint: 'Nota do cocho e trato', needs: 'PADDOCKS' },
  CHIP: { label: 'Brinco eletrônico (chip)', hint: 'Ligar o chip do brinco ao animal' },
  SHIPMENTS: { label: 'Embarques e viagens', hint: 'Embarque, saída, chegada e viagem' },
  FLEET: { label: 'Frota e GTA', hint: 'Caminhões, motoristas e guia de trânsito', needs: 'SHIPMENTS' },
  TRACKING: { label: 'Rastreio do caminhão (GPS)', hint: 'Posição do caminhão no mapa, pelo celular do motorista', needs: 'SHIPMENTS' },
  SLAUGHTER: { label: 'Abate', hint: 'Abate, carcaça e cortes' },
  DOCUMENTS: { label: 'Documentos', hint: 'Guardar arquivos, notas e laudos' },
  REPORTS: { label: 'Relatórios e indicadores', hint: 'Relatórios, planilhas e gráficos' },
  API: { label: 'Integração com outro sistema', hint: 'Outro programa lê os dados por chave' },
} satisfies Record<string, Definition>;

export type Resource = keyof typeof RESOURCES;
export const RESOURCE_KEYS = Object.keys(RESOURCES) as Resource[];

export const LIMIT_KEYS = ['people', 'phones', 'farms', 'heads'] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export type PlanLimits = Record<LimitKey, number | null>;
export type Features = Partial<Record<Resource, State>>;
export type Overrides = { features?: Features; limits?: Partial<PlanLimits> };

/** Como vai na sessão. `states` só traz o que não é "usa". */
export type PlanView = {
  name: string | null;
  expiresOn: string | null;
  expired: boolean;
  states: Partial<Record<Resource, 'VIEW' | 'HIDE'>>;
  /** Desligado que ainda tem coisa aberta: fica consultável até fechar. */
  open: Resource[];
  limits: PlanLimits;
};

export const NO_PLAN: PlanView = {
  name: null, expiresOn: null, expired: false, states: {}, open: [],
  limits: { people: null, phones: null, farms: null, heads: null },
};

export const stateOf = (plan: PlanView | undefined, resource: Resource): State => plan?.states[resource] ?? 'USE';

const rank = (state: State) => STATES.indexOf(state);
const worst = (a: State, b: State): State => (rank(a) >= rank(b) ? a : b);

/** Junta plano, exceções, validade e dependências. */
export function resolveStates(
  features: Features, overrides: Overrides, expired: boolean,
): Partial<Record<Resource, 'VIEW' | 'HIDE'>> {
  const chosen = (key: Resource): State => {
    const state = overrides.features?.[key] ?? features[key] ?? 'USE';
    return expired ? worst(state, 'VIEW') : state;
  };
  return Object.fromEntries(RESOURCE_KEYS.flatMap((key) => {
    const { needs } = RESOURCES[key] as Definition;
    const state = needs ? worst(chosen(key), chosen(needs as Resource)) : chosen(key);
    return state === 'USE' ? [] : [[key, state]];
  }));
}

export function resolveLimits(base: PlanLimits, overrides: Overrides): PlanLimits {
  return Object.fromEntries(LIMIT_KEYS.map((key) => {
    const own = overrides.limits?.[key];
    return [key, own === undefined ? base[key] : own];
  })) as PlanLimits;
}

// ------------------------------------------------------------------ rotas

/** SEE: recusada quando "não aparece". USE: recusada se não for "usa". */
type Need = 'SEE' | 'USE';

/**
 * Método e modelo exatos, nunca prefixo: revogar chave, ver prova ou baixar a
 * cópia não podem cair junto. O que não está aqui está em `BASE_ROUTES`;
 * `test/plans.test.js` cobra que toda rota com sessão esteja num dos dois.
 */
export const ROUTE_RESOURCE: Record<string, [Resource, Need]> = {
  'GET health/exams': ['HEALTH', 'SEE'],
  'GET health/records': ['HEALTH', 'SEE'],
  'GET health/protocols': ['HEALTH', 'SEE'],
  'GET health/calendar': ['HEALTH', 'SEE'],
  'POST health/protocols': ['HEALTH', 'USE'],
  'PATCH health/protocols/:id': ['HEALTH', 'USE'],
  'GET catalog/vet-products': ['HEALTH', 'SEE'],
  'POST catalog/vet-products': ['HEALTH', 'USE'],
  'PATCH catalog/vet-products/:code': ['HEALTH', 'USE'],
  'GET reproduction': ['REPRODUCTION', 'SEE'],
  'GET trough/readings': ['TROUGH', 'SEE'],
  'GET trough/today': ['TROUGH', 'SEE'],
  'GET properties/:propertyId/paddocks/:paddockId/animals': ['PADDOCKS', 'SEE'],
  'GET properties/:propertyId/paddocks/:paddockId/history': ['PADDOCKS', 'SEE'],
  'GET properties/:propertyId/paddocks/rotation': ['PADDOCKS', 'SEE'],
  'POST properties/:propertyId/paddocks': ['PADDOCKS', 'USE'],
  'PUT properties/:propertyId/paddocks/:paddockId/boundary': ['PADDOCKS', 'USE'],
  'GET shipments': ['SHIPMENTS', 'SEE'],
  'GET shipments/stats': ['SHIPMENTS', 'SEE'],
  'GET shipments/:shipmentId': ['SHIPMENTS', 'SEE'],
  'GET shipments/:shipmentId/folder': ['SHIPMENTS', 'SEE'],
  'GET shipments/:shipmentId/folder.pdf': ['SHIPMENTS', 'SEE'],
  'POST shipments/drafts': ['SHIPMENTS', 'USE'],
  'PATCH shipments/drafts/:shipmentId': ['SHIPMENTS', 'USE'],
  'GET tracking/live': ['SHIPMENTS', 'SEE'],
  'GET tracking/trips': ['SHIPMENTS', 'SEE'],
  'GET tracking/trips/:shipmentId': ['SHIPMENTS', 'SEE'],
  'GET shipments/:shipmentId/track': ['TRACKING', 'SEE'],
  'GET gta': ['FLEET', 'SEE'],
  'GET registry/vehicles': ['FLEET', 'SEE'],
  'GET registry/drivers': ['FLEET', 'SEE'],
  'POST registry/vehicles': ['FLEET', 'USE'],
  'PATCH registry/vehicles/:id': ['FLEET', 'USE'],
  'POST registry/drivers': ['FLEET', 'USE'],
  'PATCH registry/drivers/:id': ['FLEET', 'USE'],
  'POST registry/drivers/:id/merge': ['FLEET', 'USE'],
  'GET slaughter': ['SLAUGHTER', 'SEE'],
  'POST admin/users/:userId/driver': ['FLEET', 'USE'],
  'GET documents': ['DOCUMENTS', 'SEE'],
  'GET invoices': ['DOCUMENTS', 'SEE'],
  'GET invoices/prefill': ['SHIPMENTS', 'SEE'],
  'GET invoices/drafts': ['SHIPMENTS', 'SEE'],
  'GET invoices/drafts/:id': ['SHIPMENTS', 'SEE'],
  'POST invoices/drafts': ['SHIPMENTS', 'USE'],
  'PATCH invoices/drafts/:id': ['SHIPMENTS', 'USE'],
  'GET reports/tables/:report': ['REPORTS', 'SEE'],
  'GET reports/sheets/:report': ['REPORTS', 'USE'],
  'POST organization/api-keys': ['API', 'USE'],
};

/** Sempre passam. Fechar o que está aberto e levar os próprios dados moram aqui. */
export const BASE_ROUTES = [
  'GET auth/password', 'POST auth/password', 'POST auth/refresh', 'PATCH auth/me', 'GET auth/me',
  'POST auth/sessions/end', 'POST auth/two-step/start', 'POST auth/two-step/confirm',
  'POST auth/two-step/disable',
  'GET me/preferences', 'PATCH me/preferences', 'GET me/summary',
  'GET platform/clients', 'GET platform/clients/:id', 'POST platform/clients', 'PATCH platform/clients/:id',
  'POST platform/clients/:id/admins/:userId/reset-password', 'POST platform/clients/:id/support',
  'POST platform/support/:id/end', 'GET platform/support',
  'GET platform/plans', 'POST platform/plans', 'PATCH platform/plans/:planId',
  'POST platform/plans/:planId/archive', 'PUT platform/clients/:id/plan',
  'GET platform/property-requests', 'POST platform/property-requests/:requestId/decide',
  'GET platform/release', 'PUT platform/release',
  'GET organization/logo', 'POST organization/logo', 'DELETE organization/logo',
  'GET platform/announcements', 'POST platform/announcements', 'POST platform/announcements/:id/withdraw',
  'GET announcements', 'POST announcements/:id/dismiss',
  'GET help-requests', 'GET help-requests/:id', 'POST help-requests', 'POST help-requests/:id/messages',
  'POST help-requests/:id/close', 'GET platform/help-requests', 'GET platform/help-requests/count',
  'GET platform/help-requests/:id',
  'POST platform/help-requests/:id/messages', 'POST platform/help-requests/:id/close',
  'GET platform/clients/:id/billing', 'PUT platform/clients/:id/billing', 'GET billing/notice',
  // Conferem cada registro pelo tipo.
  'GET events/web/types', 'POST events/web', 'POST events', 'POST sync/batches', 'GET devices/:id/sync-state',
  'GET events', 'GET alerts', 'GET alerts/kinds', 'GET alerts/inbox', 'POST alerts/inbox', 'GET live', 'GET dashboard', 'GET audit', 'GET audit/options', 'GET onboarding',
  // Confere o bloco pedido.
  'GET insights', 'GET insights/agenda',
  'GET animals', 'GET animals/:id/timeline', 'GET animals/:id/identifiers', 'GET animals/:id/relations',
  'GET animals/:id/weights', 'GET properties/:propertyId/paddocks',
  'GET properties', 'GET properties/search', 'POST properties', 'PATCH properties/:id',
  'GET properties/requests', 'POST properties/requests',
  'GET settings', 'PATCH settings', 'GET organization', 'PATCH organization', 'GET organization/backup',
  'GET organization/support', 'PATCH organization/support', 'GET organization/api-keys',
  'POST organization/api-keys/:id/revoke', 'GET organization/plan',
  'GET registry/partners', 'POST registry/partners', 'PATCH registry/partners/:id',
  'GET registry/partners/:partnerId/history', 'POST registry/partners/:partnerId/notes',
  'POST registry/partners/:partnerId/notes/:noteId/close',
  // Acesso de quem dirige: celular perdido no meio da viagem se troca sempre.
  'POST registry/drivers/:id/access',
  // Fecham o que já está aberto.
  'DELETE shipments/drafts/:shipmentId', 'DELETE invoices/drafts/:id', 'POST shipments/:shipmentId/positions', 'GET driver/me',
  'GET documents/:id/content',
  // Confere na rota: guardar arquivo de viagem na estrada sempre pode.
  'POST documents',
  'GET reports/animals.csv', 'GET reports/animals/:animalId.json', 'GET reports/animals/:animalId.pdf',
  'GET anchors', 'GET anchors/recent', 'GET anchors/animals', 'GET anchors/:subjectId/proof',
  'GET anchors/subjects/shipments/:id', 'GET anchors/subjects/lots/:lot', 'GET anchors/subjects/animals/:id',
  'GET anchors/subjects/shipments/:id/events/:eventId', 'GET anchors/subjects/lots/:lot/events/:eventId',
  'GET anchors/subjects/animals/:id/events/:eventId',
  'GET admin/roles', 'POST admin/roles', 'PATCH admin/roles/:roleId', 'POST admin/roles/:roleId/archive',
  'GET admin/users', 'POST admin/users', 'PATCH admin/users/:userId', 'POST admin/users/:userId/pairing-code',
  'GET admin/drivers', 'GET devices', 'GET devices/:id', 'PATCH devices/:id', 'POST devices/status', 'POST devices/:id/release',
  'POST admin/users/:userId/release-phone', 'GET me/terms', 'POST me/terms', 'GET notices', 'GET notices/mine', 'GET notices/people',
  'GET notices/:id', 'POST notices/:id/replies', 'POST notices/:id/resolve',
  'GET tasks', 'GET tasks/mine', 'GET tasks/people', 'POST tasks', 'PATCH tasks/:id',
  'POST tasks/:id/cancel', 'POST tasks/:id/done',
  'POST notices/:id/place', 'POST notices/:id/photo', 'GET notices/:id/photo', 'GET field/rounds', 'GET field/contacts',
  'GET sync/conflicts', 'GET sync/conflicts/:id', 'POST sync/conflicts/:id/resolve',
  'POST sync/conflicts/resolve-many',
];

/** O plano deixa passar nesta rota? Devolve o recurso que barrou. */
export function routeBlocked(plan: PlanView, method: string, path: string): Resource | null {
  const rule = ROUTE_RESOURCE[`${method === 'HEAD' ? 'GET' : method} ${path.split('/').filter(Boolean).join('/')}`];
  if (!rule) return null;
  const [resource, need] = rule;
  const state = stateOf(plan, resource);
  return state === 'USE' || (need === 'SEE' && state === 'VIEW') ? null : resource;
}

// --------------------------------------------------------------- registros

/** Áreas que um recurso cobre inteiras. */
export const AREA_RESOURCE: Partial<Record<Area, Resource>> = {
  HEALTH: 'HEALTH', REPRODUCTION: 'REPRODUCTION', TROUGH: 'TROUGH',
  SHIPMENTS: 'SHIPMENTS', SLAUGHTER: 'SLAUGHTER', DOCUMENTS: 'DOCUMENTS',
};

const EXTRA: Partial<Record<EventType, Resource>> = {
  PADDOCK_CHANGE: 'PADDOCKS', PADDOCK_COUNT: 'PADDOCKS', PADDOCK_ROUND: 'PADDOCKS', SUPPLY_PLACED: 'PADDOCKS', LOT_CHANGE: 'LOTS', GTA_REGISTERED: 'FLEET',
};

const record = (value: unknown) => (value && typeof value === 'object' ? value as Record<string, unknown> : {});

/** O registro liga um chip novo? */
function linksChip(type: EventType, payload: Record<string, unknown>): boolean {
  if (type === 'LINK_IDENTIFIER') return !!payload.rfidCode;
  if (type === 'REIDENTIFICATION') return !!record(payload.newIdentifier ?? payload).rfidCode;
  return type === 'REGISTER_ANIMAL' && Array.isArray(payload.initialIdentifiers) &&
    payload.initialIdentifiers.some((item) => !!record(item).rfidCode);
}

/** Recursos que o registro usa. */
export function eventResources(type: EventType, payload: Record<string, unknown>): Resource[] {
  return [AREA_RESOURCE[EVENT_AREA[type]], EXTRA[type], linksChip(type, payload) ? 'CHIP' as const : undefined]
    .filter((item): item is Resource => !!item);
}

/** Tipos que sempre fecham algo que já está aberto. */
const CLOSING: EventType[] = [
  EventType.SHIPMENT_RECEIVED, EventType.SHIPMENT_CANCELLED, EventType.RELEASE, EventType.CALVING,
  EventType.OFFSPRING_LINK, EventType.CORRECTED,
  // As regras do tipo já exigem o abate antes.
  EventType.CARCASS_CREATED, EventType.CUT_LOT_CREATED,
];
/** Tipos que fecham conforme o conteúdo. */
export const SOMETIMES_CLOSING: EventType[] = [
  EventType.EXAM, EventType.GTA_REGISTERED, EventType.SHIPMENT_CHECKPOINT, EventType.DOCUMENT_ATTACHED,
];
export const alwaysCloses = (type: EventType) => CLOSING.includes(type);

/** É o fim de algo que já estava em andamento? */
export async function closes(
  db: Pool | PoolClient, organizationId: string,
  type: EventType, payload: Record<string, unknown>, subjectId?: string,
): Promise<boolean> {
  if (alwaysCloses(type)) return true;
  if (type === EventType.EXAM) return !!payload.resultOf;
  // Encosto para carregar é preparo, não fim de viagem.
  if (type === EventType.SHIPMENT_CHECKPOINT) return payload.kind !== 'LOADED';
  if (type !== EventType.GTA_REGISTERED && type !== EventType.DOCUMENT_ATTACHED) return false;
  const shipment = String(payload.shipmentId ?? subjectId ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(shipment)) return false;
  // Quem recebe também junta papel; a guia segue sendo só de quem enviou (regra do tipo).
  const { rowCount } = await db.query(
    `SELECT 1 FROM core.shipment s JOIN core.property p
         ON p.id IN (s.origin_property_id, s.destination_property_id)
      WHERE s.id = $1 AND p.organization_id = $2 AND s.status = 'DISPATCHED'`, [shipment, organizationId]);
  return !!rowCount;
}

async function hasChip(db: Pool | PoolClient, animalId: string | undefined, payload: Record<string, unknown>) {
  if (!animalId || !/^[0-9a-f-]{36}$/i.test(animalId)) return false;
  const { rowCount } = await db.query(
    'SELECT 1 FROM core.animal_identifier WHERE animal_id = $1 AND rfid_code = $2 AND active',
    [animalId, String(record(payload.newIdentifier ?? payload).rfidCode)]);
  return !!rowCount;
}

/** Primeiro recurso que o plano não deixa usar neste registro; fechar nunca é barrado. */
export async function eventBlocked(
  db: Pool | PoolClient, plan: PlanView, organizationId: string,
  type: EventType, payload: Record<string, unknown>, subjectId?: string,
): Promise<Resource | null> {
  let off = eventResources(type, payload).find((resource) => stateOf(plan, resource) !== 'USE');
  // Trocar só o número do brinco repete o chip que o animal já tem: não é chip novo.
  if (off === 'CHIP' && type === EventType.REIDENTIFICATION && await hasChip(db, subjectId, payload)) {
    off = undefined;
  }
  return off && !(await closes(db, organizationId, type, payload, subjectId)) ? off : null;
}

// -------------------------------------------------------- leituras compostas

type Viewer = { grants: Grant[]; plan: PlanView };

/** A parte some das leituras desta pessoa? */
export const planHides = (plan: PlanView | undefined, resource: Resource | undefined) =>
  !!resource && stateOf(plan, resource) === 'HIDE';

export const areaHidden = (plan: PlanView | undefined, area: Area) => planHides(plan, AREA_RESOURCE[area]);

/** Tipos de registro que não se mostram: pelo papel ou pelo plano. */
export const hiddenFor = ({ grants, plan }: Viewer): string[] => [...new Set([
  ...hiddenEvents(grants),
  ...Object.values(EventType).filter((type) =>
    planHides(plan, AREA_RESOURCE[EVENT_AREA[type]]) || planHides(plan, EXTRA[type])),
])];

/**
 * Tipos que somem das pendências e da contagem delas. A administração sem corte
 * não perde nenhum: registro recusado não some sem ninguém ver.
 */
export const conflictsHidden = (viewer: Viewer): string[] => (isFullAdmin(viewer.grants) ? [] : hiddenFor(viewer));

// ------------------------------------------------------------------ leitura

export const PLAN_ZONE = 'America/Sao_Paulo';

/** O que ainda está aberto, para o "não aparece" não trancar ninguém no meio. */
const OPEN: Partial<Record<Resource, string>> = {
  // Rascunho é só de quem montou; viagem na estrada é dos dois lados.
  SHIPMENTS: `SELECT 1 FROM core.shipment s JOIN core.property p
                  ON p.id IN (s.origin_property_id, s.destination_property_id)
                WHERE p.organization_id = $1
                  AND (s.status = 'DISPATCHED' OR (s.status = 'DRAFT' AND p.id = s.origin_property_id))
              UNION ALL
              -- quem faltou na chegada ainda está sendo procurado
              SELECT 1 FROM core.shipment s
                JOIN core.shipment_animal sa ON sa.shipment_id = s.id AND sa.discrepancy = 'MISSING'
                JOIN read_model.animal_state st
                  ON st.animal_id = sa.animal_id AND st.lifecycle_status = 'IN_TRANSIT'
                JOIN core.property p ON p.id IN (s.origin_property_id, s.destination_property_id)
               WHERE p.organization_id = $1 AND s.status = 'RECEIVED_WITH_DISCREPANCY'
                 AND st.current_property_id = s.origin_property_id`,
  FLEET: `SELECT 1 FROM core.shipment s JOIN core.property p ON p.id = s.origin_property_id
           WHERE p.organization_id = $1 AND s.status = 'DISPATCHED' AND s.gta_number IS NULL`,
  TRACKING: `SELECT 1 FROM core.shipment s JOIN core.property p ON p.id = s.origin_property_id
              WHERE p.organization_id = $1 AND s.status = 'DISPATCHED'`,
  HEALTH: `SELECT 1 FROM read_model.animal_state s JOIN core.property p ON p.id = s.current_property_id
            WHERE p.organization_id = $1 AND s.quarantined AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
           UNION ALL
           SELECT 1 FROM read_model.health_record h
             JOIN core.event e ON e.id = h.event_id
            WHERE e.organization_id = $1 AND h.exam_result = 'PENDING'
              AND NOT EXISTS (SELECT 1 FROM read_model.health_record r WHERE r.result_of = h.event_id)`,
  SLAUGHTER: `SELECT 1 FROM core.event e
               WHERE e.organization_id = $1 AND e.event_type = 'SLAUGHTER'
                 AND e.occurred_at > now() - interval '90 days'
                 AND NOT EXISTS (SELECT 1 FROM core.event c
                                  WHERE c.animal_id = e.animal_id AND c.event_type = 'CARCASS_CREATED')
              UNION ALL
              -- carcaça sem corte; o mesmo prazo, para quem não registra corte não ficar aberto para sempre
              SELECT 1 FROM read_model.carcass k JOIN core.event e ON e.id = k.event_id
               WHERE k.organization_id = $1 AND e.occurred_at > now() - interval '90 days'
                 AND NOT EXISTS (SELECT 1 FROM read_model.cut_lot_carcass l WHERE l.carcass_id = k.id)`,
};

/** Plano em vigor (ou o de um instante: o rastreio vale o da saída). */
export async function loadPlan(
  db: Pool | PoolClient, organizationId: string, at: Date | null = null,
): Promise<PlanView> {
  const vigent = (alias: string) => at
    ? `${alias}.valid_from <= $2 AND (${alias}.valid_to IS NULL OR ${alias}.valid_to > $2)`
    : `${alias}.valid_to IS NULL AND $2::timestamptz IS NULL`;
  const { rows } = await db.query(
    `SELECT p.name, v.features, v.max_people AS people, v.max_phones AS phones,
            v.max_farms AS farms, v.max_heads AS heads, o.overrides,
            to_char(o.expires_on, 'YYYY-MM-DD') AS "expiresOn",
            o.expires_on < (COALESCE($2, now()) AT TIME ZONE '${PLAN_ZONE}')::date AS expired
       FROM core.organization_plan o
       JOIN core.plan p ON p.id = o.plan_id
       JOIN core.plan_version v ON v.plan_id = o.plan_id AND ${vigent('v')}
      WHERE o.organization_id = $1 AND ${vigent('o')}
      ORDER BY o.valid_from DESC LIMIT 1`, [organizationId, at]);
  const row = rows[0];
  if (!row) return NO_PLAN;
  const expired = row.expired === true;
  return {
    name: row.name,
    expiresOn: row.expiresOn,
    expired,
    states: resolveStates(row.features, row.overrides, expired),
    open: [],
    limits: resolveLimits(row, row.overrides),
  };
}

/** Plano da sessão: "não aparece" com coisa aberta vira "só consulta" até fechar. */
export async function sessionPlan(db: Pool | PoolClient, organizationId: string): Promise<PlanView> {
  const plan = await loadPlan(db, organizationId);
  const open: Resource[] = [];
  const states = { ...plan.states };
  for (const [resource, state] of Object.entries(plan.states) as [Resource, State][]) {
    const sql = OPEN[resource];
    if (!sql || !(await db.query(`SELECT EXISTS (${sql}) AS yes`, [organizationId])).rows[0].yes) continue;
    open.push(resource);
    if (state === 'HIDE') states[resource] = 'VIEW';
  }
  return { ...plan, states, open };
}

/**
 * A viagem que saiu com rastreio no plano segue rastreada até o fim. Vale a
 * hora em que o servidor recebeu a saída, não o relógio do celular.
 */
export async function tripTracked(
  db: Pool | PoolClient, organizationId: string, shipmentId: string,
): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT e.received_at AS at FROM core.event e
       LEFT JOIN core.event_payload p ON p.event_id = e.id
      WHERE e.organization_id = $1 AND e.event_type = 'SHIPMENT_DISPATCHED'
        AND COALESCE(p.canonical_json->>'shipmentId', e.subject_id::text) = $2
      ORDER BY e.received_at LIMIT 1`, [organizationId, shipmentId]);
  return stateOf(await loadPlan(db, organizationId, rows[0]?.at ?? null), 'TRACKING') === 'USE';
}

// ----------------------------------------------------------------- recusas

export const planRefusal = (resource: Resource, plan: PlanView) => ({
  code: 'ERR-PLAN-OFF',
  message: stateOf(plan, resource) === 'VIEW'
    ? `seu plano deixa só consultar: ${RESOURCES[resource].label.toLowerCase()}`
    : `seu plano não inclui: ${RESOURCES[resource].label.toLowerCase()}`,
});
