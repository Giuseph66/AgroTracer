import { ForbiddenException } from '@nestjs/common';

import { AuthPrincipal } from './auth.types';

/** Leitura ou ação restrita por papel (Doc 7), quando não há permissão no catálogo. */
export function requireRole(user: AuthPrincipal, roles: string[]) {
  if (!roles.some((role) => user.roles.includes(role))) {
    throw new ForbiddenException({
      code: 'ERR-AUTH-403',
      message: 'seu perfil não permite esta ação',
    });
  }
}

/**
 * Suporte olha e arruma cadastro; não registra fato de campo, não leva cópia
 * dos dados e não cria credencial de longa duração (Doc 7 §4.1).
 */
export function refuseSupport(user: AuthPrincipal, action: string) {
  if (user.support) {
    throw new ForbiddenException({
      code: 'ERR-SUPPORT-LIMIT',
      message: `o suporte não pode ${action}; peça para a fazenda fazer`,
    });
  }
}

/** Ação que vale para a conta inteira: quem tem fazendas marcadas não faz. */
export function requireAllFarms(user: AuthPrincipal) {
  if (user.propertyIds) {
    throw new ForbiddenException({
      code: 'ERR-AUTH-403',
      message: 'seu acesso é só de algumas fazendas; peça para quem administra a conta',
    });
  }
}

/** Quem só dirige vê e avisa apenas das próprias viagens. */
export function onlyDrives(user: Pick<AuthPrincipal, 'roles'>): boolean {
  return user.roles.includes('TRAN') &&
    user.roles.every((role) => role === 'TRAN' || role === 'PUBL');
}

/** Dentro da fazenda; transportador e consulta pública ficam de fora (Doc 7 §3). */
export const FARM_STAFF = [
  'OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'FRIG', 'AUDI', 'ADMO', 'ADMP',
];
