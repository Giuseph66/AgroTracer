/** Administrador da plataforma dentro da conta de um cliente. */
export type SupportContext = {
  id: string;
  organizationName: string;
  reason: string;
  expiresAt: string;
};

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
  roles: string[];
  permissions: string[];
  /** Senha criada por outra pessoa: o site pede a troca antes de abrir. */
  mustChangePassword: boolean;
  twoStep: boolean;
  /** `actorId` continua sendo o administrador; só a organização muda. */
  support: SupportContext | null;
};

export type AuthConfig = {
  required: boolean;
  mode: 'dev' | 'oidc';
  issuer: string | null;
};
