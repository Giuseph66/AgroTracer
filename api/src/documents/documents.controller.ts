import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { createHash } from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { documentInFarms, newestOf, versionsOf } from '../auth/farm-scope';
import { FARM_STAFF, onlyDrives, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { EventType } from '../events/event.dto';
import { eventBlocked, planRefusal } from '../plans/plan';
import { departed } from '../shipments/folder';
import { Invoice, isXml, readInvoice } from './nfe';

type Scoped = { user: AuthPrincipal };

const CLASSES = [
  'GTA', 'HEALTH_CERTIFICATE', 'EXAM_REPORT', 'PRESCRIPTION', 'INVOICE',
  'PHOTO', 'LICENSE', 'SLAUGHTER_REPORT', 'OTHER',
];
const WRITERS = ['OPER', 'PROD', 'TECN', 'VETE', 'FRIG', 'ADMO'];
const SUBJECTS = ['ANIMAL', 'SHIPMENT', 'PROPERTY'];

/** Texto do endereço: sem espaço nas pontas, e vazio é o mesmo que não mandar. */
const Trimmed = () => Transform(({ value }) =>
  typeof value === 'string' ? value.trim() || undefined : value);
// O Postgres recusa o caractere nulo: sem isto, "%00" virava erro 500.
const NoControl = (field: string) =>
  Matches(/^[^\p{Cc}]*$/u, { message: `${field} tem caractere inválido` });

class UploadQuery {
  @IsIn(CLASSES, { message: 'escolha o tipo do documento' })
  documentClass: string;

  @Trimmed()
  @IsString({ message: 'escreva o nome do documento' })
  @MinLength(2, { message: 'o nome do documento precisa de pelo menos 2 letras' })
  @MaxLength(120, { message: 'o nome do documento passa de 120 letras' })
  @NoControl('o nome do documento')
  title: string;

  @IsOptional()
  @IsString({ message: 'nome do arquivo inválido' })
  @MaxLength(400, { message: 'o nome do arquivo é grande demais' })
  fileName?: string;

  @Trimmed()
  @IsOptional()
  @IsString({ message: 'número inválido' })
  @MaxLength(60, { message: 'o número passa de 60 letras' })
  @NoControl('o número')
  number?: string;

  @Trimmed()
  @IsOptional()
  @IsString({ message: 'emissor inválido' })
  @MaxLength(120, { message: 'quem emitiu passa de 120 letras' })
  @NoControl('quem emitiu')
  issuer?: string;

  @Trimmed()
  @IsOptional()
  @Matches(/^(19|20)\d{2}-\d{2}-\d{2}$/, { message: 'data de emissão inválida' })
  issuedOn?: string;

  @Trimmed()
  @IsOptional()
  @Matches(/^(19|20)\d{2}-\d{2}-\d{2}$/, { message: 'data de validade inválida' })
  validUntil?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'documento anterior inválido' })
  previousVersionId?: string;

  /** Viagem a que o arquivo vai ser preso: na estrada, o plano não barra. */
  @IsOptional()
  @IsUUID(undefined, { message: 'viagem inválida' })
  shipmentId?: string;
}

class ListQuery {
  @IsOptional()
  @IsIn(SUBJECTS, { message: 'tipo de vínculo desconhecido' })
  subjectType?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'vínculo inválido' })
  subjectId?: string;
}

/** O tipo sai dos primeiros bytes; o nome e o cabeçalho quem manda é o cliente. */
function detect(bytes: Buffer): { mime: string; extensions: string[] } | undefined {
  const starts = (hex: string, at = 0) =>
    bytes.subarray(at, at + hex.length / 2).toString('hex') === hex;
  if (starts('255044462d')) return { mime: 'application/pdf', extensions: ['pdf'] };
  if (starts('ffd8ff')) return { mime: 'image/jpeg', extensions: ['jpg', 'jpeg'] };
  if (starts('89504e470d0a1a0a')) return { mime: 'image/png', extensions: ['png'] };
  if (starts('52494646') && starts('57454250', 8)) return { mime: 'image/webp', extensions: ['webp'] };
  if (isXml(bytes)) return { mime: 'application/xml', extensions: ['xml'] };
  return undefined;
}

/** Só o nome, sem caminho nem caractere de controle, com a extensão do tipo real. */
function cleanName(raw: string | undefined, extensions: string[]): string {
  const base = (raw ?? '').split(/[/\\]/).pop()!
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '').replace(/^[.\s]+|[.\s]+$/g, '');
  const dot = base.lastIndexOf('.');
  const extension = base.slice(dot + 1).toLowerCase();
  const known = dot > 0 && extensions.includes(extension);
  // Por caractere, para o corte não partir um emoji ao meio.
  const stem = [...(known ? base.slice(0, dot) : base)].slice(0, 120).join('') || 'documento';
  return `${stem}.${known ? extension : extensions[0]}`;
}

const isDay = (value: string) =>
  new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value) === true;

/** $1 = organização. Nunca seleciona o conteúdo do arquivo. */
const DOCUMENTS = `
  SELECT d.id, d.document_class AS "documentClass", d.title, d.file_name AS "fileName",
         d.mime_type AS "mimeType", d.size_bytes AS "sizeBytes", d.sha256, d.number, d.issuer,
         to_char(d.issued_on, 'YYYY-MM-DD') AS "issuedOn",
         to_char(d.valid_until, 'YYYY-MM-DD') AS "validUntil",
         d.previous_version_id AS "previousVersionId", d.extracted,
         EXISTS (SELECT 1 FROM core.document n WHERE n.previous_version_id = d.id) AS replaced,
         u.name AS "createdByName", d.created_at AS "createdAt",
         COALESCE((
           SELECT json_agg(json_build_object(
                    'subjectType', l.subject_type, 'subjectId', l.subject_id,
                    'label', CASE l.subject_type
                      WHEN 'ANIMAL' THEN COALESCE(
                        (SELECT 'Brinco ' || i.visual_tag_number FROM core.animal_identifier i
                          WHERE i.animal_id = l.subject_id AND i.active AND i.identifier_type = 'VISUAL'),
                        (SELECT 'Animal ' || a.official_animal_id FROM core.animal a
                          WHERE a.id = l.subject_id),
                        'Animal sem brinco')
                      WHEN 'SHIPMENT' THEN COALESCE(
                        (SELECT 'Embarque para ' || COALESCE(p.name, partner.name, 'destino não informado')
                           FROM core.shipment s
                           LEFT JOIN core.property p ON p.id = s.destination_property_id
                           LEFT JOIN core.partner partner ON partner.id = s.destination_partner_id
                          WHERE s.id = l.subject_id),
                        'Embarque')
                      ELSE COALESCE(
                        (SELECT p.name FROM core.property p WHERE p.id = l.subject_id), 'Fazenda')
                    END) ORDER BY l.occurred_at)
             FROM (SELECT subject_type, subject_id, min(occurred_at) AS occurred_at
                     FROM read_model.document_link
                    WHERE document_id IN ${versionsOf('d.id')}
                    GROUP BY subject_type, subject_id) l
         ), '[]'::json) AS links
    FROM core.document d
    JOIN core.app_user u ON u.id = d.created_by
   WHERE d.organization_id = $1`;

type Reply = {
  headers: (values: Record<string, string>) => Reply;
  send: (body: Buffer) => void;
};

/** Arquivos da organização. Prender um deles a algo é fato: DOCUMENT_ATTACHED. */
@Controller('documents')
export class DocumentsController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Post()
  async store(@Query() query: UploadQuery, @Req() request: Scoped & { body?: unknown }) {
    const { user } = request;
    requireRole(user, WRITERS);
    const blocked = await eventBlocked(this.pool, user.plan, user.organizationId,
      EventType.DOCUMENT_ATTACHED, { shipmentId: query.shipmentId });
    if (blocked) throw new ForbiddenException(planRefusal(blocked, user.plan));
    const bytes = request.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new BadRequestException('o arquivo chegou vazio; escolha o arquivo de novo');
    }
    const type = detect(bytes);
    if (!type) {
      throw new UnsupportedMediaTypeException('só dá para guardar PDF, foto (JPG, PNG ou WebP) ou o XML da nota fiscal');
    }
    const { validUntil, previousVersionId } = query;
    let invoice: Invoice | undefined;
    if (type.mime === 'application/xml') {
      if (query.documentClass !== 'INVOICE') {
        throw new BadRequestException('XML só é aceito como nota fiscal; escolha o tipo Nota fiscal');
      }
      invoice = readInvoice(bytes);
    }
    // O que está escrito na nota vale mais que o campo deixado em branco.
    const number = query.number ?? invoice?.number;
    const issuedOn = query.issuedOn ?? invoice?.issuedOn;
    // O arquivo da nota costuma ter a chave como nome, e a chave pode trazer o CPF
    // de quem emitiu: no título, ele iria parar na auditoria.
    const title = query.documentClass === 'INVOICE' && /\d{11}/.test(query.title)
      ? ['Nota fiscal', number].filter(Boolean).join(' ') : query.title;
    if ((issuedOn && !isDay(issuedOn)) || (validUntil && !isDay(validUntil))) {
      throw new BadRequestException('essa data não existe no calendário');
    }
    if (issuedOn && validUntil && validUntil < issuedOn) {
      throw new BadRequestException('a validade é anterior à data de emissão');
    }
    if (previousVersionId) {
      const previous = await this.pool.query(
        `SELECT EXISTS (SELECT 1 FROM core.document n WHERE n.previous_version_id = d.id) AS replaced
           FROM core.document d WHERE d.id = $1 AND d.organization_id = $2
            AND ${documentInFarms('$3', '$4')}`,
        [previousVersionId, user.organizationId, user.propertyIds, user.actorId]);
      if (!previous.rows[0]) throw new NotFoundException('documento anterior não encontrado');
      if (previous.rows[0].replaced) throw alreadyReplaced();
    }

    const id = uuidv7();
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO core.document
           (id, organization_id, document_class, title, file_name, mime_type, size_bytes,
            sha256, number, issuer, issued_on, valid_until, previous_version_id, created_by, extracted)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [id, user.organizationId, query.documentClass, title,
          cleanName(invoice ? `nota-fiscal-${invoice.number}.xml` : query.fileName, type.extensions), type.mime, bytes.length,
          createHash('sha256').update(bytes).digest('hex'), number ?? null,
          query.issuer ?? null, issuedOn ?? null, validUntil ?? null,
          previousVersionId ?? null, user.actorId, invoice ?? null]);
      await client.query(
        'INSERT INTO core.document_content (document_id, content) VALUES ($1, $2)', [id, bytes]);
      await audit(client, user, 'DOCUMENT_STORED', 'DOCUMENT', id,
        { name: title, documentClass: query.documentClass });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      // Dois envios de versão nova ao mesmo tempo: o índice único decide.
      if ((error as { constraint?: string }).constraint === 'document_version_uq') {
        throw alreadyReplaced();
      }
      throw error;
    } finally {
      client.release();
    }
    const stored = await this.pool.query(`${DOCUMENTS} AND d.id = $2`, [user.organizationId, id]);
    return { data: stored.rows[0] };
  }

  @Get()
  async list(@Query() query: ListQuery, @Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    const { subjectType, subjectId } = query;
    if (!subjectType !== !subjectId) {
      throw new BadRequestException('informe o tipo e o item do vínculo juntos');
    }
    const result = await this.pool.query(
      `${DOCUMENTS}
         AND ($2::text IS NULL OR EXISTS (
               SELECT 1 FROM read_model.document_link f
                WHERE f.document_id IN ${versionsOf('d.id')} AND f.subject_type = $2 AND f.subject_id = $3::uuid))
         AND ${documentInFarms('$4', '$5')}
       ORDER BY d.created_at DESC, d.id DESC`,
      [request.user.organizationId, subjectType ?? null, subjectId ?? null,
        request.user.propertyIds, request.user.actorId]);
    return { data: result.rows };
  }

  @Get(':id/content')
  async content(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: Scoped,
    @Res() reply: Reply,
  ) {
    requireRole(request.user, [...FARM_STAFF, 'TRAN']);
    const driver = onlyDrives(request.user) ? request.user.actorId : null;
    // O motorista abre só a guia que está levando, e sempre na versão mais nova:
    // o endereço da antiga, guardado na tela dele, entrega a que vale.
    const found = await this.pool.query(
      `SELECT d.id, d.title, d.file_name, d.mime_type, c.content
         FROM core.document d JOIN core.document_content c ON c.document_id = d.id
        WHERE d.id = CASE WHEN $3::uuid IS NULL THEN $1::uuid ELSE ${newestOf('$1::uuid')} END
          AND d.organization_id = $2
          AND ($3::uuid IS NULL OR EXISTS (
            SELECT 1 FROM read_model.gta_record g
              JOIN core.shipment s ON s.id = g.shipment_id AND ${departed()}
              JOIN core.driver m ON m.id = s.driver_id AND m.active AND m.user_id = $3
             WHERE g.document_id IN ${versionsOf('d.id')} AND g.active))
          AND ($3::uuid IS NOT NULL OR ${documentInFarms('$4', '$5')})`,
      [id, request.user.organizationId, driver, request.user.propertyIds, request.user.actorId]);
    const file = found.rows[0];
    if (!file) throw new NotFoundException('documento não encontrado');
    // Documento é dado sensível: o suporte abre, e fica anotado qual (Doc 7 §3).
    if (request.user.support) {
      await audit(this.pool, request.user, 'DOCUMENT_READ', 'DOCUMENT', file.id, { name: file.title });
    }
    // Cabeçalho só aceita ASCII: vai um nome simples e o nome inteiro pela RFC 5987.
    const plain = file.file_name.normalize('NFD').replace(/\p{M}/gu, '')
      .replace(/[^\x20-\x7e]|["\\]/g, '_');
    const encoded = encodeURIComponent(file.file_name)
      .replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    reply.headers({
      'content-type': file.mime_type,
      'x-content-type-options': 'nosniff',
      'content-disposition': `attachment; filename="${plain}"; filename*=UTF-8''${encoded}`,
      'cache-control': 'private, no-store',
    }).send(file.content);
  }
}

const alreadyReplaced = () => new ConflictException(
  'este documento já tem uma versão nova; envie a partir da mais recente');
