import {
  BadRequestException, Controller, Delete, Get, Inject, PayloadTooLargeException, Post, Req,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Pool, PoolClient } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { embedImage, NotPrintable } from '../shipments/pdf/images';
import { Pdf } from '../shipments/pdf/writer';

type Scoped = { user: AuthPrincipal; body?: unknown };

/** O mesmo teto da tabela. */
export const MAX_LOGO_BYTES = 300 * 1024;
const MAX_SIDE = 1600;

/** Nome do cliente como sai no papel, e o logotipo quando houver. */
export async function brandOf(db: Pool | PoolClient, organizationId: string) {
  const { rows } = await db.query<{ name: string; mime: string | null; content: Buffer | null }>(
    `SELECT COALESCE(o.trade_name, o.legal_name) AS name, l.mime_type AS mime, l.content
       FROM core.organization o
       LEFT JOIN core.organization_logo l ON l.organization_id = o.id
      WHERE o.id = $1`, [organizationId]);
  return rows[0]!;
}

/**
 * O tipo sai do conteúdo, nunca do nome: só PNG e JPEG (nada de SVG, que leva
 * código). Passa pelo mesmo leitor do PDF, para não aceitar uma imagem que
 * depois não entra na pasta do embarque.
 */
export async function logoType(bytes: Buffer): Promise<string> {
  const starts = (hex: string) => bytes.subarray(0, hex.length / 2).toString('hex') === hex;
  const mime = starts('89504e470d0a1a0a') ? 'image/png' : starts('ffd8ff') ? 'image/jpeg' : undefined;
  if (!mime) throw new UnsupportedMediaTypeException('o logotipo precisa ser uma imagem PNG ou JPG');
  try {
    const { width, height } = await embedImage(new Pdf(), mime, bytes);
    if (width > MAX_SIDE || height > MAX_SIDE) {
      throw new BadRequestException(`a imagem passa de ${MAX_SIDE} pontos de lado; salve em tamanho menor`);
    }
  } catch (error) {
    if (error instanceof NotPrintable) throw new BadRequestException(`não deu para usar: ${error.message}`);
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('não deu para ler a imagem; salve de novo como PNG ou JPG');
  }
  return mime;
}

@Controller('organization/logo')
export class LogoController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Para o cabeçalho dos impressos: vale para qualquer pessoa da conta. */
  @Get()
  async read(@Req() request: Scoped) {
    const { name, mime, content } = await brandOf(this.pool, request.user.organizationId);
    return { data: { name, logo: content ? `data:${mime};base64,${content.toString('base64')}` : null } };
  }

  @Post()
  async store(@Req() request: Scoped) {
    const { user, body: bytes } = request;
    requireRole(user, ['ADMO', 'ADMP']);
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new BadRequestException('o arquivo chegou vazio; escolha a imagem de novo');
    }
    if (bytes.length > MAX_LOGO_BYTES) {
      throw new PayloadTooLargeException('o logotipo passa de 300 KB; salve em tamanho menor');
    }
    const mime = await logoType(bytes);
    await this.pool.query(
      `INSERT INTO core.organization_logo (organization_id, mime_type, content, updated_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (organization_id) DO UPDATE
         SET mime_type = $2, content = $3, updated_by = $4, updated_at = now()`,
      [user.organizationId, mime, bytes, user.actorId]);
    await audit(this.pool, user, 'LOGO_CHANGED', 'ORGANIZATION', user.organizationId);
    return this.read(request);
  }

  @Delete()
  async remove(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, ['ADMO', 'ADMP']);
    const { rowCount } = await this.pool.query(
      'DELETE FROM core.organization_logo WHERE organization_id = $1', [user.organizationId]);
    if (rowCount) await audit(this.pool, user, 'LOGO_REMOVED', 'ORGANIZATION', user.organizationId);
    return this.read(request);
  }
}
