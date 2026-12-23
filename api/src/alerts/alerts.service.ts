import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { farmZone } from '../auth/farm-zone';
import { PG_POOL } from '../database/database.module';
import { Settings, SettingsService } from '../settings/settings.service';
import { Rule, rulesOf, Tone } from './alerts.rules';

/** Aviso da conta inteira no lugar da fazenda (`core.alert_state`). */
export const WHOLE = '00000000-0000-0000-0000-000000000000';

export type Farm = { id: string; name: string; timeZone: string };

export type Found = {
  rule: Rule;
  /** `regra` ou `regra:id`, como o site já conhece. */
  key: string;
  farm: Farm | null;
  tone: Tone;
  title: string;
  detail: string;
  count: number;
  /** O que está neste aviso agora; o que venceu vira outro item. */
  items: string[];
  days: string[];
  examples: { label: string; to: string | null }[];
};

type Row = {
  key: string; id: string | null; name: string | null; n: number; late: number;
  items: string[]; days: string[] | null; examples: { label: string | null; ref: string | null }[];
};

const ORDER: Record<Tone, number> = { urgent: 0, warn: 1, info: 2 };
/** Acima disto a tela já não mostra tudo de uma vez. */
const MAX_FARMS = 30;

@Injectable()
export class AlertsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: SettingsService,
  ) {}

  async rules(user: AuthPrincipal): Promise<Rule[]> {
    return rulesOf(user, await this.settings.get(user.organizationId));
  }

  /** Fazendas cujos avisos a pessoa pode receber. */
  async farms(user: AuthPrincipal): Promise<Farm[]> {
    const { rows } = await this.pool.query<{ id: string; name: string; uf: string | null }>(
      `SELECT id, name, uf FROM core.property
        WHERE organization_id = $1 AND active AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
        ORDER BY name LIMIT ${MAX_FARMS}`,
      [user.organizationId, user.propertyIds]);
    return rows.map((row) => ({ id: row.id, name: row.name, timeZone: farmZone(row.uf ?? undefined) }));
  }

  /** Todas as fazendas da pessoa, com o que é da conta inteira uma vez só. */
  async everywhere(user: AuthPrincipal): Promise<{ farms: Farm[]; found: Found[] }> {
    const settings = await this.settings.get(user.organizationId);
    const rules = rulesOf(user, settings);
    const farms = await this.farms(user);
    const found = await this.compute(user, settings, rules.filter((rule) => rule.wide),
      { id: user.propertyId, name: '', timeZone: user.timeZone }, true);
    for (const farm of farms) {
      found.push(...await this.compute(user, settings, rules.filter((rule) => !rule.wide), farm));
    }
    return { farms, found: sorted(found, rules) };
  }

  /** O que precisa de atenção na fazenda em foco. Tudo contado na hora. */
  async focused(user: AuthPrincipal): Promise<Found[]> {
    const settings = await this.settings.get(user.organizationId);
    const rules = rulesOf(user, settings);
    const farm = { id: user.propertyId, name: user.propertyName, timeZone: user.timeZone };
    return sorted(await this.compute(user, settings, rules, farm), rules);
  }

  private async compute(
    user: AuthPrincipal, settings: Settings, rules: Rule[], farm: Farm, wide = false,
  ): Promise<Found[]> {
    if (rules.length === 0) return [];
    const { rows } = await this.pool.query<Row>(
      `WITH p AS (
         SELECT $1::uuid AS org, $2::uuid AS prop, $3::text AS tz, $4::uuid AS actor, $5::uuid[] AS farms,
                (now() AT TIME ZONE $3::text)::date AS today,
                $6::int AS document_days, $7::int AS gta_days, $8::int AS no_weight_days,
                $9::int AS calving_days, $10::int AS withdrawal_days, $11::int AS silent_days,
                $12::int AS exam_days, $13::numeric AS sale_kg
       ), dose AS (
         SELECT h.animal_id, h.product_ref, max((h.occurred_at AT TIME ZONE p.tz)::date) AS day
           FROM p
           JOIN read_model.animal_state s ON s.current_property_id = p.prop
           JOIN read_model.health_record h ON h.animal_id = s.animal_id
          WHERE h.record_type IN ('VACCINATION', 'TREATMENT')
          GROUP BY h.animal_id, h.product_ref
       )
       ${rules.map((rule) => `SELECT '${rule.key}' AS key, q.id, q.name, count(*)::int AS n,
           count(*) FILTER (WHERE q.late)::int AS late,
           array_agg(q.item || CASE WHEN q.late THEN ':v' ELSE '' END) AS items,
           array_agg(DISTINCT to_char(q.day, 'YYYY-MM-DD')) FILTER (WHERE q.day IS NOT NULL) AS days,
           to_json((array_agg(json_build_object('label', q.label, 'ref', q.ref)
             ORDER BY q.late DESC, q.day DESC NULLS LAST, q.label))[1:5]) AS examples
         FROM (${rule.sql}) AS q(id, name, item, day, late, label, ref) GROUP BY q.id, q.name`)
    .join('\nUNION ALL\n')}`,
      [user.organizationId, farm.id, farm.timeZone, user.actorId, user.propertyIds,
        settings['alerts.documentDays'], settings['alerts.gtaDays'], settings['alerts.noWeightDays'],
        settings['alerts.calvingDays'], settings['alerts.withdrawalDays'], settings['alerts.silentDeviceDays'],
        settings['alerts.examDays'], settings['herd.targetWeightKg']],
    );
    return rows.map((row) => {
      const rule = rules.find((item) => item.key === row.key)!;
      const title = rule.title[row.n === 1 ? 0 : 1];
      return {
        rule,
        key: row.id ? `${row.key}:${row.id}` : row.key,
        farm: wide ? null : farm,
        tone: row.late > 0 ? 'urgent' : rule.tone,
        title: row.name ? `${title}: ${row.name}` : title,
        detail: row.late > 0
          ? `${rule.detail} Já ${row.late === 1 ? 'venceu 1' : `venceram ${row.late}`}.`
          : rule.detail,
        count: row.n,
        items: row.items,
        days: row.days ?? [],
        examples: row.examples.flatMap(({ label, ref }) =>
          label ? [{ label, to: ref && rule.open ? rule.open(ref) : null }] : []),
      };
    });
  }
}

/** Urgente primeiro; no mesmo tom, a ordem das regras. */
function sorted(found: Found[], rules: Rule[]): Found[] {
  const position = (item: Found) => rules.findIndex((rule) => rule.key === item.rule.key);
  return found.sort((a, b) => ORDER[a.tone] - ORDER[b.tone] || position(a) - position(b)
    || a.title.localeCompare(b.title, 'pt-BR'));
}
