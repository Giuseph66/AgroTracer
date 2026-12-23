import {
  ConflictException, Controller, Get, Header, Inject, NotFoundException, Param, Req, StreamableFile,
} from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, refuseSupport, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { brandOf } from '../organization/logo';
import { buildFolder, FolderFile } from './folder-pdf';
import { FOLDER_DOCUMENTS } from './folder';
import { shipmentIdPipe } from './shipments.controller';
import { ShipmentsService } from './shipments.service';

type Scoped = { user: AuthPrincipal };

/** Soma dos arquivos que o servidor abre de uma vez para montar o papel. */
const MAX_TOTAL_BYTES = 48 * 1024 * 1024;

/** O papel que vai com o motorista: capa, relação dos animais, guia, nota e o resto. */
@Controller('shipments/:shipmentId')
export class FolderController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly shipments: ShipmentsService,
  ) {}

  @Get('folder.pdf')
  @Header('cache-control', 'private, no-store')
  async pdf(@Param('shipmentId', shipmentIdPipe) id: string, @Req() request: Scoped) {
    const { pdf } = await this.build(request.user, id);
    return new StreamableFile(pdf, {
      type: 'application/pdf', disposition: 'inline; filename="pasta-do-embarque.pdf"',
    });
  }

  /** O que entrou no PDF e o que precisa ser impresso à parte, com o motivo. */
  @Get('folder')
  async contents(@Param('shipmentId', shipmentIdPipe) id: string, @Req() request: Scoped) {
    const { files, pages } = await this.build(request.user, id);
    return { data: { pages, files } };
  }

  private async build(user: AuthPrincipal, id: string) {
    requireRole(user, FARM_STAFF);
    refuseSupport(user, 'imprimir a pasta do embarque');
    const shipment = await this.shipments.detail(user, id);
    // Nota e motorista são da origem: o destino recebe o papel da mão de quem dirige.
    if (shipment.originPropertyId !== user.propertyId) throw new NotFoundException('embarque não encontrado');
    if (shipment.status === 'CANCELLED') throw new ConflictException('este embarque foi cancelado; não há o que imprimir');
    if (shipment.status === 'DRAFT' && !shipment.steps.find((step) => step.key === 'LOADED')?.done) {
      throw new ConflictException(
        'confira o carregamento antes de imprimir: se um animal ficar para trás, o papel teria que ser refeito');
    }
    // A origem é a fazenda em foco, conferida acima: a marca é a de quem embarca.
    return buildFolder(shipment, user, await this.files(id, shipment.gta?.documentId ?? null),
      await brandOf(this.pool, user.organizationId));
  }

  private async files(id: string, guide: string | null): Promise<FolderFile[]> {
    const { rows } = await this.pool.query<Omit<FolderFile, 'read' | 'refused'> & { size: number }>(
      `WITH RECURSIVE guide AS (
         -- a guia em uso, na versão mais nova do arquivo
         SELECT d.id FROM core.document d WHERE d.id = $2
         UNION SELECT n.id FROM guide g JOIN core.document n ON n.previous_version_id = g.id
       )
       SELECT f.id AS "documentId", f.document_class AS "documentClass", f.title, f.mime_type AS "mimeType",
              f.size_bytes AS size, f.id IN (SELECT id FROM guide) AS "currentGuide"
         FROM core.shipment s CROSS JOIN LATERAL ${FOLDER_DOCUMENTS} f WHERE s.id = $1
       UNION
       SELECT d.id, d.document_class, d.title, d.mime_type, d.size_bytes, true
         FROM guide g JOIN core.document d ON d.id = g.id
        WHERE NOT EXISTS (SELECT 1 FROM core.document n WHERE n.previous_version_id = d.id)`, [id, guide]);
    const rank = (file: typeof rows[number]) => file.currentGuide ? 0
      : ['GTA', 'INVOICE'].includes(file.documentClass) ? 1 : 2;
    let total = 0;
    return rows.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, 'pt-BR'))
      .map(({ size, ...file }) => {
        total += size;
        return {
          ...file,
          refused: file.documentClass === 'GTA' && !file.currentGuide && guide
            ? 'é de uma guia que foi trocada; não vale para esta viagem'
            : total > MAX_TOTAL_BYTES ? 'os arquivos juntos ficaram grandes demais' : null,
          read: async () => (await this.pool.query(
            'SELECT content FROM core.document_content WHERE document_id = $1', [file.documentId])).rows[0].content,
        };
      });
  }
}
