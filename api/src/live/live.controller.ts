import { Controller, Get, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { AuthPrincipal } from '../auth/auth.types';
import { LiveService } from './live.service';

/**
 * Fluxo de eventos (SSE) lido pelo site com fetch, que manda o token no
 * cabeçalho: ele nunca vai no endereço.
 */
@Controller('live')
export class LiveController {
  constructor(private readonly live: LiveService) {}

  @Get()
  open(@Req() request: FastifyRequest & { user: AuthPrincipal }, @Res() reply: FastifyReply) {
    const { authorization = '', 'x-support-session': support } = request.headers;
    const check = this.live.checker(authorization.slice(7), support as string | undefined);
    reply.hijack();
    reply.raw.writeHead(200, {
      // O que o CORS já tinha preparado na resposta.
      ...(reply.getHeaders() as Record<string, string>),
      'content-type': 'text/event-stream; charset=utf-8',
      // Proxy no caminho não pode juntar nem comprimir o fluxo.
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    });
    this.live.add(request.user, check, reply.raw);
  }
}
