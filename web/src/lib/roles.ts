/**
 * Papéis e acessos em palavras de trabalho: o que cada um anota, só olha e não vê.
 * Quem decide é a API; isto descreve a regra dela e `api/test/roles.e2e.test.js`
 * confere papel por papel que a tela não promete o que o site não faz.
 */
import { AREAS, atLeast, lower, rolesIn, type Area, type Grant, type Level, type Limits } from './areas.ts';
import type { Role, UiMode } from './types';

/** Os papéis prontos como o produtor pensa neles; a frase de cada um segue o que a API libera. */
export const ROLE_GROUPS: { title: string; roles: Record<string, string> }[] = [
  {
    title: 'Trabalham no campo',
    roles: { OPER: 'Trabalha no curral: pesa, cadastra, muda de pasto e embarca o gado. Vacina só pelo celular.' },
  },
  {
    title: 'Técnicos',
    roles: {
      TECN: 'Faz o manejo: pesa, vacina, anota exame e monta embarque.',
      VETE: 'Cuida da saúde: vacina, dá remédio, diz a doença e põe em quarentena.',
    },
  },
  {
    title: 'Escritório',
    roles: {
      PROD: 'Manda na fazenda: cadastra gado, vacina, monta embarque e baixa relatórios.',
      ADMO: 'Cuida das pessoas, dos celulares e dos cadastros. Não pesa nem vacina.',
      ADMP: 'Cuida dos clientes e dá suporte.',
    },
  },
  {
    title: 'De fora',
    roles: {
      TRAN: 'Motorista: vê e avisa só as próprias viagens.',
      FRIG: 'Frigorífico: recebe o gado e anota o abate.',
      CERT: 'Certificadora: só olha os registros e baixa relatórios.',
      AUDI: 'Auditor: só olha e baixa relatórios.',
      PUBL: 'Vê só o que é público.',
    },
  },
];

export const roleText = (code: string): string | undefined =>
  ROLE_GROUPS.map((group) => group.roles[code]).find(Boolean);

/** Uma coisa que se faz no sistema, e que papel pronto faz. */
export type Deed = {
  text: string;
  area: Area;
  /** Fazem no site. */
  roles: string[];
  /** Fazem só no aplicativo do celular. */
  phone?: string[];
  /** Os registros que isto grava; vazio é cadastro, que não vira registro. */
  events?: string[];
  /** Mexe na conta inteira: a API recusa a quem tem fazendas marcadas. */
  everyFarm?: boolean;
};

const FIELD = ['OPER', 'PROD', 'TECN'];
const HERD = [...FIELD, 'VETE'];
const RECORDS = ['PROD', 'TECN'];
const REGISTRY = [...RECORDS, 'ADMO'];

export const DEEDS: Deed[] = [
  { area: 'HERD', text: 'Cadastrar animal', roles: FIELD, events: ['REGISTER_ANIMAL', 'PROPERTY_ENTRY'] },
  { area: 'HERD', text: 'Pôr brinco e chip', roles: FIELD, events: ['LINK_IDENTIFIER'] },
  { area: 'HERD', text: 'Pesar', roles: ['OPER', 'TECN'], events: ['WEIGHING'] },
  { area: 'HERD', text: 'Mudar de lote e pasto', roles: FIELD, events: ['LOT_CHANGE', 'PADDOCK_CHANGE'] },
  { area: 'HERD', text: 'Desenhar pasto', roles: FIELD },
  { area: 'HERD', text: 'Desmamar', roles: HERD, events: ['WEANING'] },
  { area: 'HERD', text: 'Dar nota de corpo', roles: HERD, events: ['BODY_SCORE'] },
  { area: 'HERD', text: 'Trocar brinco', roles: RECORDS, events: ['REIDENTIFICATION'] },
  { area: 'HERD', text: 'Corrigir peso e cadastro', roles: RECORDS, events: ['CORRECTED', 'CORRECT_REGISTRATION'] },
  { area: 'HERD', text: 'Anotar morte', roles: ['PROD', 'VETE'], events: ['DEATH'] },

  { area: 'HEALTH', text: 'Vacinar', roles: ['PROD', 'TECN', 'VETE'], phone: ['OPER'], events: ['VACCINATION'] },
  { area: 'HEALTH', text: 'Dar remédio', roles: ['VETE'], events: ['TREATMENT'] },
  { area: 'HEALTH', text: 'Anotar exame', roles: ['TECN', 'VETE'], events: ['EXAM'] },
  { area: 'HEALTH', text: 'Dizer a doença', roles: ['VETE'], events: ['DIAGNOSIS'] },
  { area: 'HEALTH', text: 'Pôr e tirar de quarentena', roles: ['VETE'], events: ['QUARANTINE', 'RELEASE'] },
  { area: 'HEALTH', text: 'Cadastrar vacina e remédio', roles: ['VETE', 'PROD', 'TECN', 'ADMO'] },
  { area: 'HEALTH', text: 'Criar regra do calendário', roles: ['VETE', 'PROD', 'TECN'] },

  { area: 'REPRODUCTION', text: 'Anotar cobertura e inseminação', roles: HERD, events: ['BREEDING', 'INSEMINATION'] },
  { area: 'REPRODUCTION', text: 'Anotar cio', roles: HERD, events: ['HEAT_OBSERVED'] },
  { area: 'REPRODUCTION', text: 'Anotar toque', roles: HERD, events: ['PREGNANCY_CHECK'] },
  { area: 'REPRODUCTION', text: 'Anotar parto', roles: HERD, events: ['CALVING', 'OFFSPRING_LINK'] },

  { area: 'HERD', text: 'Contar o pasto, fazer a ronda, pôr sal ou ração e anotar a chuva', roles: HERD, events: ['PADDOCK_COUNT', 'PADDOCK_ROUND', 'SUPPLY_PLACED', 'RAIN_READING'] },

  { area: 'TROUGH', text: 'Ler o cocho', roles: HERD, events: ['TROUGH_READING'] },
  { area: 'TROUGH', text: 'Mudar o trato', roles: HERD, events: ['DIET_CHANGE'] },

  { area: 'SHIPMENTS', text: 'Embarcar o gado', roles: FIELD, events: ['SHIPMENT_DISPATCHED'] },
  { area: 'SHIPMENTS', text: 'Receber o gado', roles: [...FIELD, 'FRIG'], events: ['SHIPMENT_RECEIVED'] },
  { area: 'SHIPMENTS', text: 'Anotar a GTA', roles: FIELD, events: ['GTA_REGISTERED'] },
  { area: 'SHIPMENTS', text: 'Avisar da viagem', roles: [...FIELD, 'TRAN'], events: ['SHIPMENT_CHECKPOINT'] },
  { area: 'SHIPMENTS', text: 'Cancelar embarque', roles: RECORDS, events: ['SHIPMENT_CANCELLED'] },
  { area: 'SHIPMENTS', text: 'Cadastrar caminhão e motorista', roles: REGISTRY },

  { area: 'SLAUGHTER', text: 'Anotar abate e carcaça', roles: ['FRIG', 'PROD'], events: ['SLAUGHTER', 'CARCASS_CREATED'] },
  { area: 'SLAUGHTER', text: 'Separar os cortes', roles: ['FRIG'], events: ['CUT_LOT_CREATED'] },

  { area: 'NOTICES', text: 'Mandar aviso', roles: HERD, events: ['FIELD_NOTICE'] },
  { area: 'NOTICES', text: 'Responder aviso', roles: ['OPER', 'PROD', 'TECN', 'VETE', 'ADMO', 'ADMP'] },
  { area: 'NOTICES', text: 'Resolver aviso', roles: ['PROD', 'TECN', 'VETE', 'ADMO'] },

  { area: 'DOCUMENTS', text: 'Juntar arquivo e foto', roles: [...HERD, 'FRIG', 'ADMO'], events: ['DOCUMENT_ATTACHED'] },

  { area: 'REGISTRY', text: 'Cadastrar parceiro', roles: REGISTRY },
  { area: 'REGISTRY', text: 'Cadastrar fazenda', roles: ['PROD', 'ADMO'], everyFarm: true },
  { area: 'REGISTRY', text: 'Anotar combinado com parceiro', roles: ['PROD', 'TECN', 'ADMO'] },

  { area: 'PEOPLE', text: 'Cadastrar pessoa e dar papel', roles: ['ADMO', 'ADMP'] },
  { area: 'PEOPLE', text: 'Bloquear celular', roles: ['ADMO', 'ADMP'] },

  { area: 'ORGANIZATION', text: 'Mudar regras e dados da fazenda', roles: ['PROD', 'ADMO'], everyFarm: true },
];

/** Pronto é achado pelo código; o da fazenda, pelo id. */
export const keyOf = (role: Role) => role.id ?? role.code!;

/** O que a pessoa (ou o papel) tem: um papel pronto por linha, com o que perde. */
export const grantsOf = (keys: string[], roles: Role[]): Grant[] => keys.flatMap((key) => {
  const role = roles.find((item) => keyOf(item) === key);
  // Papel que esta lista não mostra (o da plataforma) entra sem corte.
  if (!role) return [{ role: key, limits: {} }];
  return role.baseRoles.map((code) => ({ role: code, limits: role.limits }));
});

export const draftGrants = (baseRoles: string[], limits: Limits): Grant[] =>
  baseRoles.map((role) => ({ role, limits }));

/** Até onde a soma dos papéis chega numa área, como a API calcula. */
export const levelOf = (grants: Grant[], ready: Role[], area: Area): Level => grants.reduce<Level>((best, grant) => {
  const role = ready.find((item) => item.code === grant.role);
  const mine = lower(role?.areas[area] ?? 'NONE', grant.limits[area] ?? 'WRITE');
  return atLeast(mine, best) ? mine : best;
}, 'NONE');

export type Done = Deed & { onPhone: boolean };

/** O que dá para fazer somando os papéis. */
export const deedsOf = (grants: Grant[]): Done[] => DEEDS.flatMap((deed): Done[] => {
  const writing = rolesIn(grants, deed.area, 'WRITE');
  if (deed.roles.some((role) => writing.includes(role))) return [{ ...deed, onPhone: false }];
  return deed.phone?.some((role) => writing.includes(role)) ? [{ ...deed, onPhone: true }] : [];
});

/** `OFF`: a área não está no plano do cliente (vale por cima dos papéis). */
export type Reach = Level | 'OFF';
export type Access = Record<Area, { reach: Reach; deeds: Done[] }>;

/**
 * Anota, só olha ou não vê, parte por parte. Só olhar pede uma tela onde olhar:
 * `shown` são as áreas do menu da pessoa.
 */
export function accessOf(
  grants: Grant[], ready: Role[], shown: ReadonlySet<Area>, offPlan: readonly Area[] = [], someFarms = false,
): Access {
  const deeds = deedsOf(grants).filter((deed) => !(someFarms && deed.everyFarm));
  return Object.fromEntries(AREAS.map(({ key }) => {
    const mine = deeds.filter((deed) => deed.area === key);
    const reach: Reach = offPlan.includes(key) ? 'OFF'
      : mine.length ? 'WRITE'
        : shown.has(key) && atLeast(levelOf(grants, ready, key), 'READ') ? 'READ' : 'NONE';
    return [key, { reach, deeds: reach === 'OFF' ? [] : mine }];
  })) as Access;
}

const areaName = (area: Area) => AREAS.find((item) => item.key === area)!.label;

/** O que muda de um acesso para outro, em coisas de fazer e partes que se veem. */
export function changes(before: Access, after: Access) {
  const deeds = (access: Access) => Object.values(access).flatMap((part) => part.deeds.map((deed) => deed.text));
  const seen = (access: Access) => AREAS.filter(({ key }) => access[key].reach === 'WRITE' || access[key].reach === 'READ')
    .map(({ key }) => key);
  const missing = <T>(from: T[], to: T[]) => from.filter((item) => !to.includes(item));
  return {
    stopsDoing: missing(deeds(before), deeds(after)),
    startsDoing: missing(deeds(after), deeds(before)),
    stopsSeeing: missing(seen(before), seen(after)).map(areaName),
    startsSeeing: missing(seen(after), seen(before)).map(areaName),
  };
}

export const changesNothing = (diff: ReturnType<typeof changes>) =>
  Object.values(diff).every((list) => list.length === 0);

/**
 * Os papéis de uma pessoa viram um só sem dar nada a mais? Só quando todos têm o
 * mesmo corte: juntar cortes diferentes devolveria o que um deles tirou.
 */
export function asOneRole(grants: Grant[]): { baseRoles: string[]; limits: Limits } | null {
  const cut = (limits: Limits) => AREAS.map(({ key }) => limits[key] ?? '').join();
  if (!grants.length || grants.some((grant) => cut(grant.limits) !== cut(grants[0]!.limits))) return null;
  if (grants.some(({ role }) => role === 'ADMP' || role === 'PUBL')) return null;
  return { baseRoles: [...new Set(grants.map((grant) => grant.role))], limits: grants[0]!.limits };
}

/** O corte de um papel somado ao que se quer tirar agora: nunca devolve o que já estava tirado. */
export const tighten = (limits: Limits, cap: Limits): Limits => Object.fromEntries(AREAS
  .map(({ key }) => [key, lower(limits[key] ?? 'WRITE', cap[key] ?? 'WRITE')] as const)
  .filter(([, level]) => level !== 'WRITE'));

export const cutGrants = (grants: Grant[], cap: Limits): Grant[] =>
  grants.map(({ role, limits }) => ({ role, limits: tighten(limits, cap) }));

/**
 * Tirar acesso de quem junta papéis com cortes diferentes: papel que o corte não
 * alcança fica como está; os outros viram um papel reduzido por corte igual.
 * `null` quando há papel que não se copia (plataforma ou público).
 */
export function splitCut(keys: string[], roles: Role[], cap: Limits) {
  const ready = roles.filter((role) => !role.custom);
  const kept: string[] = [];
  const groups = new Map<string, { from: string[]; baseRoles: string[]; limits: Limits }>();
  for (const key of keys) {
    const grants = grantsOf([key], roles);
    if (grants.some(({ role }) => role === 'ADMP' || role === 'PUBL')) return null;
    const after = cutGrants(grants, cap);
    if (AREAS.every(({ key: area }) => levelOf(grants, ready, area) === levelOf(after, ready, area))) {
      kept.push(key);
      continue;
    }
    // Papel que ficou sem ver nada não vira papel novo: só sai.
    if (AREAS.every(({ key: area }) => levelOf(after, ready, area) === 'NONE')) continue;
    const limits = after[0]!.limits;
    const id = AREAS.map(({ key: area }) => limits[area] ?? '').join();
    const group = groups.get(id) ?? { from: [], baseRoles: [], limits };
    group.from.push(key);
    group.baseRoles = [...new Set([...group.baseRoles, ...after.map(({ role }) => role)])];
    groups.set(id, group);
  }
  return { kept, groups: [...groups.values()] };
}

export type RoleDraft = { name: string; description: string; baseRoles: string[]; limits: Limits };

/** Pontos de partida de um toque. Tudo se ajusta antes de salvar. */
export const TEMPLATES: RoleDraft[] = [
  {
    name: 'Peão da balança',
    description: 'Pesa, cuida do gado no pasto e avisa problema.',
    baseRoles: ['OPER'],
    limits: { HEALTH: 'NONE', REPRODUCTION: 'NONE', TROUGH: 'NONE', SHIPMENTS: 'NONE', DOCUMENTS: 'NONE', REGISTRY: 'NONE', REPORTS: 'NONE' },
  },
  {
    name: 'Vacinador',
    description: 'Acha o animal, vacina e anota exame.',
    baseRoles: ['TECN'],
    limits: {
      HERD: 'READ', REPRODUCTION: 'NONE', TROUGH: 'NONE', SHIPMENTS: 'NONE', SLAUGHTER: 'NONE',
      DOCUMENTS: 'NONE', REGISTRY: 'NONE', REPORTS: 'NONE', PEOPLE: 'NONE',
    },
  },
  {
    name: 'Encarregado do embarque',
    description: 'Monta o embarque, anota a GTA e avisa da viagem.',
    baseRoles: ['OPER'],
    limits: { HERD: 'READ', HEALTH: 'NONE', REPRODUCTION: 'NONE', TROUGH: 'NONE', REPORTS: 'NONE' },
  },
  {
    name: 'Escritório que só consulta',
    description: 'Olha a fazenda e baixa relatórios. Não registra nada.',
    baseRoles: ['PROD'],
    limits: {
      HERD: 'READ', HEALTH: 'READ', REPRODUCTION: 'READ', TROUGH: 'READ', SHIPMENTS: 'READ', SLAUGHTER: 'READ',
      NOTICES: 'READ', DOCUMENTS: 'READ', REGISTRY: 'READ', PEOPLE: 'NONE', ORGANIZATION: 'READ',
    },
  },
  {
    name: 'Cuida das pessoas',
    description: 'Cadastra gente, dá papel e gera o código do celular.',
    baseRoles: ['ADMO'],
    limits: {
      HERD: 'NONE', HEALTH: 'NONE', REPRODUCTION: 'NONE', TROUGH: 'NONE', SHIPMENTS: 'NONE', SLAUGHTER: 'NONE',
      NOTICES: 'NONE', DOCUMENTS: 'NONE', REGISTRY: 'NONE', REPORTS: 'NONE', ORGANIZATION: 'NONE',
    },
  },
];

/** Modos do aplicativo, do mais simples ao mais cheio. */
const UI_MODES: { value: UiMode; label: string; roles?: string[] }[] = [
  { value: 'operator', label: 'Operador: botões maiores e tela mais simples' },
  { value: 'field', label: 'Campo: ações do dia a dia em destaque' },
  { value: 'technical', label: 'Técnico: sanidade em destaque', roles: ['VETE', 'TECN', 'PROD', 'ADMO', 'ADMP'] },
  { value: 'management', label: 'Gestão: avisos e visão da fazenda primeiro', roles: ['ADMO', 'ADMP', 'PROD', 'AUDI', 'CERT'] },
];

/** Os que fazem sentido para os papéis; a mesma regra de `allowedUiProfiles` no aplicativo. */
export const uiModesFor = (roles: string[]) =>
  UI_MODES.filter((mode) => !mode.roles || mode.roles.some((role) => roles.includes(role)));
