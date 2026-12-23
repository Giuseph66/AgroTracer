/** Plano do cliente (Doc 26); espelha api/src/plans/plan.ts. A API é quem decide. */
import type { Area } from './areas';

export type State = 'USE' | 'VIEW' | 'HIDE';
export type Resource = 'HEALTH' | 'REPRODUCTION' | 'PADDOCKS' | 'LOTS' | 'TROUGH' | 'CHIP'
  | 'SHIPMENTS' | 'FLEET' | 'TRACKING' | 'SLAUGHTER' | 'DOCUMENTS' | 'REPORTS' | 'API';
export type LimitKey = 'people' | 'phones' | 'farms' | 'heads';
export type Limits = Record<LimitKey, number | null>;
export type PlanView = {
  name: string | null;
  expiresOn: string | null;
  expired: boolean;
  states: Partial<Record<Resource, 'VIEW' | 'HIDE'>>;
  open: Resource[];
  limits: Limits;
};

export const STATE_LABEL: Record<State, string> = { USE: 'Usa', VIEW: 'Só consulta', HIDE: 'Não aparece' };
export const LIMITS: { key: LimitKey; label: string; hint: string }[] = [
  { key: 'people', label: 'Pessoas', hint: 'Quem tem acesso ativo' },
  { key: 'phones', label: 'Pessoas com celular', hint: 'Cada pessoa conta uma vez, mesmo se trocar de aparelho' },
  { key: 'farms', label: 'Fazendas', hint: 'Fazendas em uso' },
  { key: 'heads', label: 'Animais', hint: 'Só avisa quando passa, nunca barra' },
];

export const stateOf = (plan: PlanView | undefined, resource: Resource | undefined): State =>
  (resource && plan?.states[resource]) || 'USE';

/** Páginas que somem quando a parte delas "não aparece". */
const PAGE_RESOURCE: Record<string, Resource> = {
  '/pastos': 'PADDOCKS', '/lotes': 'LOTS', '/cocho': 'TROUGH', '/reproducao': 'REPRODUCTION',
  '/sanidade': 'HEALTH', '/calendario': 'HEALTH', '/exames': 'HEALTH',
  '/embarques': 'SHIPMENTS', '/viagens': 'SHIPMENTS', '/gta': 'FLEET', '/frota': 'FLEET',
  '/abate': 'SLAUGHTER', '/documentos': 'DOCUMENTS', '/nota-fiscal': 'DOCUMENTS', '/relatorios': 'REPORTS', '/indicadores': 'REPORTS',
};

export const pageResource = (path: string) => PAGE_RESOURCE[path];

/** Áreas do papel que um recurso cobre inteiras. */
export const AREA_RESOURCE: Partial<Record<Area, Resource>> = {
  HEALTH: 'HEALTH', REPRODUCTION: 'REPRODUCTION', TROUGH: 'TROUGH',
  SHIPMENTS: 'SHIPMENTS', SLAUGHTER: 'SLAUGHTER', DOCUMENTS: 'DOCUMENTS',
};

/** Dias até a validade, contando hoje como 0; negativo já venceu. */
export function daysLeft(expiresOn: string | null, today: string): number | null {
  if (!expiresOn) return null;
  return Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export const overLimit = (limits: Limits, usage: Record<LimitKey, number>): LimitKey[] =>
  LIMITS.map(({ key }) => key).filter((key) => limits[key] !== null && usage[key] > limits[key]!);

export type ResourceInfo = { key: Resource; label: string; hint: string; needs?: Resource };
/** Plano do catálogo. Recurso ausente em `features` é "usa". */
export type Plan = {
  id: string; name: string; features: Partial<Record<Resource, State>>; limits: Limits; clients: number;
};
export type FarmRequest = {
  id: string;
  kind: 'NEW' | 'CHANGE';
  data: {
    name?: string; municipality?: string; uf?: string;
    stateRegistration?: string | null; officialPropertyCode?: string | null; active?: boolean;
  };
  status: 'PENDING' | 'APPROVED' | 'DENIED';
  requestedAt: string;
  decidedAt: string | null;
  note: string | null;
  requestedBy: string;
  propertyName: string | null;
  organizationId?: string;
  organizationName?: string;
};

export const REQUEST_STATUS: Record<FarmRequest['status'], string> = {
  PENDING: 'Esperando', APPROVED: 'Autorizada', DENIED: 'Recusada',
};

/** O que a pessoa pediu, em uma linha. */
export function requestText({ kind, data, propertyName }: FarmRequest): string {
  if (kind === 'NEW') return `Fazenda nova: ${data.name}, ${data.municipality}/${data.uf}`;
  const changes = [
    data.active === true && 'voltar a usar',
    data.uf !== undefined && `UF para ${data.uf}`,
    data.stateRegistration !== undefined && `inscrição estadual para ${data.stateRegistration || 'nenhuma'}`,
    data.officialPropertyCode !== undefined && `código oficial para ${data.officialPropertyCode || 'nenhum'}`,
  ].filter(Boolean);
  return `${propertyName}: ${changes.join(', ')}`;
}

/** Resumo do que o plano tira, para a lista. */
export function offSummary(features: Plan['features'], labels: ResourceInfo[]): string {
  const of = (state: State) => labels.filter(({ key }) => features[key] === state).map(({ label }) => label);
  const view = of('VIEW');
  const hide = of('HIDE');
  return [view.length && `Só consulta: ${view.join(', ')}`, hide.length && `Não aparece: ${hide.join(', ')}`]
    .filter(Boolean).join('. ') || 'Usa tudo';
}

export const limitText = (value: number | null) => (value === null ? 'sem limite' : String(value));
