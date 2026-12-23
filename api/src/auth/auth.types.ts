import type { PlanView } from '../plans/plan';
import type { Area, Grant, Level } from './access';

/** Administrador da plataforma dentro da conta de um cliente. */
export type SupportContext = {
  id: string;
  organizationName: string;
  reason: string;
  expiresAt: string;
};

/** Modos do aplicativo (`UiProfile`, Doc 20 §1). */
export const UI_MODES = ['management', 'field', 'operator', 'technical'] as const;
export type UiMode = (typeof UI_MODES)[number];

export type AuthPrincipal = {
  actorId: string;
  organizationId: string;
  organizationName: string;
  organizationType: string;
  propertyId: string;
  propertyName: string;
  /** Fuso da fazenda em foco (IANA). */
  timeZone: string;
  /** Fazendas em que a pessoa trabalha; nulo = todas da organização. */
  propertyIds: string[] | null;
  /** Nulo no site: registro de lá usa o dispositivo WEB da organização. */
  deviceId: string | null;
  subject: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** Modo da interface que o administrador travou; nulo = a pessoa escolhe. */
  uiMode: UiMode | null;
  /** Papéis de partida. Dentro de uma rota, só os que alcançam a área dela. */
  roles: string[];
  permissions: string[];
  /** De onde sai cada papel e o que ele perde (Doc 7 §7). */
  grants: Grant[];
  areas: Record<Area, Level>;
  /** Nomes que a pessoa conhece: papel pronto ou o que a organização criou. */
  roleNames: string[];
  /** Senha criada por outra pessoa: o site pede a troca antes de abrir. */
  mustChangePassword: boolean;
  twoStep: boolean;
  /** `actorId` continua sendo o administrador; só a organização muda. */
  support: SupportContext | null;
  /** Teto do plano do cliente (Doc 25). Não entra em `grants` nem em `areas`. */
  plan: PlanView;
};

export type AuthConfig = {
  required: boolean;
  mode: 'dev' | 'oidc';
  issuer: string | null;
};
