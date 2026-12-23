import {
  BadRequestException, Body, Controller, Get, Inject, NotFoundException, Param, ParseUUIDPipe, Put, Req,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Pool, PoolClient } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { RequirePermission } from '../auth/permission.decorator';
import { requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { transaction } from '../plans/platform-plan';
import { TODAY } from './announcements';

/**
 * Cobrança acompanhada à mão: vencimento e situação. Não guarda valor e não
 * suspende ninguém; quem suspende é uma pessoa, na tela do cliente.
 */
type Scoped = { user: AuthPrincipal };

export type BillingState = 'NONE' | 'OK' | 'DUE_SOON' | 'OVERDUE';

/** `days`: quantos faltam para o vencimento, pela data de Brasília. */
export function billingState(days: number | null, noticeDays: number): BillingState {
  if (days === null) return 'NONE';
  if (days < 0) return 'OVERDUE';
  return days <= noticeDays ? 'DUE_SOON' : 'OK';
}

/** A última linha do cliente; `organization` é a expressão com o id dele. */
export const currentBilling = (organization: string) => `
  SELECT to_char(due_on, 'YYYY-MM-DD') AS "dueOn", due_on - ${TODAY} AS days,
         notice_days AS "noticeDays", note
    FROM core.billing WHERE organization_id = ${organization} ORDER BY seq DESC LIMIT 1`;

type Current = { dueOn: string | null; days: number | null; noticeDays: number; note: string | null };

export function billingView(row: Partial<Current> | undefined | null) {
  const current = { dueOn: null, days: null, noticeDays: 7, note: null, ...row };
  return { ...current, state: billingState(current.days, current.noticeDays) };
}

class BillingDto {
  // Nulo tira a cobrança; ausente é erro, para não apagar sem querer.
  @ValidateIf((_, value) => value !== null)
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: 'informe o vencimento' })
  dueOn: string | null;

  @IsOptional() @IsInt({ message: 'diga com quantos dias avisar' })
  @Min(0) @Max(60, { message: 'o aviso vai até 60 dias antes' })
  noticeDays?: number;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsOptional() @IsString() @MaxLength(300, { message: 'anotação longa demais' })
  note?: string | null;

  /** O vencimento que estava em aberto foi pago. */
  @IsOptional() @IsBoolean()
  paid?: boolean;
}

@Controller('platform/clients/:id/billing')
@RequirePermission('platform.manage')
export class PlatformBillingController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async read(@Param('id', new ParseUUIDPipe()) id: string) {
    await this.client(this.pool, id);
    return this.view(id);
  }

  @Put()
  async save(
    @Param('id', new ParseUUIDPipe()) id: string, @Body() body: BillingDto, @Req() request: Scoped,
  ) {
    await transaction(this.pool, async (db) => {
      const name = await this.client(db, id);
      const previous = (await db.query<Current>(currentBilling('$1'), [id])).rows[0];
      if (body.paid && !previous?.dueOn) {
        throw new BadRequestException('não há vencimento em aberto para dar como pago');
      }
      if (body.dueOn) {
        // 31/02 passa no formato e não é data.
        const day = new Date(`${body.dueOn}T00:00:00Z`);
        if (day.toISOString().slice(0, 10) !== body.dueOn) throw new BadRequestException('informe o vencimento');
      }
      await db.query(
        `INSERT INTO core.billing (organization_id, due_on, paid_due_on, notice_days, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, body.dueOn, body.paid ? previous!.dueOn : null, body.noticeDays ?? previous?.noticeDays ?? 7,
          body.note === undefined ? previous?.note ?? null : body.note, request.user.actorId]);
      const action = body.paid ? 'BILLING_PAID' : 'BILLING_CHANGED';
      for (const organizationId of new Set([request.user.organizationId, id])) {
        // Sem anotação no detalhe: ela é só da plataforma.
        await audit(db, { ...request.user, organizationId }, action, 'ORGANIZATION', id,
          { name, dueOn: body.dueOn });
      }
    });
    return this.view(id);
  }

  private async view(id: string) {
    const [current, history] = await Promise.all([
      this.pool.query<Current>(currentBilling('$1'), [id]),
      this.pool.query(
        `SELECT b.seq::int AS id, b.created_at AS at, u.name AS "by",
                to_char(b.due_on, 'YYYY-MM-DD') AS "dueOn",
                to_char(b.paid_due_on, 'YYYY-MM-DD') AS "paidDueOn"
           FROM core.billing b JOIN core.app_user u ON u.id = b.created_by
          WHERE b.organization_id = $1 ORDER BY b.seq DESC LIMIT 50`, [id]),
    ]);
    return { data: { ...billingView(current.rows[0]), history: history.rows } };
  }

  private async client(db: Pool | PoolClient, id: string): Promise<string> {
    const { rows } = await db.query<{ name: string }>(
      `SELECT legal_name AS name FROM core.organization WHERE id = $1 AND org_type <> 'FOUNDATION'`, [id]);
    if (!rows[0]) throw new NotFoundException('cliente não encontrado');
    return rows[0].name;
  }
}

/** O aviso antes do vencimento, para quem responde pela conta. */
@Controller('billing')
export class BillingController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get('notice')
  async notice(@Req() request: Scoped) {
    requireRole(request.user, ['PROD', 'ADMO']);
    const { rows } = await this.pool.query<Current>(currentBilling('$1'), [request.user.organizationId]);
    const { dueOn, days, state } = billingView(rows[0]);
    return { data: state === 'DUE_SOON' || state === 'OVERDUE' ? { dueOn, days, state } : null };
  }
}
