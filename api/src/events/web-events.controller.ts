import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import {
  IsEnum,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { v7 as uuidv7 } from 'uuid';

import { Inject } from '@nestjs/common';
import { Pool } from 'pg';

import { EVENT_AREA, rolesIn } from '../auth/access';
import { PG_POOL } from '../database/database.module';
import {
  alwaysCloses, eventBlocked, eventResources, planHides, planRefusal, SOMETIMES_CLOSING, stateOf,
} from '../plans/plan';
import { AuthPrincipal } from '../auth/auth.types';
import { permissionsFor } from '../auth/policy.service';
import { DeviceIdentityService } from '../devices/device-identity.service';
import { payloadHash } from './canonical';
import { EventType, EventVerdict, SourceSystem } from './event.dto';
import { EventsService } from './events.service';

type Rule = { roles: string[]; permission?: string };

const FIELD: Rule = { roles: ['OPER', 'PROD', 'TECN'], permission: 'field.operate' };
const HERD: Rule = { roles: ['OPER', 'PROD', 'TECN', 'VETE'] };
const SLAUGHTER: Rule = { roles: ['FRIG', 'PROD'] };
const PRIVATE_HEALTH: Rule = { roles: ['VETE'], permission: 'health.private' };

/**
 * O que o site pode registrar e por quem. Interseção do catálogo de permissões
 * com a matriz do Doc 7 §3 — em conflito vale o mais restritivo (D5).
 */
const WEB_EVENTS: Partial<Record<EventType, Rule>> = {
  REGISTER_ANIMAL: FIELD,
  LINK_IDENTIFIER: FIELD,
  LOT_CHANGE: FIELD,
  PADDOCK_CHANGE: FIELD,
  SHIPMENT_DISPATCHED: FIELD,
  // A planta do frigorífico também confere o que chega nela (Doc 7 §3).
  SHIPMENT_RECEIVED: { roles: ['OPER', 'PROD', 'TECN', 'FRIG'] },
  GTA_REGISTERED: FIELD,
  PROPERTY_ENTRY: FIELD,
  WEIGHING: { roles: ['OPER', 'TECN'], permission: 'field.operate' },
  // No site a troca de brinco já nasce aprovada: só quem aprova registra.
  REIDENTIFICATION: { roles: ['PROD', 'TECN'], permission: 'field.operate' },
  CORRECTED: { roles: ['PROD', 'TECN'], permission: 'field.operate' },
  // O operador vacina pelo aplicativo, junto do animal; no site, não (Doc 22 L1).
  VACCINATION: { roles: ['PROD', 'TECN', 'VETE'], permission: 'health.apply' },
  QUARANTINE: PRIVATE_HEALTH,
  RELEASE: PRIVATE_HEALTH,
  TREATMENT: PRIVATE_HEALTH,
  DEATH: { roles: ['PROD', 'VETE'] },
  CORRECT_REGISTRATION: { roles: ['PROD', 'TECN'], permission: 'field.operate' },
  DIAGNOSIS: PRIVATE_HEALTH,
  EXAM: { roles: ['TECN', 'VETE'], permission: 'health.apply' },
  DIET_CHANGE: HERD,
  BODY_SCORE: HERD,
  BREEDING: HERD,
  INSEMINATION: HERD,
  PREGNANCY_CHECK: HERD,
  CALVING: HERD,
  OFFSPRING_LINK: HERD,
  SHIPMENT_CANCELLED: { roles: ['PROD', 'TECN'], permission: 'field.operate' },
  SHIPMENT_CHECKPOINT: { roles: ['OPER', 'PROD', 'TECN', 'TRAN'] },
  DOCUMENT_ATTACHED: { roles: ['OPER', 'PROD', 'TECN', 'VETE', 'FRIG', 'ADMO'] },
  SLAUGHTER: SLAUGHTER,
  CARCASS_CREATED: SLAUGHTER,
  TROUGH_READING: HERD,
  FIELD_NOTICE: HERD,
  PADDOCK_COUNT: HERD,
  PADDOCK_ROUND: HERD,
  RAIN_READING: HERD,
  HEAT_OBSERVED: HERD,
  WEANING: HERD,
  SUPPLY_PLACED: HERD,
  CUT_LOT_CREATED: { roles: ['FRIG'], permission: 'slaughter.operate' },
};

const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

class WebEventDto {
  /** Gerado pelo navegador para que clicar duas vezes não grave duas vezes. */
  @IsOptional()
  @IsUUID(7)
  eventId?: string;

  @IsEnum(EventType)
  eventType: EventType;

  @IsOptional()
  @IsUUID()
  animalId?: string;

  /** Só para eventos sem animal (embarque, GTA). */
  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @IsOptional()
  @IsISO8601()
  occurredAt?: string;

  @IsObject()
  payload: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @IsUUID(7)
  correctionOf?: string;
}

/**
 * Escrita de fatos pelo site. O navegador manda só o que aconteceu; sequência,
 * hash canônico e autoria saem do servidor, e o evento passa pelo mesmo
 * pipeline do campo — não existe CRUD de fato de domínio (AGENTS §3.1).
 */
@Controller('events/web')
export class WebEventsController {
  constructor(
    private readonly events: EventsService,
    private readonly devices: DeviceIdentityService,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  /** O que esta pessoa pode registrar: o site só desenha esses botões. */
  @Get('types')
  types(@Req() request: { user: AuthPrincipal }) {
    return {
      data: Object.keys(WEB_EVENTS).filter((type) =>
        allowed(request.user, type as EventType) && offered(request.user, type as EventType)),
    };
  }

  @Post()
  @HttpCode(200)
  async record(
    @Body() body: WebEventDto,
    @Req() request: { user: AuthPrincipal },
  ): Promise<EventVerdict> {
    const user = request.user;
    if (!allowed(user, body.eventType)) {
      throw new ForbiddenException({
        code: 'ERR-AUTH-403',
        message: 'seu perfil não permite este registro pelo site',
      });
    }
    const now = new Date();
    const occurredAt = body.occurredAt ? new Date(body.occurredAt) : now;
    if (occurredAt.getTime() > now.getTime() + CLOCK_TOLERANCE_MS) {
      throw new BadRequestException({
        code: 'ERR-EVT-DATE',
        message: 'a data do registro está no futuro',
      });
    }

    const eventId = body.eventId ?? uuidv7();
    // Repetição responde o veredicto original sem gastar sequência (R23).
    const seen = await this.events.verdict(eventId);
    if (seen) return seen;
    // Depois do veredicto: repetir o que já entrou continua respondendo.
    const blocked = await eventBlocked(
      this.pool, user.plan, user.organizationId, body.eventType, body.payload, body.subjectId ?? body.animalId);
    if (blocked) throw new ForbiddenException(planRefusal(blocked, user.plan));

    const { deviceId, sequence } =
      await this.devices.reserveWebSequence(user.organizationId);
    return this.events.ingestOne({
      eventId,
      schemaVersion: '1.0',
      eventType: body.eventType,
      subjectType: subjectType(body),
      animalId: body.animalId,
      subjectId: body.animalId ?? body.subjectId ?? eventId,
      occurredAt: occurredAt.toISOString(),
      recordedAt: now.toISOString(),
      organizationId: user.organizationId,
      actorId: user.actorId,
      deviceId,
      deviceSequence: sequence,
      appVersion: 'web',
      propertyId: user.propertyId,
      payload: body.payload,
      payloadHash: payloadHash(body.payload),
      signature: 'server',
      sourceSystem: SourceSystem.WEB,
      correctionOf: body.correctionOf,
    }, { serverSigned: true, farms: user.propertyIds ?? undefined });
  }
}

/** O botão do registro ainda faz sentido neste plano? Fechar continua valendo. */
function offered(user: AuthPrincipal, type: EventType): boolean {
  if (alwaysCloses(type)) return true;
  const used = eventResources(type, {});
  return SOMETIMES_CLOSING.includes(type)
    ? used.every((resource) => !planHides(user.plan, resource))
    : used.every((resource) => stateOf(user.plan, resource) === 'USE');
}

/** Sujeito gravado no envelope e ancorado: sem animal, depende do fato. */
function subjectType(body: WebEventDto): string {
  if (body.animalId) return 'ANIMAL';
  if (body.eventType === EventType.CUT_LOT_CREATED) return 'CUT_LOT';
  if (body.eventType === EventType.TROUGH_READING || body.eventType === EventType.PADDOCK_COUNT ||
      body.eventType === EventType.PADDOCK_ROUND || body.eventType === EventType.SUPPLY_PLACED) return 'PADDOCK';
  if (body.eventType === EventType.DOCUMENT_ATTACHED && body.payload['subjectType'] === 'PROPERTY') {
    return 'PROPERTY';
  }
  // Aviso sem animal é da fazenda, como o que chega do celular.
  if (body.eventType === EventType.FIELD_NOTICE || body.eventType === EventType.RAIN_READING) return 'PROPERTY';
  return 'SHIPMENT';
}

function allowed(user: AuthPrincipal, type: EventType): boolean {
  const rule = WEB_EVENTS[type];
  // Suporte da plataforma não registra fato de campo (Doc 7 §4.1).
  if (!rule || user.support) return false;
  // Só contam os papéis que gravam na área deste registro.
  const roles = rolesIn(user.grants, EVENT_AREA[type], 'WRITE');
  return rule.roles.some((role) => roles.includes(role)) &&
    (!rule.permission || permissionsFor(roles).includes(rule.permission));
}
