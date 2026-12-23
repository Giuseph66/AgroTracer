import {
  Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException,
  Param, ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { Pool, PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { RequirePermission } from '../auth/permission.decorator';
import { FARM_STAFF, refuseSupport, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { transaction } from '../plans/platform-plan';
import { NoNull } from './announcements';

type Scoped = { user: AuthPrincipal };

const Trim = () => Transform(({ value }) => typeof value === 'string' ? value.trim() : value);

class ReplyDto {
  @Trim() @NoNull() @IsString({ message: 'escreva a mensagem' })
  @MinLength(1, { message: 'escreva a mensagem' })
  @MaxLength(2000, { message: 'a mensagem passa de 2.000 letras' })
  body: string;
}

class OpenDto extends ReplyDto {
  @Trim() @NoNull() @IsString({ message: 'diga o assunto' })
  @MinLength(3, { message: 'diga o assunto' })
  @MaxLength(120, { message: 'o assunto passa de 120 letras' })
  subject: string;
}

const REQUESTS = `
  SELECT h.id, h.organization_id AS "organizationId",
         COALESCE(o.trade_name, o.legal_name) AS "organizationName",
         o.support_allowed AS "supportAllowed", h.subject, h.opened_at AS "openedAt",
         u.name AS "openedBy", h.closed_at AS "closedAt",
         last.at AS "lastAt", last.from_platform AS answered
    FROM core.help_request h
    JOIN core.organization o ON o.id = h.organization_id
    JOIN core.app_user u ON u.id = h.opened_by
    JOIN LATERAL (SELECT at, from_platform FROM core.help_message m
                   WHERE m.request_id = h.id ORDER BY seq DESC LIMIT 1) last ON true`;
/** Abertos primeiro, e entre eles os mexidos por último. */
const ORDER = 'ORDER BY (h.closed_at IS NULL) DESC, last.at DESC LIMIT 200';

async function detail(db: Pool, request: Record<string, unknown> & { id: string }) {
  const [messages, support] = await Promise.all([
    db.query(
      `SELECT m.seq::int AS id, u.name AS author, m.from_platform AS "fromPlatform", m.body, m.at
         FROM core.help_message m JOIN core.app_user u ON u.id = m.author_id
        WHERE m.request_id = $1 ORDER BY m.seq`, [request.id]),
    db.query(
      `SELECT s.id, a.name AS "adminName", s.reason, s.started_at AS "startedAt",
              s.expires_at AS "expiresAt", s.ended_at AS "endedAt",
              (s.ended_at IS NULL AND s.expires_at > now()) AS open
         FROM core.support_session s JOIN core.app_user a ON a.id = s.admin_id
        WHERE s.help_request_id = $1 ORDER BY s.started_at`, [request.id]),
  ]);
  return { data: { ...request, messages: messages.rows, support: support.rows } };
}

async function addMessage(
  client: PoolClient, requestId: string, user: AuthPrincipal, fromPlatform: boolean, body: string,
) {
  await client.query(
    'INSERT INTO core.help_message (request_id, author_id, from_platform, body) VALUES ($1, $2, $3, $4)',
    [requestId, user.actorId, fromPlatform, body]);
}

/** Fica nos dois livros quando é a plataforma que mexe no pedido do cliente. */
async function log(
  client: PoolClient, user: AuthPrincipal, organizationId: string, action: string, id: string, name: string,
) {
  for (const target of new Set([user.organizationId, organizationId])) {
    await audit(client, { ...user, organizationId: target }, action, 'HELP_REQUEST', id, { name });
  }
}

/** Trava o pedido para mexer: encerrado não recebe mais mensagem. */
async function openRequest(client: PoolClient, id: string) {
  const { rows } = await client.query<{ organizationId: string; subject: string; closed: boolean }>(
    `SELECT organization_id AS "organizationId", subject, closed_at IS NOT NULL AS closed
       FROM core.help_request WHERE id = $1 FOR UPDATE`, [id]);
  if (rows[0]!.closed) {
    throw new ConflictException('este pedido já foi encerrado; abra um novo');
  }
  return rows[0]!;
}

/** Encerrar o pedido encerra também o suporte que foi aberto por causa dele. */
async function close(client: PoolClient, id: string, user: AuthPrincipal) {
  const { organizationId, subject } = await openRequest(client, id);
  await client.query(
    'UPDATE core.help_request SET closed_at = now(), closed_by = $2 WHERE id = $1', [id, user.actorId]);
  // O acesso aberto por causa do pedido acaba junto, anotado no livro do cliente
  // e no de quem entrou, com o nome do cliente como nas outras saídas.
  const { rows } = await client.query<{ id: string; adminOrganization: string; name: string }>(
    `UPDATE core.support_session s SET ended_at = now()
       FROM core.app_user a, core.organization o
      WHERE s.help_request_id = $1 AND s.ended_at IS NULL
        AND a.id = s.admin_id AND o.id = s.organization_id
     RETURNING s.id, a.organization_id AS "adminOrganization", o.legal_name AS name`, [id]);
  await log(client, user, organizationId, 'HELP_CLOSED', id, subject);
  for (const session of rows) {
    for (const target of new Set([organizationId, session.adminOrganization])) {
      await audit(client, { ...user, organizationId: target }, 'SUPPORT_CLOSED_BY_REQUEST', 'ORGANIZATION', organizationId,
        { name: session.name, support: session.id, reason: `pedido encerrado: ${subject}` });
    }
  }
}

/** O lado do cliente. Quem administra vê os pedidos da conta; os demais, os próprios. */
@Controller('help-requests')
export class HelpController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async list(@Req() request: Scoped) {
    const [where, args] = this.mine(request.user);
    const { rows } = await this.pool.query(`${REQUESTS} WHERE ${where} ${ORDER}`, args);
    return { data: rows };
  }

  @Get(':id')
  async read(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    return detail(this.pool, await this.find(id, request.user));
  }

  @Post()
  async open(@Body() body: OpenDto, @Req() request: Scoped) {
    const { user } = request;
    this.mine(user);
    refuseSupport(user, 'abrir pedido em nome do cliente');
    const id = uuidv7();
    await transaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO core.help_request (id, organization_id, opened_by, subject)
         VALUES ($1, $2, $3, $4)`, [id, user.organizationId, user.actorId, body.subject]);
      await addMessage(client, id, user, false, body.body);
      await audit(client, user, 'HELP_OPENED', 'HELP_REQUEST', id, { name: body.subject });
    });
    return detail(this.pool, await this.find(id, user));
  }

  @Post(':id/messages')
  async reply(
    @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ReplyDto, @Req() request: Scoped,
  ) {
    const { user } = request;
    refuseSupport(user, 'responder no lugar do cliente');
    await this.find(id, user);
    await transaction(this.pool, async (client) => {
      await openRequest(client, id);
      await addMessage(client, id, user, false, body.body);
    });
    return detail(this.pool, await this.find(id, user));
  }

  @Post(':id/close')
  @HttpCode(200)
  async close(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    const { user } = request;
    refuseSupport(user, 'encerrar o pedido no lugar do cliente');
    await this.find(id, user);
    await transaction(this.pool, (client) => close(client, id, user));
    return detail(this.pool, await this.find(id, user));
  }

  private mine(user: AuthPrincipal): [string, unknown[]] {
    requireRole(user, FARM_STAFF);
    // A plataforma atende; quem pede é cliente.
    if (user.organizationType === 'FOUNDATION') {
      throw new ForbiddenException({ code: 'ERR-AUTH-403', message: 'pedido de ajuda é do cliente' });
    }
    const all = !!user.support || user.roles.some((role) => role === 'ADMO' || role === 'PROD');
    return all
      ? ['h.organization_id = $1', [user.organizationId]]
      : ['h.organization_id = $1 AND h.opened_by = $2', [user.organizationId, user.actorId]];
  }

  private async find(id: string, user: AuthPrincipal) {
    const [where, args] = this.mine(user);
    const { rows } = await this.pool.query(
      `${REQUESTS} WHERE ${where} AND h.id = $${args.length + 1}`, [...args, id]);
    if (!rows[0]) throw new NotFoundException('pedido não encontrado');
    return rows[0];
  }
}

/** O lado da plataforma: lê o que o cliente escreveu para ela, e responde. */
@Controller('platform/help-requests')
@RequirePermission('platform.manage')
export class PlatformHelpController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async list() {
    const { rows } = await this.pool.query(`${REQUESTS} ${ORDER}`);
    return { data: rows };
  }

  /** Para o número do menu: abertos em que o cliente falou por último. Só a contagem. */
  @Get('count')
  async count() {
    const { rows } = await this.pool.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM core.help_request h
        WHERE h.closed_at IS NULL AND NOT (SELECT m.from_platform FROM core.help_message m
               WHERE m.request_id = h.id ORDER BY m.seq DESC LIMIT 1)`);
    return { data: rows[0] };
  }

  @Get(':id')
  async read(@Param('id', new ParseUUIDPipe()) id: string) {
    return detail(this.pool, await this.find(id));
  }

  @Post(':id/messages')
  async reply(
    @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ReplyDto, @Req() request: Scoped,
  ) {
    await this.find(id);
    await transaction(this.pool, async (client) => {
      await openRequest(client, id);
      await addMessage(client, id, request.user, true, body.body);
    });
    return detail(this.pool, await this.find(id));
  }

  @Post(':id/close')
  @HttpCode(200)
  async close(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    await this.find(id);
    await transaction(this.pool, (client) => close(client, id, request.user));
    return detail(this.pool, await this.find(id));
  }

  private async find(id: string) {
    const { rows } = await this.pool.query(`${REQUESTS} WHERE h.id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('pedido não encontrado');
    return rows[0];
  }
}
