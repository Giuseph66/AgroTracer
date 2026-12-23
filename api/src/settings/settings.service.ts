import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';

import { PG_POOL } from '../database/database.module';
import { loadPlan, stateOf } from '../plans/plan';

export type TroughGrade = { score: number; label: string; adjustPct: number | null };

export type Settings = {
  'alerts.documentDays': number;
  'alerts.gtaDays': number;
  'alerts.noWeightDays': number;
  'alerts.calvingDays': number;
  'alerts.withdrawalDays': number;
  'alerts.silentDeviceDays': number;
  'alerts.examDays': number;
  /** Em meses: idade a partir da qual se cobra o desmame. */
  'alerts.weaningMonths': number;
  'herd.targetWeightKg': number | null;
  'shipment.requireGta': 'WARN' | 'BLOCK';
  'shipment.requireInvoice': 'OFF' | 'WARN' | 'BLOCK';
  'shipment.requireLoaded': 'WARN' | 'BLOCK';
  'tracking.enabled': boolean;
  'tracking.intervalSeconds': number;
  'trough.scale': TroughGrade[];
};

export const DEFAULT_SETTINGS: Settings = {
  'alerts.documentDays': 30,
  'alerts.gtaDays': 2,
  'alerts.noWeightDays': 60,
  'alerts.calvingDays': 15,
  'alerts.withdrawalDays': 3,
  'alerts.silentDeviceDays': 7,
  'alerts.examDays': 15,
  // A fase "bezerro" do rebanho também vai até os 8 meses.
  'alerts.weaningMonths': 8,
  'herd.targetWeightKg': null,
  'shipment.requireGta': 'WARN',
  'shipment.requireInvoice': 'WARN',
  'shipment.requireLoaded': 'WARN',
  'tracking.enabled': true,
  'tracking.intervalSeconds': 30,
  // Escala e mudança do trato: tabela Elanco (2013), a usada em confinamento no Brasil.
  'trough.scale': [
    { score: 0, label: 'Cocho lambido', adjustPct: 5 },
    { score: 0.5, label: 'Limpo, menos de 2% de sobra', adjustPct: 0 },
    { score: 1, label: 'Perto de 10% de sobra', adjustPct: 0 },
    { score: 2, label: 'Perto de 20% de sobra', adjustPct: -20 },
    { score: 3, label: 'Metade ou mais de sobra', adjustPct: null },
  ],
};

/** Regras que cada organização ajusta; o que ela não mudou vale o padrão. */
@Injectable()
export class SettingsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async get(organizationId: string, db: Pool | PoolClient = this.pool): Promise<Settings> {
    const { rows } = await db.query(
      'SELECT key, value FROM core.organization_setting WHERE organization_id = $1', [organizationId]);
    const saved = Object.fromEntries(rows.filter((row) => row.key in DEFAULT_SETTINGS)
      .map((row) => [row.key, row.value]));
    const settings = { ...DEFAULT_SETTINGS, ...saved };
    // Exigir o que o plano não deixa fazer travaria toda saída (Doc 26).
    const plan = await loadPlan(db, organizationId);
    if (stateOf(plan, 'FLEET') !== 'USE') settings['shipment.requireGta'] = 'WARN';
    if (stateOf(plan, 'DOCUMENTS') !== 'USE') settings['shipment.requireInvoice'] = 'OFF';
    return settings;
  }
}
