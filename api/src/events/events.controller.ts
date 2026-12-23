import {
  Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Query, Req,
} from '@nestjs/common';

import { EventEnvelopeDto, SyncBatchDto } from './event.dto';
import { RecordingFarm } from './events.repository';
import { EventsService } from './events.service';

/** Relógio de celular atrasa: folga na data em que o acesso começou. */
const CLOCK_SLACK_MS = 24 * 60 * 60 * 1000;
import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, refuseSupport, requireRole } from '../auth/require-role';

@Controller()
export class EventsController {
  constructor(private readonly events: EventsService) {}

  /** Ingestão de 1 evento online (Doc 9 §4.4). */
  @Post('events')
  async ingestOne(@Body() dto: EventEnvelopeDto, @Req() request: { user: AuthPrincipal }) {
    const farms = await this.events.recordingProperties(request.user);
    return this.events.ingestOne(scopeEvent(dto, request.user, farms), {
      farms: request.user.propertyIds ?? undefined,
      plan: request.user.plan,
    });
  }

  /**
   * Ingestão em lote vinda do app offline (Doc 9 §5). Sempre 200 quando o lote
   * foi processado: cada evento traz o próprio veredicto, e a falha de um não
   * derruba os demais.
   */
  @Post('sync/batches')
  async ingestBatch(@Body() dto: SyncBatchDto, @Req() request: { user: AuthPrincipal }) {
    const user = request.user;
    const farms = await this.events.recordingProperties(user);
    const { syncJobId, results } = await this.events.ingestBatch(
      deviceOf(user),
      dto.events.map((event) => scopeEvent(event, user, farms)),
      dto.clockSkewMs,
      user.propertyIds ?? undefined,
      user.plan,
    );
    return { batchId: dto.batchId, syncJobId, results };
  }

  /** Conflitos aguardando resolução humana (Doc 8 §7). Sem parâmetro, só os abertos. */
  @Get('sync/conflicts')
  async conflicts(@Req() request: { user: AuthPrincipal }, @Query('status') status?: string) {
    // Doc 7 §3: a certificadora não vê os conflitos da fila.
    requireRole(request.user, CONFLICT_READERS);
    return { data: await this.events.conflicts(request.user, status === 'resolved' || status === 'all' ? status : 'open') };
  }

  @Get('sync/conflicts/:id')
  async conflict(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: { user: AuthPrincipal }) {
    requireRole(request.user, CONFLICT_READERS);
    return { data: await this.events.conflict(request.user, id) };
  }
}

const CONFLICT_READERS = FARM_STAFF.filter((role) => role !== 'CERT');

/**
 * Dono do registro sai da sessão, nunca do que o aparelho declara. A fazenda é
 * a do registro, quando a pessoa trabalhava nela naquele dia: a fila pode subir
 * depois de ela ter trocado de fazenda no celular.
 */
function scopeEvent(
  event: EventEnvelopeDto, user: AuthPrincipal, farms: RecordingFarm[],
): EventEnvelopeDto {
  const at = Date.parse(event.occurredAt);
  const mine = farms.some((farm) => farm.id === event.propertyId &&
    (!farm.to || (at <= farm.to.getTime() && at >= farm.from!.getTime() - CLOCK_SLACK_MS)));
  return {
    ...event,
    actorId: user.actorId,
    organizationId: user.organizationId,
    deviceId: deviceOf(user),
    propertyId: mine ? event.propertyId : user.propertyId,
  };
}

/** A sessão do site não tem fila: grava por `/events/web`. */
function deviceOf(user: AuthPrincipal): string {
  refuseSupport(user, 'registrar fato de campo');
  if (user.deviceId) return user.deviceId;
  throw new ForbiddenException({
    code: 'ERR-DEV-001',
    message: 'sessão sem aparelho identificado; entre de novo no aplicativo',
  });
}
