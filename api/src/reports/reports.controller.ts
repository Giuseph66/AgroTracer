import {
  Controller, Get, Inject, NotFoundException, Param, ParseUUIDPipe, Query, Req, StreamableFile,
  ForbiddenException,
} from '@nestjs/common';
import { Pool } from 'pg';

import { ApiKeyReadable } from '../auth/api-key';
import { networkInfo, networkKind } from '../anchor/anchor.network';
import { simulatedTxSql } from '../anchor/fabric.gateway';
import { Area, rolesIn } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { farmZone } from '../auth/farm-zone';
import { RequirePermission } from '../auth/permission.decorator';
import { refuseSupport } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { hiddenFor, planHides, planRefusal, Resource } from '../plans/plan';
import { actorName } from '../events/events.repository';
import { breedLabel, day, decimal, eventLabel, moment, sexLabel, statusLabel } from './labels';
import { Column, csvFile, Period, TABLES } from './tables';

@Controller('reports')
@RequirePermission('reports.export')
export class ReportsController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Relatório para a tela: `stock`, `movements`, `gain`, `health`, `withdrawal`, `brucellosis`, `packer`, `identification`. */
  @Get('tables/:report')
  @ApiKeyReadable()
  async table(
    @Param('report') report: string,
    @Query() query: Period,
    @Req() request: { user: AuthPrincipal },
  ) {
    return { data: await this.build(report, query, request.user) };
  }

  @Get('sheets/:report')
  async sheet(
    @Param('report') report: string,
    @Query() query: Period,
    @Req() request: { user: AuthPrincipal },
  ) {
    refuseSupport(request.user, 'baixar planilha');
    const table = await this.build(report, query, request.user);
    return csv(csvFile(table.columns, table.rows));
  }

  private build(report: string, query: Period, user: AuthPrincipal) {
    const make = Object.hasOwn(TABLES, report) ? TABLES[report] : undefined;
    if (!make) throw new NotFoundException('relatório não existe');
    if (report === 'health' || report === 'brucellosis') {
      if (planHides(user.plan, 'HEALTH')) throw new ForbiddenException(planRefusal('HEALTH', user.plan));
      requireArea(user, 'HEALTH');
    } else {
      // Os demais são do rebanho.
      requireArea(user, 'HERD');
      // A folha de um embarque também mostra a guia e os documentos dele.
      if (query.shipment) {
        if (planHides(user.plan, 'SHIPMENTS')) throw new ForbiddenException(planRefusal('SHIPMENTS', user.plan));
        requireArea(user, 'SHIPMENTS');
      }
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: user.timeZone }).format(new Date());
    return make(this.pool, { user, today, hidden: hiddenParts(user) }, query);
  }

  @Get('animals.csv')
  async animalsCsv(
    @Query('propertyId') propertyId: string | undefined,
    @Req() request: { user?: AuthPrincipal },
  ) {
    if (request.user) {
      refuseSupport(request.user, 'baixar planilha');
      requireArea(request.user, 'HERD');
    }
    const hidden = request.user && hiddenParts(request.user);
    const scopedProperty = request.user?.propertyId ?? propertyId ?? null;
    const { rows } = await this.pool.query(
      `SELECT visual.visual_tag_number AS visual,
              rfid.rfid_code AS rfid,
              a.official_animal_id AS official,
              a.sex, a.breed_code AS breed,
              s.lifecycle_status AS status,
              s.current_herd_lot AS lot,
              p.name AS paddock,
              s.last_weight_kg AS weight_kg,
              s.gmd_kg_day AS gmd_kg_day,
              s.withdrawal_until AS withdrawal_until
         FROM core.animal a
         JOIN read_model.animal_state s ON s.animal_id = a.id
         LEFT JOIN core.paddock p ON p.id = s.current_paddock_id
         LEFT JOIN core.animal_identifier visual
           ON visual.animal_id = a.id AND visual.active
          AND visual.identifier_type = 'VISUAL'
         LEFT JOIN core.animal_identifier rfid
           ON rfid.animal_id = a.id AND rfid.active
          AND rfid.identifier_type = 'RFID'
        WHERE $1::uuid IS NULL OR s.current_property_id = $1
        ORDER BY visual.visual_tag_number, a.id`,
      [scopedProperty],
    );
    // Planilha para abrir no Excel daqui: ponto e vírgula, vírgula decimal e
    // BOM para os acentos.
    const zone = request.user?.timeZone ?? farmZone(null);
    const columns: [string, (row: Record<string, unknown>) => unknown, Column['kind']?][] = [
      ['Brinco', (row) => row.visual, 'code'],
      ['Chip', (row) => row.rfid, 'code'],
      ['Número oficial', (row) => row.official, 'code'],
      ['Sexo', (row) => sexLabel(row.sex)],
      ['Raça', (row) => breedLabel(row.breed)],
      ['Situação', (row) => statusLabel(row.status)],
      ['Lote', (row) => row.lot],
      ['Pasto', (row) => row.paddock],
      ['Peso (kg)', (row) => decimal(row.weight_kg, 1)],
      ['Ganho por dia (kg)', (row) => decimal(row.gmd_kg_day, 2)],
      ['Carência até', (row) => day(row.withdrawal_until, zone)],
    ];
    const shown = columns.filter(([label]) =>
      !(hidden?.lots && label === 'Lote') && !(hidden?.paddocks && label === 'Pasto'));
    return csv(csvFile(
      shown.map(([label, , kind]) => ({ label, kind })),
      rows.map((row) => shown.map(([, read]) => read(row))),
    ));
  }

  @Get('animals/:animalId.json')
  async animalDossier(
    @Param('animalId', new ParseUUIDPipe()) animalId: string,
    @Req() request: { user?: AuthPrincipal },
  ) {
    return this.dossier(animalId, request.user!);
  }

  @Get('animals/:animalId.pdf')
  async animalDossierPdf(
    @Param('animalId', new ParseUUIDPipe()) animalId: string,
    @Req() request: { user?: AuthPrincipal },
  ) {
    const dossier = await this.dossier(animalId, request.user!);
    const animal = dossier.animal as Record<string, unknown>;
    const or = (value: string, empty = 'não informado') => value || empty;
    const lot = hiddenParts(request.user!).lots ? '' : `    Lote: ${animal.lot ?? 'sem lote'}`;
    const zone = request.user?.timeZone ?? farmZone(null);
    const lines = [
      'SOBERANO: DOSSIÊ DO ANIMAL',
      `Gerado em ${moment(dossier.generatedAt, zone)} (horário da fazenda)`,
      '',
      `Brinco: ${or(String(animal.visual ?? ''))}`,
      `Chip: ${or(String(animal.rfid ?? ''))}`,
      `Número oficial: ${or(String(animal.official ?? ''))}`,
      `Sexo: ${or(sexLabel(animal.sex))}    Raça: ${or(breedLabel(animal.breed), 'não informada')}`,
      `Situação: ${or(statusLabel(animal.status))}${lot}`,
      `Peso: ${animal.weightKg === null ? 'sem pesagem' : `${decimal(animal.weightKg, 1)} kg`}    ` +
        `Ganho por dia: ${animal.gmdKgDay === null ? 'não calculado' : `${decimal(animal.gmdKgDay, 2)} kg`}`,
      `Carência até: ${or(day(animal.withdrawalUntil, zone), 'sem carência')}`,
      '',
      'HISTÓRICO E PROVA DE CADA REGISTRO',
      ...(networkWarning(dossier.network) ? [networkWarning(dossier.network)] : []),
      ...(dossier.events as Array<Record<string, unknown>>).flatMap((event) => [
        '',
        `${moment(event.occurredAt, zone)}  ${eventLabel(event.eventType)}${event.corrected ? ' (corrigido depois)' : ''}, por ${event.actorName}`,
        `Código do registro: ${event.payloadHash}`,
        proofLine(event, dossier.network),
      ]),
    ];
    return new StreamableFile(buildPdf(lines), {
      type: 'application/pdf', disposition: 'attachment; filename="soberano-dossie.pdf"',
    });
  }

  private async dossier(animalId: string, user: AuthPrincipal) {
    refuseSupport(user, 'baixar dossiê');
    requireArea(user, 'HERD');
    const animal = await this.pool.query(
      `SELECT visual.visual_tag_number AS visual,
              rfid.rfid_code AS rfid,
              a.official_animal_id AS official,
              a.sex, a.breed_code AS breed,
              s.lifecycle_status AS status,
              s.current_herd_lot AS lot,
              s.last_weight_kg AS "weightKg",
              s.gmd_kg_day AS "gmdKgDay",
              s.withdrawal_until AS "withdrawalUntil"
         FROM core.animal a
         JOIN read_model.animal_state s ON s.animal_id = a.id
         LEFT JOIN core.animal_identifier visual
           ON visual.animal_id = a.id AND visual.active AND visual.identifier_type = 'VISUAL'
         LEFT JOIN core.animal_identifier rfid
           ON rfid.animal_id = a.id AND rfid.active AND rfid.identifier_type = 'RFID'
        WHERE a.id = $1
          AND s.current_property_id = $2
        LIMIT 1`,
      [animalId, user.propertyId],
    );
    if (animal.rows.length === 0) throw new NotFoundException('animal não encontrado nesta fazenda');

    const events = await this.pool.query(
      `SELECT e.id AS "eventId", e.event_type AS "eventType",
              e.occurred_at AS "occurredAt", e.recorded_at AS "recordedAt",
              e.payload_hash AS "payloadHash", e.sync_status AS "syncStatus",
              e.corrected, ${actorName('$2')} AS "actorName",
              a.tx_id AS "txId", a.block_number AS "blockNumber",
              a.status AS "proofStatus", a.endorsing_orgs AS "endorsingOrgs",
              ${simulatedTxSql('a')} AS simulated,
              p.canonical_json AS payload
         FROM core.event e
         JOIN core.app_user u ON u.id = e.actor_id
         JOIN core.organization o ON o.id = e.organization_id
         LEFT JOIN core.event_payload p ON p.event_id = e.id
         LEFT JOIN LATERAL (
           SELECT * FROM core.blockchain_anchor b
            WHERE b.subject_id = e.id AND b.subject_type = 'EVENT'
            ORDER BY b.created_at DESC LIMIT 1) a ON true
        WHERE e.animal_id = $1
          -- o que a pessoa não vê na ficha também não sai no dossiê
          AND NOT (e.event_type = ANY($3::text[]))
        ORDER BY e.occurred_at ASC
        LIMIT 500`,
      [animalId, user.organizationId, hiddenFor(user)],
    );
    return {
      generatedAt: new Date().toISOString(),
      animalId,
      animal: hiddenParts(user).lots ? { ...animal.rows[0], lot: undefined } : animal.rows[0],
      // Quem lê o arquivo precisa saber se a rede é de verdade.
      network: networkInfo(),
      events: events.rows.map(({ endorsingOrgs, ...event }) => ({ ...event, network: networkKind(endorsingOrgs) })),
    };
  }
}

/** O que a rede desta instalação não é; vazio quando os códigos valem. */
function networkWarning({ mode, laboratory }: ReturnType<typeof networkInfo>): string {
  if (mode === 'simulated') return 'Atenção: a rede aqui é simulada. Envios feitos nela não valem como prova.';
  return laboratory ? 'Atenção: a rede aqui é de teste. O que passa por ela não vale como prova para terceiros.' : '';
}

/** Envio simulado nunca sai como prova (mesma regra da tela Blockchain). */
function proofLine(event: Record<string, unknown>, { mode, laboratory }: ReturnType<typeof networkInfo>): string {
  if (event.proofStatus === 'FAILED') return 'Prova na rede: o envio falhou';
  if (event.proofStatus !== 'CONFIRMED') return 'Prova na rede: ainda não confirmada';
  if (event.simulated) return `Só em simulação, sem prova. Número do envio: ${event.txId}`;
  // A mesma regra da tela: prova só com rede de verdade e endossada pelas organizações atuais.
  if (mode !== 'real' || event.network !== 'CURRENT_FABRIC') return `Confirmado em outra rede: ${event.txId}`;
  return `${laboratory ? 'Prova na rede de teste' : 'Prova na rede'}: ${event.txId}`;
}

/** A parte não aparece para esta pessoa: pelo plano ou pelo papel. */
const unseen = (user: AuthPrincipal, area: Area, resource?: Resource) =>
  planHides(user.plan, resource) || rolesIn(user.grants, area, 'READ').length === 0;

function requireArea(user: AuthPrincipal, area: Area) {
  if (rolesIn(user.grants, area, 'READ').length === 0) {
    throw new ForbiddenException({ code: 'ERR-AUTH-AREA', message: 'seu papel não inclui esta parte' });
  }
}

const hiddenParts = (user: AuthPrincipal) => ({
  health: unseen(user, 'HEALTH', 'HEALTH'),
  shipments: unseen(user, 'SHIPMENTS', 'SHIPMENTS'),
  slaughter: unseen(user, 'SLAUGHTER', 'SLAUGHTER'),
  lots: planHides(user.plan, 'LOTS'),
  paddocks: planHides(user.plan, 'PADDOCKS'),
});

/** O tipo vai junto do arquivo: posto na rota, a recusa sairia como erro 500. */
const csv = (text: string) =>
  new StreamableFile(Buffer.from(text, 'utf8'), { type: 'text/csv; charset=utf-8' });

const PDF_LINES_PER_PAGE = 53;
const PDF_CHARS_PER_LINE = 112;

function buildPdf(lines: string[]): Buffer {
  const wrapped = lines.flatMap((line) =>
    line.match(new RegExp(`.{1,${PDF_CHARS_PER_LINE}}`, 'g')) ?? ['']);
  const pages: string[][] = [];
  for (let at = 0; at < wrapped.length; at += PDF_LINES_PER_PAGE) {
    pages.push(wrapped.slice(at, at + PDF_LINES_PER_PAGE));
  }
  // Objetos 1–3 são fixos; cada página ocupa dois a partir do 4.
  const pageRef = (index: number) => 4 + index * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${pageRef(index)} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ...pages.flatMap((page, index) => {
      const text = page.map((line) => `(${pdfText(line)}) Tj 0 -14 Td`).join('\n');
      const stream = `BT\n/F1 9 Tf\n40 800 Td\n${text}\nET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageRef(index) + 1} 0 R >>`,
        `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
      ];
    }),
  ];
  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(Buffer.byteLength(chunks.join(''), 'latin1'));
    chunks.push(`${index + 1} 0 obj\n${objects[index]}\nendobj\n`);
  }
  const xrefOffset = Buffer.byteLength(chunks.join(''), 'latin1');
  chunks.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (let index = 1; index < offsets.length; index++) {
    chunks.push(`${String(offsets[index]).padStart(10, '0')} 00000 n \n`);
  }
  chunks.push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  return Buffer.from(chunks.join(''), 'latin1');
}

function pdfText(value: string): string {
  return value
    .normalize('NFC')
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}
