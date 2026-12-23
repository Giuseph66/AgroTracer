import {
  Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param,
  ParseUUIDPipe, Patch, Post, Query, Req, UnprocessableEntityException,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { Pool } from 'pg';

import { writesAt } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { refuseSupport, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';

type Scoped = { user: AuthPrincipal };

/** Quem cria, muda, cancela e vê a equipe inteira. */
const MANAGERS = ['PROD', 'TECN', 'ADMO', 'ADMP'];
/** Quem trabalha na fazenda: vê as dele e as de qualquer um, e marca feito. */
const WORKERS = [...MANAGERS, 'OPER', 'VETE'];
/** A auditoria lê tudo e não muda nada. */
const READERS = [...WORKERS, 'AUDI'];
const SEES_ALL = [...MANAGERS, 'AUDI'];
/** A quem se pode dar uma tarefa: gente da fazenda, nunca a plataforma. */
const ASSIGNABLE = ['OPER', 'PROD', 'TECN', 'VETE', 'ADMO'];

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

class TasksQuery {
  @IsOptional() @IsIn(['open', 'done'])
  status?: 'open' | 'done';

  /** Só as desta pessoa. */
  @IsOptional() @IsUUID()
  who?: string;
}

class TaskDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty({ message: 'escreva o que fazer' })
  @MaxLength(200, { message: 'o que fazer vai até 200 letras' })
  title: string;

  @Matches(DAY, { message: 'escolha até quando' })
  dueOn: string;

  /** Sem pessoa, vale para qualquer um da fazenda. */
  @IsOptional() @IsUUID()
  assigneeId?: string | null;

  @IsOptional() @IsUUID()
  paddockId?: string | null;

  @IsOptional() @IsUUID()
  animalId?: string | null;
}

class DoneDto {
  /** Hora do toque no celular, que pode ter ficado sem internet. */
  @IsOptional() @IsISO8601({}, { message: 'hora inválida' })
  doneAt?: string;
}

/** `$n` é o fuso da fazenda: atrasada é a que passou do dia lá. */
const columns = (zone: string) => `t.id, t.title, t.property_id AS "propertyId",
  t.assignee_id AS "assigneeId", who.name AS assignee,
  t.paddock_id AS "paddockId", pd.name AS "paddockName",
  t.animal_id AS "animalId", visual.visual_tag_number AS "visualTagNumber",
  t.due_on::text AS "dueOn", author.name AS "createdBy", t.created_at AS "createdAt",
  closer.name AS "doneBy", t.done_at AS "doneAt",
  (t.done_at IS NULL AND t.due_on < (now() AT TIME ZONE ${zone})::date) AS late`;

const FROM = `FROM core.task t
  JOIN core.app_user author ON author.id = t.created_by
  LEFT JOIN core.app_user who ON who.id = t.assignee_id
  LEFT JOIN core.app_user closer ON closer.id = t.done_by
  LEFT JOIN core.paddock pd ON pd.id = t.paddock_id
  LEFT JOIN core.animal_identifier visual ON visual.animal_id = t.animal_id
       AND visual.active AND visual.identifier_type = 'VISUAL'`;

const isManager = (user: AuthPrincipal) => MANAGERS.some((role) => user.roles.includes(role));

/**
 * Tarefas da equipe: pedido de trabalho, não fato do gado. Não é evento e
 * marcar "feito" não registra vacina, peso nem outra coisa.
 */
@Controller('tasks')
export class TasksController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** As da fazenda em foco. Quem não manda vê só as dele e as de qualquer um. */
  @Get()
  async list(@Query() query: TasksQuery, @Req() request: Scoped) {
    const { user } = request;
    requireRole(user, READERS);
    const done = query.status === 'done';
    const all = SEES_ALL.some((role) => user.roles.includes(role));
    const { rows } = await this.pool.query(
      `SELECT ${columns('$4')} ${FROM}
        WHERE t.organization_id = $1 AND t.property_id = $2 AND t.cancelled_at IS NULL
          AND (t.done_at IS NOT NULL) = $3
          AND ($5::uuid IS NULL OR t.assignee_id IS NULL OR t.assignee_id = $5)
          AND ($6::uuid IS NULL OR t.assignee_id = $6 OR t.done_by = $6)
        ORDER BY ${done ? 't.done_at DESC' : 't.due_on, t.created_at'}
        LIMIT ${done ? 200 : 500}`,
      [user.organizationId, user.propertyId, done, user.timeZone, all ? null : user.actorId, query.who ?? null]);
    return { data: rows };
  }

  /** O que esta pessoa tem a fazer (aplicativo): as dela e as de qualquer um. */
  @Get('mine')
  async mine(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, WORKERS);
    const { rows } = await this.pool.query(
      `SELECT ${columns('$4')} ${FROM}
        WHERE t.organization_id = $1 AND t.property_id = $2
          AND t.cancelled_at IS NULL AND t.done_at IS NULL
          AND (t.assignee_id IS NULL OR t.assignee_id = $3)
        ORDER BY t.due_on, t.created_at
        LIMIT 100`,
      [user.organizationId, user.propertyId, user.actorId, user.timeZone]);
    return { data: rows };
  }

  /** A quem se pode dar tarefa nesta fazenda: só o nome. */
  @Get('people')
  async people(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, SEES_ALL);
    const { rows } = await this.pool.query(
      `SELECT u.id, u.name ${this.assignable()} ORDER BY u.name`,
      [user.organizationId, user.propertyId, ASSIGNABLE]);
    return { data: rows };
  }

  @Post()
  @HttpCode(201)
  async create(@Body() body: TaskDto, @Req() request: Scoped) {
    const { user } = request;
    requireRole(user, MANAGERS);
    await this.check(user, user.propertyId, body);
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO core.task
         (organization_id, property_id, title, assignee_id, paddock_id, animal_id, due_on, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [user.organizationId, user.propertyId, body.title, body.assigneeId ?? null,
        body.paddockId ?? null, body.animalId ?? null, body.dueOn, user.actorId]);
    await audit(this.pool, user, 'TASK_CREATED', 'TASK', rows[0].id, { name: body.title });
    return { data: { id: rows[0].id } };
  }

  /** Muda a tarefa aberta inteira: campo que não vem fica vazio. */
  @Patch(':id')
  async change(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: TaskDto, @Req() request: Scoped) {
    const { user } = request;
    requireRole(user, MANAGERS);
    const task = await this.reachable(id, user);
    this.stillOpen(task);
    // Só o que mudou é conferido: o animal que saiu não trava corrigir o texto.
    await this.check(user, task.propertyId, {
      assigneeId: body.assigneeId === task.assigneeId ? null : body.assigneeId,
      paddockId: body.paddockId === task.paddockId ? null : body.paddockId,
      animalId: body.animalId === task.animalId ? null : body.animalId,
    });
    const { rowCount } = await this.pool.query(
      `UPDATE core.task SET title = $2, assignee_id = $3, paddock_id = $4, animal_id = $5, due_on = $6
        WHERE id = $1 AND done_at IS NULL AND cancelled_at IS NULL`,
      [id, body.title, body.assigneeId ?? null, body.paddockId ?? null, body.animalId ?? null, body.dueOn]);
    if (!rowCount) this.stillOpen(await this.reachable(id, user));
    await audit(this.pool, user, 'TASK_CHANGED', 'TASK', id, { name: body.title });
    return { data: { id } };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    const { user } = request;
    requireRole(user, MANAGERS);
    const task = await this.reachable(id, user);
    // Cancelar de novo não muda nada; o que foi feito fica feito.
    if (!task.cancelled) {
      const { rowCount } = await this.pool.query(
        `UPDATE core.task SET cancelled_at = now(), cancelled_by = $2
          WHERE id = $1 AND done_at IS NULL AND cancelled_at IS NULL`, [id, user.actorId]);
      if (rowCount) await audit(this.pool, user, 'TASK_CANCELLED', 'TASK', id, { name: task.title });
      else this.stillOpen(await this.reachable(id, user));
    }
    return { data: { id } };
  }

  /**
   * O celular reenvia: marcar o que já está feito responde igual, com quem fez
   * primeiro, sem gravar de novo. Recusa só para o que foi cancelado.
   */
  @Post(':id/done')
  @HttpCode(200)
  async done(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: DoneDto, @Req() request: Scoped) {
    const { user } = request;
    refuseSupport(user, 'marcar tarefa como feita no lugar de alguém da fazenda');
    requireRole(user, WORKERS);
    const task = await this.reachable(id, user);
    if (task.cancelled) this.stillOpen(task);
    // Relógio de celular erra: a hora fica entre a criação e agora.
    const { rowCount } = await this.pool.query(
      `UPDATE core.task SET done_by = $2,
          done_at = GREATEST(created_at, LEAST(COALESCE($3::timestamptz, now()), now()))
        WHERE id = $1 AND done_at IS NULL AND cancelled_at IS NULL`,
      [id, user.actorId, body.doneAt ?? null]);
    if (rowCount) await audit(this.pool, user, 'TASK_DONE', 'TASK', id, { name: task.title });
    const now = await this.reachable(id, user);
    if (now.cancelled) this.stillOpen(now);
    return { data: { id, doneBy: now.doneBy, doneAt: now.doneAt } };
  }

  /**
   * A tarefa, se for da organização, de fazenda que a pessoa alcança e, para
   * quem não manda, dela ou de qualquer um. Vale pelas fazendas da pessoa e não
   * pela em foco: o celular pode enviar depois de trocar de fazenda.
   */
  private async reachable(id: string, user: AuthPrincipal) {
    const { rows } = await this.pool.query<{
      title: string; propertyId: string; assigneeId: string | null; paddockId: string | null;
      animalId: string | null; doneBy: string | null; doneAt: Date | null; cancelled: boolean;
    }>(
      `SELECT t.title, t.property_id AS "propertyId", t.assignee_id AS "assigneeId",
          t.paddock_id AS "paddockId", t.animal_id AS "animalId", closer.name AS "doneBy",
          t.done_at AS "doneAt", t.cancelled_at IS NOT NULL AS cancelled
         FROM core.task t LEFT JOIN core.app_user closer ON closer.id = t.done_by
        WHERE t.id = $1 AND t.organization_id = $2
          AND ($3::uuid[] IS NULL OR t.property_id = ANY($3::uuid[]))
          AND ($4::uuid IS NULL OR t.assignee_id IS NULL OR t.assignee_id = $4 OR t.done_by = $4)`,
      [id, user.organizationId, user.propertyIds, isManager(user) ? null : user.actorId]);
    if (!rows[0]) throw new NotFoundException('tarefa não encontrada');
    return rows[0];
  }

  private stillOpen(task: { doneAt: Date | null; cancelled: boolean }) {
    if (task.cancelled) {
      throw new ConflictException({ code: 'ERR-TASK-002', message: 'esta tarefa foi cancelada' });
    }
    if (task.doneAt) {
      throw new ConflictException({ code: 'ERR-TASK-003', message: 'esta tarefa já foi feita' });
    }
  }

  /** $1 organização, $2 fazenda, $3 papéis. Papel que não anota aviso não recebe tarefa. */
  private assignable() {
    return `FROM core.app_user u
      WHERE u.organization_id = $1 AND u.status = 'ACTIVE'
        AND EXISTS (SELECT 1 FROM core.user_role_binding b
                     WHERE b.user_id = u.id AND b.organization_id = $1 AND b.role_code = ANY($3)
                       AND b.valid_from <= now() AND (b.valid_to IS NULL OR b.valid_to > now())
                       AND ${writesAt("'NOTICES'", 'now()')})
        AND (NOT EXISTS (SELECT 1 FROM core.user_property_binding f
                          WHERE f.user_id = u.id AND f.organization_id = $1 AND f.valid_to IS NULL)
             OR EXISTS (SELECT 1 FROM core.user_property_binding f
                         WHERE f.user_id = u.id AND f.organization_id = $1 AND f.valid_to IS NULL
                           AND f.property_id = $2)
             OR EXISTS (SELECT 1 FROM core.user_role_binding a
                         WHERE a.user_id = u.id AND a.organization_id = $1 AND a.role_code = 'ADMO'
                           AND a.custom_role_id IS NULL AND a.valid_from <= now()
                           AND (a.valid_to IS NULL OR a.valid_to > now())))`;
  }

  /** Pessoa, pasto e animal têm de ser da fazenda: o que vem do cliente não vale sozinho. */
  private async check(
    user: AuthPrincipal, propertyId: string,
    refs: { assigneeId?: string | null; paddockId?: string | null; animalId?: string | null },
  ) {
    const refuse = (message: string) => {
      throw new UnprocessableEntityException({ code: 'ERR-TASK-001', message });
    };
    const found = async (sql: string, values: unknown[]) => !!(await this.pool.query(sql, values)).rowCount;
    if (refs.assigneeId && !await found(
      `SELECT 1 ${this.assignable()} AND u.id = $4`,
      [user.organizationId, propertyId, ASSIGNABLE, refs.assigneeId])) {
      refuse('essa pessoa não trabalha nesta fazenda');
    }
    if (refs.paddockId && !await found(
      'SELECT 1 FROM core.paddock WHERE id = $1 AND property_id = $2', [refs.paddockId, propertyId])) {
      refuse('esse pasto não é desta fazenda');
    }
    if (refs.animalId && !await found(
      `SELECT 1 FROM read_model.animal_state
        WHERE animal_id = $1 AND current_property_id = $2 AND lifecycle_status IN ('ACTIVE', 'QUARANTINED')`,
      [refs.animalId, propertyId])) {
      refuse('esse animal não está nesta fazenda');
    }
  }
}
