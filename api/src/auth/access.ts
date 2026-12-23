import type { EventType } from '../events/event.dto';

/** Partes do sistema que um papel próprio limita (Doc 7 §7). */
export const AREAS = [
  'HERD', 'HEALTH', 'REPRODUCTION', 'TROUGH', 'SHIPMENTS', 'SLAUGHTER',
  'NOTICES', 'DOCUMENTS', 'REGISTRY', 'REPORTS', 'PEOPLE', 'ORGANIZATION',
] as const;
export type Area = (typeof AREAS)[number];

export const LEVELS = ['NONE', 'READ', 'WRITE'] as const;
export type Level = (typeof LEVELS)[number];
/** Só o que foi reduzido; área ausente vale o papel de partida inteiro. */
export type Limits = Partial<Record<Area, Level>>;

/** Um papel pronto que a pessoa tem, direto ou por um papel próprio. */
export type Grant = { role: string; limits: Limits };

type Rule = Area | 'FREE' | { any: readonly Area[] } | { all: readonly Area[] };

const rank = (level: Level) => LEVELS.indexOf(level);
const levelOf = (limits: Limits, area: Area): Level => limits[area] ?? 'WRITE';

const row = (
  HERD: Level, HEALTH: Level, REPRODUCTION: Level, TROUGH: Level, SHIPMENTS: Level, SLAUGHTER: Level,
  NOTICES: Level, DOCUMENTS: Level, REGISTRY: Level, REPORTS: Level, PEOPLE: Level, ORGANIZATION: Level,
): Record<Area, Level> => ({
  HERD, HEALTH, REPRODUCTION, TROUGH, SHIPMENTS, SLAUGHTER,
  NOTICES, DOCUMENTS, REGISTRY, REPORTS, PEOPLE, ORGANIZATION,
});
const [W, R, N] = ['WRITE', 'READ', 'NONE'] as const;

/**
 * Até onde cada papel pronto vai, para a tela explicar e travar a linha. Quem
 * barra é a regra de cada rota e de cada registro; isto aqui só descreve.
 */
export const REACH: Record<string, Record<Area, Level>> = {
  //        gado san rep cocho emb abate aviso doc cad rel pes org
  OPER: row(W,   W,  W,  W,    W,  N,    W,    W,  R,  R,  N,  N),
  PROD: row(W,   W,  W,  W,    W,  W,    W,    W,  W,  R,  R,  W),
  TECN: row(W,   W,  W,  W,    W,  R,    W,    W,  W,  R,  R,  N),
  VETE: row(W,   W,  W,  W,    R,  R,    W,    W,  R,  R,  N,  N),
  CERT: row(R,   R,  R,  R,    R,  R,    R,    R,  R,  R,  N,  N),
  TRAN: row(N,   N,  N,  N,    W,  N,    N,    R,  N,  N,  N,  N),
  FRIG: row(R,   N,  N,  N,    W,  W,    R,    W,  R,  R,  N,  N),
  AUDI: row(R,   R,  R,  R,    R,  R,    R,    R,  R,  R,  R,  R),
  ADMO: row(R,   W,  R,  R,    W,  R,    W,    W,  W,  R,  W,  W),
  ADMP: row(R,   R,  R,  R,    R,  R,    R,    R,  R,  R,  W,  W),
};

/** Onde se registra cada fato: vale no site e no lote do aparelho. */
export const EVENT_AREA: Record<EventType, Area> = {
  REGISTER_ANIMAL: 'HERD',
  LINK_IDENTIFIER: 'HERD',
  REIDENTIFICATION: 'HERD',
  CORRECT_REGISTRATION: 'HERD',
  WEIGHING: 'HERD',
  LOT_CHANGE: 'HERD',
  PADDOCK_CHANGE: 'HERD',
  BODY_SCORE: 'HERD',
  PROPERTY_ENTRY: 'HERD',
  PROPERTY_EXIT: 'HERD',
  DEATH: 'HERD',
  // Só pesagem se corrige.
  CORRECTED: 'HERD',
  DIET_CHANGE: 'TROUGH',
  TROUGH_READING: 'TROUGH',
  VACCINATION: 'HEALTH',
  EXAM: 'HEALTH',
  DIAGNOSIS: 'HEALTH',
  TREATMENT: 'HEALTH',
  WITHDRAWAL_PERIOD: 'HEALTH',
  QUARANTINE: 'HEALTH',
  RELEASE: 'HEALTH',
  BREEDING: 'REPRODUCTION',
  INSEMINATION: 'REPRODUCTION',
  PREGNANCY_CHECK: 'REPRODUCTION',
  CALVING: 'REPRODUCTION',
  OFFSPRING_LINK: 'REPRODUCTION',
  SHIPMENT_DISPATCHED: 'SHIPMENTS',
  SHIPMENT_RECEIVED: 'SHIPMENTS',
  SHIPMENT_CANCELLED: 'SHIPMENTS',
  SHIPMENT_CHECKPOINT: 'SHIPMENTS',
  CUSTODY_TRANSFERRED: 'SHIPMENTS',
  GTA_REGISTERED: 'SHIPMENTS',
  SLAUGHTER: 'SLAUGHTER',
  CARCASS_CREATED: 'SLAUGHTER',
  CUT_LOT_CREATED: 'SLAUGHTER',
  DOCUMENT_ATTACHED: 'DOCUMENTS',
  FIELD_NOTICE: 'NOTICES',
  PADDOCK_COUNT: 'HERD',
  PADDOCK_ROUND: 'HERD',
  RAIN_READING: 'HERD',
  HEAT_OBSERVED: 'REPRODUCTION',
  WEANING: 'HERD',
  SUPPLY_PLACED: 'HERD',
};

/** Permissão do catálogo que some quando nenhuma destas áreas é alcançada no nível. */
const PERMISSION_AREAS: Record<string, [Level, readonly Area[]]> = {
  'field.operate': [W, ['HERD', 'REPRODUCTION', 'TROUGH', 'SHIPMENTS']],
  'health.apply': [W, ['HEALTH']],
  'health.private': [W, ['HEALTH']],
  'slaughter.operate': [W, ['SLAUGHTER']],
  'shipment.transport': [W, ['SHIPMENTS']],
  'shipment.receive': [W, ['SHIPMENTS']],
  'reports.export': [R, ['REPORTS']],
  'users.read': [R, ['PEOPLE']],
  'users.manage': [W, ['PEOPLE']],
  'devices.manage': [W, ['PEOPLE']],
  'audit.read': [R, ['ORGANIZATION']],
};

/**
 * Área de cada rota, sem o `/v1`. Vale o prefixo mais comprido; com método na
 * frente, só para ele. Rota sem área derruba `test/areas.test.js`.
 *
 * FREE: a rota não é de uma área só e confere sozinha o que mostra ou grava.
 */
const ROUTES: Record<string, Rule> = {
  'auth': 'FREE',
  'me': 'FREE',
  // Vale para qualquer pessoa da conta, inclusive o motorista.
  'announcements': 'FREE',
  // Aviso de vencimento: a rota só responde a quem manda na conta.
  'billing': 'FREE',
  // Falar com o suporte não depende de área: confere sozinha quem vê o quê.
  'help-requests': 'FREE',
  // É de quem cuida da plataforma, que não tem papel próprio.
  'platform': 'FREE',
  // Cada registro é conferido pelo tipo, na data em que aconteceu.
  'events/web': 'FREE',
  'POST events': 'FREE',
  'sync/batches': 'FREE',
  'devices/:id/sync-state': 'FREE',
  // Mostram só o que a pessoa alcança.
  'GET events': 'FREE',
  'alerts': 'FREE',
  // Canal de "mudou isto": cada mensagem é filtrada por quem escuta.
  'live': 'FREE',
  // Escolher a fazenda em foco: site e aplicativo não abrem sem isto.
  'GET properties': 'FREE',
  // Senão herdaria o FREE da lista de fazendas.
  'GET properties/requests': 'REGISTRY',
  'GET settings': 'FREE',

  'animals': 'HERD',
  'dashboard': 'HERD',
  'properties/:propertyId/paddocks': 'HERD',
  'GET properties/:propertyId/paddocks/rotation': 'HERD',
  'GET properties/:propertyId/paddocks': { any: ['HERD', 'TROUGH'] },
  'health': 'HEALTH',
  'catalog': 'HEALTH',
  'reproduction': 'REPRODUCTION',
  'trough': 'TROUGH',
  'shipments': 'SHIPMENTS',
  // O papel do motorista leva a guia e a nota.
  'shipments/:shipmentId/folder': { all: ['SHIPMENTS', 'DOCUMENTS'] },
  'shipments/:shipmentId/folder.pdf': { all: ['SHIPMENTS', 'DOCUMENTS'] },
  'gta': 'SHIPMENTS',
  // As notas guardadas são documento de embarque; o rascunho é só do embarque.
  'invoices': { all: ['SHIPMENTS', 'DOCUMENTS'] },
  'invoices/drafts': 'SHIPMENTS',
  'invoices/prefill': 'SHIPMENTS',
  'driver': 'SHIPMENTS',
  'tracking': 'SHIPMENTS',
  // Cada bloco confere a sua área; o painel usa um deles sem abrir os indicadores.
  'GET insights': 'FREE',
  'GET onboarding': 'FREE',
  'registry/vehicles': 'SHIPMENTS',
  'registry/drivers': 'SHIPMENTS',
  // Cria a pessoa e o código dela.
  'registry/drivers/:id/access': 'PEOPLE',
  'registry/partners': 'REGISTRY',
  // O embarque escolhe o destino e a transportadora.
  'GET registry/partners': { any: ['REGISTRY', 'SHIPMENTS'] },
  // O histórico e os combinados não herdam a leitura que o embarque tem da lista.
  'registry/partners/:partnerId/history': 'REGISTRY',
  'registry/partners/:partnerId/notes': 'REGISTRY',
  'GET properties/search': { any: ['REGISTRY', 'SHIPMENTS'] },
  'properties': 'REGISTRY',
  'slaughter': 'SLAUGHTER',
  'notices': 'NOTICES',
  'sync/conflicts': 'NOTICES',
  // Pedido de trabalho do dia a dia: segue os avisos do campo.
  'tasks': 'NOTICES',
  // Contagem, ronda e chuva; o telefone de quem responde qualquer um da equipe vê.
  'field': 'HERD',
  'field/contacts': 'FREE',
  'documents': 'DOCUMENTS',
  'reports': 'REPORTS',
  'anchors': 'REPORTS',
  'admin': 'PEOPLE',
  'devices': 'PEOPLE',
  'organization': 'ORGANIZATION',
  // Cabeçalho dos impressos: veterinário, certificadora e motorista também imprimem.
  'GET organization/logo': 'FREE',
  'settings': 'ORGANIZATION',
  'audit': 'ORGANIZATION',
  // Levam ou abrem os dados da conta inteira: só quem alcança tudo.
  'organization/backup': { all: AREAS },
  'POST organization/api-keys': { all: AREAS },
};

/** Área da rota pelo modelo dela (`shipments/:id`), ou nada quando falta no mapa. */
export function routeRule(method: string, path: string): Rule | undefined {
  const parts = path.split('/').filter(Boolean);
  for (let size = parts.length; size > 0; size--) {
    const prefix = parts.slice(0, size).join('/');
    const rule = ROUTES[`${method} ${prefix}`] ?? ROUTES[prefix];
    if (rule) return rule;
  }
  return undefined;
}

function reached(limits: Limits, rule: Rule, level: Level): boolean {
  if (rule === 'FREE') return true;
  const enough = (area: Area) => rank(levelOf(limits, area)) >= rank(level);
  if (typeof rule === 'string') return enough(rule);
  return 'any' in rule ? rule.any.some(enough) : rule.all.every(enough);
}

/** Papéis prontos que continuam valendo na área: quem tem dois fica com a união. */
export function rolesIn(grants: Grant[], rule: Rule, level: Level): string[] {
  return [...new Set(grants.filter((grant) => reached(grant.limits, rule, level)).map((grant) => grant.role))];
}

/** O que a pessoa alcança em cada área, somando os papéis. */
export function areasOf(grants: Grant[]): Record<Area, Level> {
  return Object.fromEntries(AREAS.map((area) => [area, grants.reduce<Level>((best, { role, limits }) => {
    const mine = Math.min(rank(REACH[role]?.[area] ?? N), rank(levelOf(limits, area)));
    return mine > rank(best) ? LEVELS[mine] : best;
  }, N)])) as Record<Area, Level>;
}

/** Tira o que não reduz nada: "só vê" onde a base já só vê. */
export function cleanLimits(baseRoles: string[], limits: Limits): Limits {
  const base = areasOf(baseRoles.map((role) => ({ role, limits: {} })));
  return Object.fromEntries(AREAS
    .filter((area) => limits[area] === N || (limits[area] && rank(limits[area]!) < rank(base[area])))
    .map((area) => [area, limits[area]!]));
}

export function keepsPermission(grants: Grant[], permission: string): boolean {
  const [level, areas] = PERMISSION_AREAS[permission] ?? [];
  return !level || areas!.some((area) => rolesIn(grants, area, level).length > 0);
}

/** Administração sem nenhum corte: só ela mexe em papel e em outro administrador. */
export const isFullAdmin = (grants: Grant[]) => grants.some(({ role, limits }) =>
  (role === 'ADMO' || role === 'ADMP') && Object.keys(limits).length === 0);

/** Tipos de registro de área que a pessoa não vê. */
export const hiddenEvents = (grants: Grant[]): string[] =>
  Object.entries(EVENT_AREA).filter(([, area]) => rolesIn(grants, area, 'READ').length === 0).map(([type]) => type);

/**
 * Papéis da pessoa hoje, em SQL: um `Grant` com o nome do papel próprio por
 * linha de vínculo. Recebe as expressões da pessoa e da organização.
 */
export const grantsSql = (user: string, organization: string) => `
  SELECT b.role_code AS role, b.custom_role_id AS "customRoleId", c.name AS "customName",
         COALESCE(v.limits, '{}'::jsonb) AS limits
    FROM core.user_role_binding b
    LEFT JOIN core.custom_role c ON c.id = b.custom_role_id
    LEFT JOIN core.custom_role_version v ON v.custom_role_id = b.custom_role_id AND v.valid_to IS NULL
   WHERE b.user_id = ${user} AND b.organization_id = ${organization}
     AND b.valid_from <= now() AND (b.valid_to IS NULL OR b.valid_to > now())
     AND (b.custom_role_id IS NULL OR b.role_code = ANY(v.base_roles))`;

/**
 * O vínculo `b` deixa gravar na área em `at`? Vale a versão do papel próprio
 * daquela hora: registro feito sem internet segue a regra do dia (R28).
 */
export const writesAt = (area: string, at: string) => `(b.custom_role_id IS NULL OR EXISTS (
  SELECT 1 FROM core.custom_role_version v
   WHERE v.custom_role_id = b.custom_role_id AND b.role_code = ANY(v.base_roles)
     AND v.valid_from <= ${at} AND (v.valid_to IS NULL OR v.valid_to > ${at})
     AND COALESCE(v.limits->>${area}, 'WRITE') = 'WRITE'))`;
