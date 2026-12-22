export type AuthPrincipal = {
  actorId: string;
  organizationId: string;
  propertyId: string;
  propertyName: string;
  /** Nulo no site: registro de lá usa o dispositivo WEB da organização. */
  deviceId: string | null;
  subject: string;
  name: string;
  email: string | null;
  roles: string[];
  permissions: string[];
};

export type AuthConfig = {
  required: boolean;
  mode: 'dev' | 'oidc';
  issuer: string | null;
};
