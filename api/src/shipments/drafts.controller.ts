import {
  BadRequestException, Body, ConflictException, Controller, Delete, HttpCode, Inject, NotFoundException, Param, Patch, Post, Req,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsIn, IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength,
} from 'class-validator';
import { Pool, PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { refuseSupport, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { SHIPMENT_PURPOSES } from '../events/operation-rules';
import { shipmentIdPipe } from './shipments.controller';
import { ShipmentsService } from './shipments.service';

type Scoped = { user: AuthPrincipal };

/** Os mesmos que registram a saída (Doc 7 §3). */
const WRITERS = ['OPER', 'PROD', 'TECN'];

/** `null` limpa o campo; ausente deixa como está. */
class DraftDto {
  @IsOptional() @IsUUID(undefined, { message: 'fazenda de destino inválida' })
  destinationPropertyId?: string | null;

  @IsOptional() @IsUUID(undefined, { message: 'parceiro de destino inválido' })
  destinationPartnerId?: string | null;

  @IsOptional() @IsIn(SHIPMENT_PURPOSES, { message: 'finalidade desconhecida' })
  purpose?: string | null;

  @IsOptional() @IsUUID(undefined, { message: 'transportadora inválida' })
  carrierPartnerId?: string | null;

  @IsOptional() @IsUUID(undefined, { message: 'veículo inválido' })
  vehicleId?: string | null;

  /** Caminhão fora do cadastro. */
  @IsOptional() @Matches(/^[A-Z]{3}\d[A-Z0-9]\d{2}$/, { message: 'placa inválida. Use ABC1234 ou ABC1D23' })
  vehiclePlate?: string | null;

  @IsOptional() @IsUUID(undefined, { message: 'motorista inválido' })
  driverId?: string | null;

  @IsOptional() @IsISO8601({ strict: true }, { message: 'previsão de chegada inválida' })
  @Matches(/^20\d{2}-\d{2}-\d{2}(T.{1,24})?$/, { message: 'previsão de chegada inválida' })
  expectedArrival?: string | null;

  @Transform(({ value }) => typeof value === 'string' ? value.replace(/\0/g, '').trim() || null : value)
  @IsOptional() @IsString({ message: 'observação da rota inválida' })
  @MaxLength(300, { message: 'a observação da rota passa de 300 letras' })
  routeNote?: string | null;

  @IsOptional() @IsArray({ message: 'lista de animais inválida' })
  @ArrayMaxSize(5000, { message: 'são animais demais para um embarque' })
  @IsUUID(undefined, { each: true, message: 'animal inválido na lista' })
  animalIds?: string[];
}

class NewDraftDto extends DraftDto {
  /** Criado no navegador: repetir o pedido não abre duas pastas. */
  @IsOptional() @IsUUID(7, { message: 'identificador de embarque inválido' })
  id?: string;
}

const COLUMNS = {
  purpose: 'purpose', carrierPartnerId: 'carrier_partner_id', driverId: 'driver_id',
  expectedArrival: 'expected_arrival', routeNote: 'route_note',
} as const;

/**
 * Pasta do embarque: plano que se edita e se joga fora. Não é fato de domínio;
 * o fato nasce na saída, pelo pipeline de eventos (AGENTS §3.1).
 */
@Controller('shipments/drafts')
export class DraftsController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly shipments: ShipmentsService,
  ) {}

  @Post()
  async create(@Body() body: NewDraftDto, @Req() request: Scoped) {
    const user = this.writer(request);
    const id = body.id ?? uuidv7();
    await this.inTransaction(async (client) => {
      const { rowCount } = await client.query(
        `INSERT INTO core.shipment (id, origin_property_id, status, created_by, updated_at)
         VALUES ($1, $2, 'DRAFT', $3, now()) ON CONFLICT (id) DO NOTHING`,
        [id, user.propertyId, user.actorId]);
      if (!rowCount) {
        // Repetição do mesmo pedido devolve a pasta; número de outro embarque, não.
        const { rows } = await client.query(
          `SELECT 1 FROM core.shipment WHERE id = $1 AND origin_property_id = $2 AND status = 'DRAFT'`,
          [id, user.propertyId]);
        if (!rows.length) throw new ConflictException('este embarque já existe; comece outra pasta');
        return;
      }
      await this.apply(client, user, id, body);
      await audit(client, user, 'SHIPMENT_DRAFT_CREATED', 'SHIPMENT', id);
    });
    return { data: await this.shipments.detail(user, id) };
  }

  @Patch(':shipmentId')
  async update(
    @Param('shipmentId', shipmentIdPipe) id: string, @Body() body: DraftDto, @Req() request: Scoped,
  ) {
    const user = this.writer(request);
    await this.inTransaction(async (client) => {
      await this.lock(client, user, id);
      await this.apply(client, user, id, body);
    });
    return { data: await this.shipments.detail(user, id) };
  }

  /** Descartar libera a guia e não mexe nos animais: eles nunca saíram. */
  @Delete(':shipmentId')
  @HttpCode(200)
  async discard(@Param('shipmentId', shipmentIdPipe) id: string, @Req() request: Scoped) {
    const user = this.writer(request);
    await this.inTransaction(async (client) => {
      await this.lock(client, user, id);
      await client.query(
        `UPDATE core.shipment SET status = 'CANCELLED', cancelled_at = now(), updated_at = now(),
                cancel_reason = 'Pasta descartada antes de sair' WHERE id = $1`, [id]);
      await client.query('UPDATE read_model.gta_record SET active = false WHERE shipment_id = $1', [id]);
      await audit(client, user, 'SHIPMENT_DRAFT_DISCARDED', 'SHIPMENT', id);
    });
    return { data: await this.shipments.detail(user, id) };
  }

  private writer({ user }: Scoped) {
    requireRole(user, WRITERS);
    refuseSupport(user, 'montar embarque');
    return user;
  }

  private async lock(client: PoolClient, user: AuthPrincipal, id: string) {
    const { rows } = await client.query(
      `SELECT status FROM core.shipment WHERE id = $1 AND origin_property_id = $2 FOR UPDATE`,
      [id, user.propertyId]);
    if (!rows[0]) throw new NotFoundException('embarque não encontrado');
    if (rows[0].status !== 'DRAFT') {
      throw new ConflictException('este embarque não está mais em preparo; abra de novo para ver como ficou');
    }
  }

  private async apply(client: PoolClient, user: AuthPrincipal, id: string, body: DraftDto) {
    const set: Record<string, unknown> = {};
    for (const [field, column] of Object.entries(COLUMNS)) {
      const value = body[field as keyof typeof COLUMNS];
      if (value !== undefined) set[column] = value;
    }

    // Um destino só: escolher um tira o outro.
    const { destinationPropertyId: farm, destinationPartnerId: partner } = body;
    if (farm && partner) throw new BadRequestException('escolha um destino: uma fazenda do sistema ou um parceiro');
    if (farm !== undefined || partner) set.destination_property_id = farm ?? null;
    if (partner !== undefined || farm) set.destination_partner_id = partner ?? null;
    if (farm) {
      const { rowCount } = await client.query(
        `SELECT 1 FROM core.property p JOIN core.organization o ON o.id = p.organization_id
          WHERE p.id = $1 AND p.active AND o.status = 'ACTIVE'`, [farm]);
      if (!rowCount) throw new BadRequestException('fazenda de destino inválida');
    }

    const registered = async (table: 'partner' | 'vehicle' | 'driver', key: string | null | undefined, name: string) => {
      if (!key) return undefined;
      const { rows } = await client.query(
        `SELECT * FROM core.${table} WHERE id = $1 AND organization_id = $2 AND active`, [key, user.organizationId]);
      if (!rows[0]) throw new BadRequestException(`${name} não está no cadastro desta organização`);
      return rows[0];
    };
    await registered('partner', partner, 'o parceiro');
    await registered('partner', body.carrierPartnerId, 'a transportadora');
    await registered('driver', body.driverId, 'o motorista');
    const vehicle = await registered('vehicle', body.vehicleId, 'o veículo');
    // A placa acompanha o veículo; digitada, vale a de um caminhão de fora.
    if (body.vehicleId !== undefined || body.vehiclePlate !== undefined) {
      set.vehicle_id = vehicle?.id ?? null;
      set.vehicle_plate = vehicle?.plate ?? body.vehiclePlate ?? null;
    }

    if (body.animalIds) await this.setAnimals(client, user, id, [...new Set(body.animalIds.map((key) => key.toLowerCase()))]);
    const columns = Object.keys(set);
    await client.query(
      `UPDATE core.shipment SET ${columns.map((column, i) => `${column} = $${i + 2}, `).join('')}updated_at = now()
        WHERE id = $1`, [id, ...Object.values(set)]);
  }

  private async setAnimals(client: PoolClient, user: AuthPrincipal, id: string, animalIds: string[]) {
    const { rows } = await client.query(
      'SELECT animal_id FROM core.shipment_animal WHERE shipment_id = $1', [id]);
    const before = new Set(rows.map((row) => row.animal_id as string));
    const added = animalIds.filter((animal) => !before.has(animal));
    if (!added.length && animalIds.length === before.size) return;
    // Quem já estava e saiu da fazenda não trava as outras mudanças: a etapa avisa.
    const { rows: [here] } = await client.query(
      `SELECT count(*)::int AS n FROM read_model.animal_state
        WHERE animal_id = ANY($1::uuid[]) AND current_property_id = $2
          AND lifecycle_status IN ('ACTIVE', 'QUARANTINED')`, [added, user.propertyId]);
    if (here.n !== added.length) {
      throw new BadRequestException('um dos animais não está nesta fazenda; atualize a lista e escolha de novo');
    }
    await client.query('SELECT core.set_draft_animals($1, $2::uuid[])', [id, animalIds]);
    await client.query('UPDATE core.shipment SET animals_changed_at = now() WHERE id = $1', [id]);
  }

  private async inTransaction(work: (client: PoolClient) => Promise<void>) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await work(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
