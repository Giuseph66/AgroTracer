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
