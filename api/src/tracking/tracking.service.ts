import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Pool } from 'pg';

import { PG_POOL } from '../database/database.module';

/** Por onde o caminhão passou é dado sensível: não se guarda para sempre. */
export const KEEP_DAYS = 90;

/**
 * Conteúdo do registro `e` para mostrar em lista: a posição de um aviso de
 * viagem encerrada há mais que o prazo não sai (o registro guardado não muda).
 */
export const shownPayload = (e: string, payload: string) =>
  `CASE WHEN ${e}.event_type = 'SHIPMENT_CHECKPOINT' AND EXISTS (SELECT 1 FROM core.shipment old
      WHERE old.id::text = COALESCE(${payload}->>'shipmentId', ${e}.subject_id::text)
        AND COALESCE(old.received_at, old.cancelled_at) < now() - make_interval(days => ${KEEP_DAYS}))
    THEN ${payload} - 'lat' - 'lon' ELSE ${payload} END`;

@Injectable()
export class TrackingService {
  private readonly log = new Logger('Tracking');

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async purge(): Promise<number> {
    // As ocorrências do celular saem junto: contam o mesmo caminho.
    await this.pool.query(
      `DELETE FROM core.shipment_note n USING core.shipment s
        WHERE s.id = n.shipment_id
          AND COALESCE(s.received_at, s.cancelled_at) < now() - make_interval(days => $1)`,
      [KEEP_DAYS]);
    // A posição que foi junto num aviso de viagem some das telas no mesmo prazo.
    // O lugar escrito fica, e o registro original não muda: o código dele o prova.
    await this.pool.query(
      `UPDATE read_model.shipment_checkpoint c SET lat = NULL, lon = NULL FROM core.shipment s
        WHERE s.id = c.shipment_id AND (c.lat IS NOT NULL OR c.lon IS NOT NULL)
          AND COALESCE(s.received_at, s.cancelled_at) < now() - make_interval(days => $1)`,
      [KEEP_DAYS]);
    const { rowCount } = await this.pool.query(
      `DELETE FROM core.shipment_position p USING core.shipment s
        WHERE s.id = p.shipment_id
          AND COALESCE(s.received_at, s.cancelled_at) < now() - make_interval(days => $1)`,
      [KEEP_DAYS]);
    if (rowCount) this.log.log(`${rowCount} posições de viagens antigas apagadas`);
    return rowCount ?? 0;
  }
}
