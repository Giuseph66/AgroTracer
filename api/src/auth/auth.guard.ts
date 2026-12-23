import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';

import { planRefusal, routeBlocked } from '../plans/plan';
import { AREAS, rolesIn, routeRule } from './access';
import { API_KEY_PREFIX, API_KEY_READABLE } from './api-key';
import { AuthService } from './auth.service';
import { AuthPrincipal } from './auth.types';
import { REQUIRED_PERMISSION_KEY } from './permission.decorator';
import { permissionsFor, PolicyService } from './policy.service';
import { IS_PUBLIC_KEY } from './public.decorator';

type RequestWithUser = {
  headers: { authorization?: string; 'x-property-id'?: string; 'x-support-session'?: string };
  method: string;
  user?: AuthPrincipal;
};

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly policy: PolicyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) {
      throw new UnauthorizedException('sessão necessária');
    }
    if (token.startsWith(API_KEY_PREFIX)) {
      const readable = this.reflector.getAllAndOverride<boolean>(
        API_KEY_READABLE, [context.getHandler(), context.getClass()]);
      if (!readable || request.method !== 'GET') {
        throw new ForbiddenException({
          code: 'ERR-AUTH-403', message: 'a chave de integração só lê as rotas liberadas',
        });
      }
      request.user = await this.auth.apiKeyPrincipal(token);
    } else {
      request.user = await this.auth.verifyToken(token);
      // Antes da fazenda: ela é conferida na organização do cliente.
      const supportId = request.headers['x-support-session'];
      if (supportId) request.user = await this.auth.withSupport(request.user, supportId);
    }
    const propertyId = request.headers['x-property-id'];
    if (propertyId && propertyId !== request.user.propertyId) {
      request.user = await this.auth.withProperty(request.user, propertyId);
    }
    const path = [context.getClass(), context.getHandler()]
      .map((target) => Reflect.getMetadata(PATH_METADATA, target) as string).join('/');
    request.user = this.inArea(request.user, request.method, path);
    // Segundo passo: o plano do cliente, por método e modelo exatos.
    const blocked = routeBlocked(request.user.plan, request.method, path);
    if (blocked) throw new ForbiddenException(planRefusal(blocked, request.user.plan));
    const permission = this.reflector.getAllAndOverride<string>(
      REQUIRED_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (permission && !this.policy.allows(request.user, permission)) {
      throw new ForbiddenException({
        code: 'ERR-AUTH-403',
        message: 'seu perfil não permite esta ação',
      });
    }
    return true;
  }

  /**
   * Deixa na requisição só os papéis que alcançam a área da rota: as regras por
   * papel de cada rota continuam valendo, e quem tem dois papéis fica com a
   * união. Código próprio: o aplicativo entende ERR-AUTH-403 como fazenda perdida.
   */
  private inArea(user: AuthPrincipal, method: string, path: string): AuthPrincipal {
    // Rota esquecida no mapa: passa só o papel sem nenhum corte.
    const rule = routeRule(method, path) ?? { all: AREAS };
    if (rule === 'FREE') return user;
    const reads = method === 'GET' || method === 'HEAD';
    const roles = rolesIn(user.grants, rule, reads ? 'READ' : 'WRITE');
    if (user.roles.length > 0 && roles.length === 0) {
      throw new ForbiddenException({
        code: 'ERR-AUTH-AREA',
        message: !reads && rolesIn(user.grants, rule, 'READ').length > 0
          ? 'seu papel deixa ver esta parte, mas não mudar'
          : 'seu papel não inclui esta parte',
      });
    }
    return { ...user, roles, permissions: permissionsFor(roles) };
  }
}
