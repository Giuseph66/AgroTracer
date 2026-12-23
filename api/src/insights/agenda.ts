import { Pool } from 'pg';

import { Area } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { documentInFarms } from '../auth/farm-scope';
import { planHides, Resource, stateOf } from '../plans/plan';
import { CALENDAR } from './calendar.sql';
import { females } from './females';
import { reads } from './insights.controller';

export const AGENDA_DAYS = 30;

type Kind = 'draft' | 'arriving' | 'delivering' | 'gta' | 'document' | 'driver' | 'vehicle' | 'rntrc'
  | 'calving' | 'withdrawal' | 'vaccine';
export type AgendaItem = {
  day: string;
  kind: Kind;
  /** De quem ou do que se trata: destino, documento, pessoa, vacina. */
  name: string | null;
  /** Animais, quando a linha junta vários; nulo quando é uma coisa só. */
  count: number | null;
  to: string;
};

/** $1 organização, $2 fazenda, $3 fuso, $4 fazendas da pessoa, $5 pessoa. */
type Source = { kind: Kind; area: Area; farmOnly?: boolean; to: string; sql: string };

const DAY = (column: string) => `(${column} AT TIME ZONE $3)::date`;
const SHIPMENT = `core.shipment s
  LEFT JOIN core.property o ON o.id = s.origin_property_id
  LEFT JOIN core.property d ON d.id = s.destination_property_id
  LEFT JOIN core.partner p ON p.id = s.destination_partner_id`;
const HEADS = '(SELECT count(*)::int FROM core.shipment_animal sa WHERE sa.shipment_id = s.id)';

const SOURCES: Source[] = [
  {
    // Pasta em preparo é plano de quem manda: o destino ainda não sabe dela.
    kind: 'draft', area: 'SHIPMENTS', to: '/embarques',
    sql: `SELECT ${DAY('s.expected_arrival')} AS day, COALESCE(d.name, p.name) AS name, ${HEADS} AS count
            FROM ${SHIPMENT} WHERE s.origin_property_id = $2 AND s.status = 'DRAFT'`,
  },
  {
    kind: 'arriving', area: 'SHIPMENTS', to: '/viagens',
    sql: `SELECT ${DAY('s.expected_arrival')}, o.name, ${HEADS}
            FROM ${SHIPMENT} WHERE s.destination_property_id = $2 AND s.status = 'DISPATCHED'`,
  },
  {
    kind: 'delivering', area: 'SHIPMENTS', to: '/viagens',
    sql: `SELECT ${DAY('s.expected_arrival')}, COALESCE(d.name, p.name), ${HEADS}
            FROM ${SHIPMENT} WHERE s.origin_property_id = $2 AND s.status = 'DISPATCHED'
             AND s.destination_property_id IS DISTINCT FROM $2`,
  },
  {
    kind: 'gta', area: 'SHIPMENTS', to: '/gta',
    sql: `SELECT g.valid_until, g.number || ' ' || g.uf, NULL::int
            FROM core.shipment s JOIN read_model.gta_record g ON g.shipment_id = s.id AND g.active
           WHERE (s.status = 'DISPATCHED' AND $2 IN (s.origin_property_id, s.destination_property_id))
              OR (s.status = 'DRAFT' AND s.origin_property_id = $2)`,
  },
  {
    // Versão substituída não conta; a GTA tem linha própria.
    kind: 'document', area: 'DOCUMENTS', farmOnly: true, to: '/documentos',
    sql: `SELECT d.valid_until, d.title, NULL::int FROM core.document d
           WHERE d.organization_id = $1 AND d.document_class <> 'GTA' AND ${documentInFarms('$4', '$5')}
             AND NOT EXISTS (SELECT 1 FROM core.document n WHERE n.previous_version_id = d.id)`,
  },
  {
    kind: 'driver', area: 'SHIPMENTS', farmOnly: true, to: '/frota?aba=motoristas',
    sql: `SELECT license_valid_until, name, NULL::int FROM core.driver WHERE organization_id = $1 AND active`,
  },
  {
    kind: 'vehicle', area: 'SHIPMENTS', farmOnly: true, to: '/frota',
    sql: `SELECT license_valid_until, plate::text, NULL::int FROM core.vehicle WHERE organization_id = $1 AND active`,
  },
  {
    kind: 'rntrc', area: 'REGISTRY', farmOnly: true, to: '/parceiros',
    sql: `SELECT rntrc_valid_until, name, NULL::int FROM core.partner WHERE organization_id = $1 AND active`,
  },
  {
    kind: 'withdrawal', area: 'HEALTH', farmOnly: true, to: '/rebanho?situacao=carencia',
    sql: `SELECT ${DAY('withdrawal_until')}, NULL, count(*)::int FROM read_model.animal_state
           WHERE current_property_id = $2 AND lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')
             AND withdrawal_until > now() GROUP BY 1`,
  },
  {
    // Atrasada fica em "Precisa de você": aqui todas cairiam no dia de hoje.
    kind: 'vaccine', area: 'HEALTH', farmOnly: true, to: '/calendario',
    sql: `SELECT due, name, count(*)::int FROM (${CALENDAR} SELECT * FROM judged WHERE status = 'SOON') v
           GROUP BY protocol_id, name, due`,
  },
];

/** O que o plano cala: plano de fazer some com "só consulta"; o que está em andamento, só escondido. */
const BY_PLAN: Partial<Record<Kind, [Resource, 'HIDE' | 'NOT_USE']>> = {
  draft: ['SHIPMENTS', 'NOT_USE'], arriving: ['SHIPMENTS', 'HIDE'], delivering: ['SHIPMENTS', 'HIDE'],
  gta: ['FLEET', 'HIDE'], document: ['DOCUMENTS', 'NOT_USE'], driver: ['FLEET', 'NOT_USE'],
  vehicle: ['FLEET', 'NOT_USE'], rntrc: ['FLEET', 'NOT_USE'], vaccine: ['HEALTH', 'NOT_USE'],
};

const silenced = (user: AuthPrincipal, kind: Kind) => {
  const [resource, when] = BY_PLAN[kind] ?? [];
  return !!resource && (when === 'HIDE' ? planHides(user.plan, resource) : stateOf(user.plan, resource) !== 'USE');
};

export async function agenda(pool: Pool, user: AuthPrincipal): Promise<{ until: string; days: number; items: AgendaItem[] }> {
  // Frigorífico só acompanha o que é de embarque.
  const farm = user.roles.some((role) => !['FRIG', 'TRAN', 'PUBL'].includes(role));
  const sources = SOURCES.filter((source) =>
    (farm || !source.farmOnly) && reads(user, source.area) && !silenced(user, source.kind));
  const [{ rows }, calvings] = await Promise.all([
    pool.query<{ day: string; kind: Kind; name: string | null; count: number | null; today: string }>(
      `WITH me AS (SELECT $1::uuid, $2::uuid, $3::text, $4::uuid[], $5::uuid)
       SELECT to_char(q.day, 'YYYY-MM-DD') AS day, q.kind, q.name, q.count
         FROM (${sources.map(({ kind, sql }) => `SELECT '${kind}' AS kind, k.* FROM (${sql}) AS k(day, name, count)`)
    .join('\nUNION ALL\n')}) q
        WHERE q.day BETWEEN (now() AT TIME ZONE $3)::date AND (now() AT TIME ZONE $3)::date + ${AGENDA_DAYS}`,
      [user.organizationId, user.propertyId, user.timeZone, user.propertyIds, user.actorId]),
    farm && reads(user, 'REPRODUCTION') ? females(pool, user) : [],
  ]);

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: user.timeZone }).format(new Date());
  const until = new Date(Date.parse(`${today}T00:00:00Z`) + AGENDA_DAYS * 86_400_000).toISOString().slice(0, 10);
  const births = new Map<string, number>();
  for (const { situation, due } of calvings) {
    if (situation === 'PREGNANT' && due && due >= today && due <= until) births.set(due, (births.get(due) ?? 0) + 1);
  }
  const items: AgendaItem[] = [
    ...rows.map((row) => ({ ...row, to: SOURCES.find((source) => source.kind === row.kind)!.to })),
    ...[...births].map(([day, count]) => ({ day, kind: 'calving' as const, name: null, count, to: '/reproducao' })),
  ];
  const order = SOURCES.map((source) => source.kind as string);
  items.sort((a, b) => a.day.localeCompare(b.day) || order.indexOf(a.kind) - order.indexOf(b.kind)
    || (a.name ?? '').localeCompare(b.name ?? '', 'pt-BR'));
  return { until, days: AGENDA_DAYS, items };
}
