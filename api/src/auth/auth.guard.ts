import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { API_KEY_PREFIX, API_KEY_READABLE } from './api-key';
import { AuthService } from './auth.service';
import { AuthPrincipal } from './auth.types';
import { REQUIRED_PERMISSION_KEY } from './permission.decorator';
import { PolicyService } from './policy.service';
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
}
