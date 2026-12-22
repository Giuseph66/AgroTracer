import type { Principal } from './types';

/** Suporte da plataforma dentro da conta: a API recusa senha, código, planilha e cópia, então a tela nem oferece. */
export const inSupport = (user: Principal) => !!user.support;
