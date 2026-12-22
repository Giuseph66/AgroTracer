import { Controller, Get, HttpException, Inject, Ip, NotFoundException, Param } from '@nestjs/common';
import { Pool } from 'pg';

import { Public } from '../auth/public.decorator';
import { simulatedTxSql } from '../anchor/fabric.gateway';
import { PG_POOL } from '../database/database.module';

/** Alfabeto e tamanho de `publicCode` (R39). Fora disso nem chega ao banco. */
const CODE = /^[2-9A-HJ-NP-Z]{16}$/;
const WINDOW_MS = 60_000;
// Folgado: atrás do túnel, muita gente pode chegar com o mesmo IP.
const MAX_PER_IP = 120;

/** Página do QR da carne: qualquer pessoa lê, então só sai o que pode ser público. */
@Controller('public')
export class PublicLotController {
  private calls = new Map<string, number>();
  private since = Date.now();

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Public()
  @Get('cut-lots/:code')
  async cutLot(@Param('code') raw: string, @Ip() ip: string) {
    this.limit(ip);
    const code = raw.toUpperCase();
    const lot = CODE.test(code) ? (await this.pool.query(
      `SELECT l.id, l.event_id AS "eventId", l.cut_name AS "cutName",
              to_char(l.packaging_date, 'YYYY-MM-DD') AS "packagingDate",
              to_char(l.expiry_date, 'YYYY-MM-DD') AS "expiryDate",
              -- nunca a razão social: pode ser nome de pessoa
              COALESCE(p.name, o.trade_name) AS "plantName"
         FROM read_model.cut_lot l
         JOIN core.organization o ON o.id = l.organization_id
         LEFT JOIN core.property p ON p.id = l.property_id
        WHERE l.public_code = $1`, [code])).rows[0] : undefined;
    if (!lot) throw new NotFoundException('lote não encontrado');

    // Origem é a fazenda de onde o animal saiu; sem viagem, onde foi cadastrado.
    const { rows: animals } = await this.pool.query(
      `SELECT a.id, a.breed_code AS breed,
              (extract(year FROM age(killed.day, a.birth_date)) * 12
                + extract(month FROM age(killed.day, a.birth_date)))::int AS months,
              COALESCE(sent.municipality, born.municipality) AS municipality,
              COALESCE(sent.uf, born.uf) AS uf
         FROM read_model.cut_lot_carcass cc
         JOIN read_model.carcass c ON c.id = cc.carcass_id
         JOIN core.animal a ON a.id = c.animal_id
         LEFT JOIN LATERAL (
           SELECT e.occurred_at::date AS day FROM core.event e
            WHERE e.animal_id = a.id AND e.event_type = 'SLAUGHTER'
            ORDER BY e.occurred_at DESC LIMIT 1) killed ON true
         LEFT JOIN LATERAL (
           SELECT p.municipality, p.uf FROM core.shipment_animal sa
             JOIN core.shipment s ON s.id = sa.shipment_id
             JOIN core.property p ON p.id = s.origin_property_id
            WHERE sa.animal_id = a.id AND sa.received AND sa.discrepancy IS DISTINCT FROM 'EXCESS'
            ORDER BY s.received_at DESC LIMIT 1) sent ON true
         LEFT JOIN LATERAL (
           SELECT p.municipality, p.uf FROM core.event e
             JOIN core.property p ON p.id = e.property_id
            WHERE (e.animal_id = a.id OR e.subject_id = a.id) AND e.event_type = 'REGISTER_ANIMAL' LIMIT 1) born ON true
        WHERE cc.cut_lot_id = $1`, [lot.id]);

    const { rows: [proof] } = await this.pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM core.blockchain_anchor b
                 WHERE b.subject_type = 'EVENT' AND b.subject_id = e.id AND b.status = 'CONFIRMED'
                   AND NOT ${simulatedTxSql('b')}))::int AS confirmed
         FROM core.event e
        WHERE e.animal_id = ANY($1::uuid[]) OR e.id = $2`,
      [animals.map((animal) => animal.id), lot.eventId]);

    const ages = animals.flatMap((animal) => animal.months === null ? [] : [animal.months as number]);
    const places = new Set(animals.flatMap((animal) =>
      animal.municipality && animal.uf ? [`${animal.municipality}, ${animal.uf}`] : []));
    return {
      data: {
        cutName: lot.cutName,
        packagingDate: lot.packagingDate,
        expiryDate: lot.expiryDate,
        plantName: lot.plantName,
        origins: [...places].sort(),
        breeds: [...new Set(animals.flatMap((animal) => animal.breed ? [animal.breed as string] : []))],
        ageMonths: ages.length ? { min: Math.min(...ages), max: Math.max(...ages) } : null,
        animalCount: animals.length,
        proof: proof.confirmed === 0 ? 'NONE' : proof.confirmed === proof.total ? 'ALL' : 'SOME',
      },
    };
  }

  private limit(ip: string) {
    if (Date.now() - this.since > WINDOW_MS) {
      this.calls.clear();
      this.since = Date.now();
    }
    const count = (this.calls.get(ip) ?? 0) + 1;
    this.calls.set(ip, count);
    if (count > MAX_PER_IP) {
      throw new HttpException('muitas consultas; espere um minuto e tente de novo', 429);
    }
  }
}
