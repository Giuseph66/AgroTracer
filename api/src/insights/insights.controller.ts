import { BadRequestException, Controller, ForbiddenException, Get, Inject, Query, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { Area } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { areaHidden, planHides, planRefusal } from '../plans/plan';
import { LEDGER } from '../reports/tables';
import { SettingsService } from '../settings/settings.service';
import { agenda } from './agenda';
import { CALENDAR } from './calendar.sql';
import { females } from './females';

type Scoped = { user: AuthPrincipal };
type Row = Record<string, any>;
/** `from` é o primeiro dia do primeiro mês mostrado; `months` vai dele até hoje. */
type Scope = { user: AuthPrincipal; from: string; today: string; months: string[] };

/** Frigorífico só cuida de embarque e abate: não lê número do rebanho (Doc 7). */
const FARM_READERS = FARM_STAFF.filter((role) => role !== 'FRIG');
const PERIODS = [90, 180, 365];
/** Unidade animal: 450 kg de peso vivo. */
const ANIMAL_UNIT_KG = 450;
const BAND_KG = 50;
const TROUGH_DAYS = 14;
/** Idade máxima em meses de cada fase, a mesma do site (web/src/lib/animals.tsx). */
const PHASES: [string, number | null][] = [['bezerro', 8], ['desmamado', 24], ['jovem', 36], ['adulto', null]];

const ALIVE = "('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')";
const number = (value: unknown) => (value === null || value === undefined ? null : Number(value));

/** O papel próprio pode ter tirado a área da pessoa: o bloco dela não sai. */
export const reads = (user: AuthPrincipal, area: Area): boolean =>
  user.areas[area] !== 'NONE' && !areaHidden(user.plan, area);

@Controller('insights')
export class InsightsController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: SettingsService,
  ) {}

  /** Indicadores da fazenda em foco. `only` traz um bloco só, para o painel. */
  @Get()
  async all(@Req() request: Scoped, @Query('days') rawDays?: string, @Query('only') only?: string) {
    const { user } = request;
    requireRole(user, FARM_READERS);
    // A página inteira é de relatórios; o bloco solto é do painel.
    if (only === undefined && !reads(user, 'REPORTS')) {
      throw new ForbiddenException({ code: 'ERR-AUTH-AREA', message: 'seu papel não inclui esta parte' });
    }
    // Sem relatórios no plano sobra o peso, que é do painel.
    if (only !== 'weight' && planHides(user.plan, 'REPORTS')) {
      throw new ForbiddenException(planRefusal('REPORTS', user.plan));
    }
    const days = rawDays === undefined ? 180 : Number(rawDays);
    if (!PERIODS.includes(days)) throw new BadRequestException('período deve ser 90, 180 ou 365 dias');

    const scope = period(user, days);
    const blocks: Record<string, [Area, () => Promise<unknown>]> = {
      herd: ['HERD', () => this.herd(scope)],
      ages: ['HERD', () => this.ages(scope)],
      weight: ['HERD', () => this.weight(scope)],
      vaccines: ['HEALTH', () => this.vaccines(scope)],
      reproduction: ['REPRODUCTION', () => this.reproduction(scope)],
      paddocks: ['HERD', async () => planHides(user.plan, 'PADDOCKS') ? null : this.paddocks(scope)],
      trough: ['TROUGH', () => this.trough(scope)],
      trips: ['SHIPMENTS', () => this.trips(scope)],
      people: ['HERD', () => this.people(scope)],
    };
    if (only !== undefined && !Object.hasOwn(blocks, String(only))) {
      throw new BadRequestException('indicador desconhecido');
    }
    const wanted = Object.entries(blocks).filter(([name]) => only === undefined || name === only);
    const found = await Promise.all(wanted.map(async ([name, [area, load]]) =>
      [name, reads(user, area) ? await load() : null] as const));
    return { data: { from: scope.from, today: scope.today, months: scope.months, ...Object.fromEntries(found) } };
  }

  /** Tudo que tem data nos próximos 30 dias, numa lista só. O vencido fica em "Precisa de você". */
  @Get('agenda')
  async next(@Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    return { data: await agenda(this.pool, request.user) };
  }

  /** O saldo sai da mesma conta do relatório de movimentação: os dois sempre fecham. */
  private async herd({ user, from, months }: Scope) {
    const { rows } = await this.pool.query(
      `${LEDGER}, moved AS (
         SELECT to_char(m.at AT TIME ZONE $2, 'YYYY-MM') AS month, m.animal_id, m.kind,
                m.place IS NOT DISTINCT FROM $1 AS "in"
           FROM moves m
          WHERE m.at <= now() AND (m.place = $1) IS DISTINCT FROM (m.previous = $1)
            AND (m.place = $1 OR m.previous = $1)
       )
       SELECT CASE WHEN month < $3 THEN NULL ELSE month END AS month, "in", kind,
              CASE WHEN kind = 'DEATH' AND month >= $3 THEN (
                SELECT p.canonical_json->>'causeCategory' FROM core.event e
                  JOIN core.event_payload p ON p.event_id = e.id
                 WHERE e.animal_id = moved.animal_id AND e.event_type = 'DEATH' LIMIT 1) END AS cause,
              count(*)::int AS n
         FROM moved GROUP BY 1, 2, 3, 4`,
      [user.propertyId, user.timeZone, from.slice(0, 7)]);

    const kinds: Record<string, string> = {
      BORN_ON_PROPERTY: 'born', PURCHASED: 'bought', IMPORTED_RECORD: 'registered', DEATH: 'died', SLAUGHTER: 'slaughtered',
    };
    let balance = 0;
    const causes: Record<string, number> = {};
    const byMonth = new Map(months.map((month) => [month, {
      month, born: 0, bought: 0, registered: 0, arrived: 0, died: 0, slaughtered: 0, left: 0, balance: 0,
    } as Row]));
    for (const row of rows as Row[]) {
      const effect = row.in ? row.n : -row.n;
      if (row.month === null) { balance += effect; continue; }
      const month = byMonth.get(row.month)!;
      month[kinds[row.kind] ?? (row.in ? 'arrived' : 'left')] += row.n;
      month.balance += effect;
      if (row.kind === 'DEATH') causes[row.cause ?? 'UNKNOWN'] = (causes[row.cause ?? 'UNKNOWN'] ?? 0) + row.n;
    }
    const opening = balance;
    for (const month of byMonth.values()) { balance += month.balance; month.balance = balance; }
    return {
      opening,
      closing: balance,
      months: [...byMonth.values()],
      deathCauses: Object.entries(causes).map(([cause, count]) => ({ cause, count })).sort((a, b) => b.count - a.count),
    };
  }

  private async ages({ user, today }: Scope) {
    const { rows } = await this.pool.query(
      `SELECT a.sex, CASE WHEN a.birth_date IS NULL THEN -1
                          ELSE floor(($2::date - a.birth_date) / 30.44)::int END AS months, count(*)::int AS n
         FROM read_model.animal_state s JOIN core.animal a ON a.id = s.animal_id
        WHERE s.current_property_id = $1 AND s.lifecycle_status IN ${ALIVE}
        GROUP BY 1, 2`,
      [user.propertyId, today]);
    const phases = PHASES.map(([id]) => ({ id, F: 0, M: 0 }));
    let unknown = 0;
    for (const row of rows as { sex: 'F' | 'M'; months: number; n: number }[]) {
      if (row.months < 0) unknown += row.n;
      else phases[PHASES.findIndex(([, upTo]) => upTo === null || row.months <= upTo)]![row.sex] += row.n;
    }
    return { total: rows.reduce((sum, row) => sum + row.n, 0), unknown, phases };
  }

  private async weight({ user, from, today, months }: Scope) {
    const { organizationId, propertyId, timeZone } = user;
    const mine = `
      SELECT w.animal_id, w.weight_kg, w.occurred_at, (w.occurred_at AT TIME ZONE $3)::date AS day
        FROM read_model.weight_record w JOIN core.event e ON e.id = w.event_id
       WHERE w.valid
         AND e.organization_id = $1 AND e.property_id = $2`;
    const [monthly, lots, bands, settings] = await Promise.all([
      // Cada pesagem contra a anterior do mesmo animal, no mês da mais nova. O
      // dia pesa na conta: duas pesagens coladas não puxam a média.
      this.pool.query(
        `WITH pair AS (
           SELECT w.*, lag(day) OVER a AS "dayBefore", lag(weight_kg) OVER a AS "kgBefore"
             FROM (${mine}) w WINDOW a AS (PARTITION BY animal_id ORDER BY occurred_at)
         )
         SELECT to_char(date_trunc('month', day::timestamp), 'YYYY-MM') AS month, count(DISTINCT animal_id)::int AS weighed,
                round(avg(weight_kg), 1) AS average,
                count(DISTINCT animal_id) FILTER (WHERE day > "dayBefore")::int AS compared,
                round(sum(weight_kg - "kgBefore") FILTER (WHERE day > "dayBefore")
                  / sum(day - "dayBefore") FILTER (WHERE day > "dayBefore"), 3) AS gain,
                to_char(max(day), 'YYYY-MM-DD') AS last
           FROM pair GROUP BY date_trunc('month', day::timestamp)`,
        [organizationId, propertyId, timeZone]),
      // Igual ao relatório de ganho por lote: primeiro e último peso no período.
      this.pool.query(
        `WITH w AS (
           ${mine} AND w.occurred_at >= $4::timestamp AT TIME ZONE $3
             AND w.occurred_at < ($5::date + 1)::timestamp AT TIME ZONE $3
         ), per AS (
           SELECT animal_id, (array_agg(weight_kg ORDER BY occurred_at))[1] AS first,
                  (array_agg(weight_kg ORDER BY occurred_at DESC))[1] AS last, max(day) - min(day) AS days
             FROM w GROUP BY animal_id
         )
         SELECT grouping(s.current_herd_lot) = 1 AS total, s.current_herd_lot AS lot,
                count(*)::int AS animals, round(avg((per.last - per.first) / per.days), 3) AS gain
           FROM per LEFT JOIN read_model.animal_state s ON s.animal_id = per.animal_id
          WHERE per.days > 0
          GROUP BY GROUPING SETS ((s.current_herd_lot), ())
          ORDER BY gain DESC`,
        [organizationId, propertyId, timeZone, from, today]),
      this.pool.query(
        `SELECT floor(last_weight_kg / ${BAND_KG})::int * ${BAND_KG} AS "from", count(*)::int AS count
           FROM read_model.animal_state
          WHERE current_property_id = $1 AND lifecycle_status IN ${ALIVE}
          GROUP BY 1 ORDER BY 1`, [propertyId]),
      this.settings.get(organizationId),
    ]);
    const target = settings['herd.targetWeightKg'];
    const ready = target === null ? null : (await this.pool.query(
      `SELECT count(*)::int AS n FROM read_model.animal_state
        WHERE current_property_id = $1 AND lifecycle_status IN ${ALIVE} AND last_weight_kg >= $2`,
      [propertyId, target])).rows[0].n;

    const byMonth = new Map((monthly.rows as Row[]).map((row) => [row.month, row]));
    const total = (lots.rows as Row[]).find((row) => row.total);
    const known = (bands.rows as { from: number | null; count: number }[]).filter((row) => row.from !== null);
    const counted = new Map(known.map((row) => [row.from!, row.count]));
    const weighed = known.reduce((sum, row) => sum + row.count, 0);
    return {
      months: months.map((month) => {
        const row = byMonth.get(month);
        return {
          month, weighed: row?.weighed ?? 0, average: number(row?.average),
          compared: row?.compared ?? 0, gain: number(row?.gain),
        };
      }),
      gain: number(total?.gain),
      compared: total?.animals ?? 0,
      lots: (lots.rows as Row[]).filter((row) => !row.total)
        .map((row) => ({ lot: row.lot, animals: row.animals, gain: Number(row.gain) })),
      total: (bands.rows as Row[]).reduce((sum, row) => sum + row.count, 0),
      weighed,
      bandKg: BAND_KG,
      // Faixa vazia no meio aparece: buraco na distribuição também é informação.
      bands: known.length === 0 ? [] : Array.from(
        { length: (known.at(-1)!.from! - known[0]!.from!) / BAND_KG + 1 },
        (_, index) => ({ from: known[0]!.from! + index * BAND_KG, count: counted.get(known[0]!.from! + index * BAND_KG) ?? 0 })),
      target,
      ready,
      lastOn: (monthly.rows as Row[]).reduce<string | null>((last, row) => (!last || row.last > last ? row.last : last), null),
    };
  }

  private async vaccines({ user }: Scope) {
    const params = [user.organizationId, user.propertyId, user.timeZone];
    const { rows } = await this.pool.query(
      `${CALENDAR}, animal AS (
         SELECT animal_id, bool_or(status = 'LATE') AS late,
                -- sem nascimento numa das regras não dá para dizer que está tudo em dia
                bool_or(status = 'UNKNOWN') AND NOT bool_or(status = 'LATE') AS unknown
           FROM judged GROUP BY animal_id
       ), per AS (
         SELECT protocol_id, count(*) FILTER (WHERE status = 'OK')::int AS ok,
                count(*) FILTER (WHERE status = 'SOON')::int AS soon,
                count(*) FILTER (WHERE status = 'LATE')::int AS late,
                count(*) FILTER (WHERE status = 'UNKNOWN')::int AS unknown
           FROM judged GROUP BY protocol_id
       )
       SELECT (SELECT json_build_object('animals', count(*), 'late', count(*) FILTER (WHERE late),
                 'unknown', count(*) FILTER (WHERE unknown)) FROM animal) AS totals,
              COALESCE((SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'ok', COALESCE(per.ok, 0),
                 'soon', COALESCE(per.soon, 0), 'late', COALESCE(per.late, 0), 'unknown', COALESCE(per.unknown, 0))
                 ORDER BY r.name) FROM rule r LEFT JOIN per ON per.protocol_id = r.id), '[]') AS rules`,
      params);
    return { ...rows[0].totals, rules: rows[0].rules };
  }

  /** Situação e previsão de cada fêmea vêm da página de Reprodução; aqui só se soma. */
  private async reproduction({ user, today }: Scope) {
    const herd = await females(this.pool, user);
    const situations = { PREGNANT: 0, SERVED: 0, OPEN: 0, CALVED: 0, NONE: 0 };
    const calvings = new Map(monthsFrom(today.slice(0, 7), 10).map((month) => [month, 0]));
    let overdue = 0;
    let withoutDate = 0;
    let later = 0;
    for (const { situation, due } of herd) {
      situations[situation] += 1;
      if (situation !== 'PREGNANT') continue;
      if (!due) withoutDate += 1;
      else if (due < today) overdue += 1;
      else if (calvings.has(due.slice(0, 7))) calvings.set(due.slice(0, 7), calvings.get(due.slice(0, 7))! + 1);
      else later += 1;
    }
    return {
      females: herd.length, situations, overdue, withoutDate, later,
      calvings: [...calvings].map(([month, count]) => ({ month, count })),
    };
  }

  private async paddocks({ user }: Scope) {
    const { rows } = await this.pool.query(
      `SELECT p.id, p.name, round((ST_Area(p.geom::geography) / 10000.0)::numeric, 2)::float8 AS "areaHa",
              COALESCE(n.animals, 0) AS animals, COALESCE(n.weighed, 0) AS weighed, n.kg::float8 AS kg
         FROM core.paddock p
         LEFT JOIN (
           SELECT current_paddock_id AS id, count(*)::int AS animals, count(last_weight_kg)::int AS weighed,
                  sum(last_weight_kg) AS kg
             FROM read_model.animal_state
            WHERE current_property_id = $1 AND lifecycle_status IN ('ACTIVE', 'QUARANTINED')
            GROUP BY 1
         ) n ON n.id = p.id
        WHERE p.property_id = $1 AND p.active ORDER BY p.name`, [user.propertyId]);
    const { rows: loose } = await this.pool.query(
      `SELECT count(*)::int AS n FROM read_model.animal_state
        WHERE current_property_id = $1 AND lifecycle_status IN ('ACTIVE', 'QUARANTINED')
          AND current_paddock_id IS NULL`, [user.propertyId]);
    return {
      withoutPaddock: loose[0].n,
      paddocks: rows.map(({ kg, ...row }) => ({
        ...row,
        perHa: row.areaHa > 0 ? row.animals / row.areaHa : null,
        // Soma pela metade diria que o pasto está mais folgado do que está.
        unitsPerHa: row.areaHa > 0 && row.animals > 0 && row.weighed === row.animals
          ? kg / ANIMAL_UNIT_KG / row.areaHa : null,
      })),
    };
  }

  /** Últimos dias, leitura por leitura: a escala é de cada fazenda, então média não diria nada. */
  private async trough({ user, today }: Scope) {
    const days = Array.from({ length: TROUGH_DAYS }, (_, index) => shift(today, index - TROUGH_DAYS + 1));
    const [{ rows }, last] = await Promise.all([
      this.pool.query(
        `SELECT t.paddock_id AS "paddockId", p.name, to_char(t.occurred_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day,
                t.score::float8 AS score, t.meaning, t.moment
           FROM read_model.trough_reading t JOIN core.paddock p ON p.id = t.paddock_id
          WHERE t.property_id = $1 AND t.occurred_at >= $3::timestamp AT TIME ZONE $2
          ORDER BY p.name, t.occurred_at`, [user.propertyId, user.timeZone, days[0]]),
      this.pool.query(
        `SELECT to_char(max(occurred_at) AT TIME ZONE $2, 'YYYY-MM-DD') AS day
           FROM read_model.trough_reading WHERE property_id = $1`, [user.propertyId, user.timeZone]),
    ]);
    const paddocks = new Map<string, { id: string; name: string; readings: Row[] }>();
    for (const { paddockId, name, ...reading } of rows) {
      if (!paddocks.has(paddockId)) paddocks.set(paddockId, { id: paddockId, name, readings: [] });
      paddocks.get(paddockId)!.readings.push(reading);
    }
    return { days, paddocks: [...paddocks.values()], lastOn: last.rows[0].day };
  }

  private async trips({ user, from, months }: Scope) {
    const { rows } = await this.pool.query(
      `SELECT to_char(s.dispatched_at AT TIME ZONE $2, 'YYYY-MM') AS month,
              count(*) FILTER (WHERE s.origin_property_id = $1)::int AS out,
              count(*) FILTER (WHERE s.origin_property_id <> $1)::int AS in,
              sum(n.animals)::int AS animals, count(s.received_at)::int AS finished,
              sum(extract(epoch FROM s.received_at - s.dispatched_at) / 3600)::float8 AS hours,
              to_char(max(s.dispatched_at) AT TIME ZONE $2, 'YYYY-MM-DD') AS last
         FROM core.shipment s
         CROSS JOIN LATERAL (SELECT count(*) AS animals FROM core.shipment_animal sa
                              WHERE sa.shipment_id = s.id AND sa.discrepancy IS DISTINCT FROM 'EXCESS') n
        WHERE (s.origin_property_id = $1 OR s.destination_property_id = $1)
          AND s.status NOT IN ('DRAFT', 'CANCELLED') AND s.dispatched_at IS NOT NULL
        GROUP BY 1`, [user.propertyId, user.timeZone]);
    const byMonth = new Map((rows as Row[]).map((row) => [row.month, row]));
    const inside = (rows as Row[]).filter((row) => row.month >= from.slice(0, 7));
    const sum = (key: string) => inside.reduce((total, row) => total + (row[key] ?? 0), 0);
    const finished = sum('finished');
    return {
      trips: sum('out') + sum('in'), animals: sum('animals'), finished,
      averageHours: finished ? sum('hours') / finished : null,
      lastOn: (rows as Row[]).reduce<string | null>((last, row) => (!last || row.last > last ? row.last : last), null),
      months: months.map((month) => {
        const row = byMonth.get(month);
        return {
          month, out: row?.out ?? 0, in: row?.in ?? 0, animals: row?.animals ?? 0,
          averageHours: row?.finished ? row.hours / row.finished : null,
        };
      }),
    };
  }

  private async people({ user, from }: Scope) {
    const { rows } = await this.pool.query(
      `SELECT u.id, u.name, n.count, to_char(n.last AT TIME ZONE $3, 'YYYY-MM-DD') AS "lastOn"
         FROM (SELECT actor_id, count(*)::int AS count, max(occurred_at) AS last
                 FROM core.event
                WHERE organization_id = $1 AND property_id = $2
                  AND occurred_at >= $4::timestamp AT TIME ZONE $3
                GROUP BY actor_id) n
         JOIN core.app_user u ON u.id = n.actor_id
        ORDER BY n.count DESC, u.name`,
      [user.organizationId, user.propertyId, user.timeZone, from]);
    return rows;
  }
}

const shift = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function monthsFrom(first: string, count: number): string[] {
  const [year, month] = first.split('-').map(Number);
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(year!, month! - 1 + index, 1)).toISOString().slice(0, 7));
}

/** Começa no dia 1º para nenhum mês aparecer pela metade no começo do gráfico. */
function period(user: AuthPrincipal, days: number): Scope {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: user.timeZone }).format(new Date());
  const first = shift(today, 1 - days).slice(0, 7);
  const [year, month] = today.split('-').map(Number);
  const [firstYear, firstMonth] = first.split('-').map(Number);
  return {
    user, today, from: `${first}-01`,
    months: monthsFrom(first, (year! - firstYear!) * 12 + month! - firstMonth! + 1),
  };
}
