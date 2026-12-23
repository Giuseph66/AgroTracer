/**
 * Relatórios em tabela. A mesma consulta alimenta a tela e a planilha, para as
 * duas nunca discordarem: as células já saem escritas em português.
 */
import { BadRequestException } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { breedLabel, decimal, eventLabel, sexLabel, statusLabel } from './labels';

/** `code` é número que identifica (chip, número oficial): a planilha não pode arredondar. */
export type Column = { label: string; kind?: 'number' | 'code' };

export type Table = {
  title: string;
  columns: Column[];
  rows: string[][];
  /** Totais e contas que a tela mostra acima da tabela. */
  summary: { label: string; value: string }[];
  note: string;
};

export type Period = { from?: unknown; to?: unknown; date?: unknown };

type Scope = {
  user: AuthPrincipal;
  today: string;
  /** O que não aparece para esta pessoa (plano ou papel). */
  hidden: { health: boolean; shipments: boolean; slaughter: boolean; lots: boolean; paddocks: boolean };
};

type Row = Record<string, any>;

const OFFICIAL = /^076\d{12}$/;

const br = (day: string | null | undefined) => (day ? day.split('-').reverse().join('/') : '');
const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));

function isDay(value: unknown): value is string {
  return typeof value === 'string' && /^(19|20)\d{2}-\d{2}-\d{2}$/.test(value) &&
    new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value) === true;
}

function day(value: unknown, fallback: string): string {
  if (value === undefined || value === '') return fallback;
  if (!isDay(value)) throw new BadRequestException('data inválida: use o formato AAAA-MM-DD');
  return value;
}

const shift = (from: string, days: number) =>
  new Date(Date.parse(`${from}T00:00:00Z`) + days * 86_400_000).toJSON().slice(0, 10);

/** Sem datas, os últimos 30 dias. */
function period(query: Period, today: string) {
  const to = day(query.to, today);
  const from = day(query.from, shift(to, -29));
  if (from > to) throw new BadRequestException('a data inicial vem depois da data final');
  return { from, to };
}

/** Brinco visual, chip e afins do animal `a`. */
const identifier = (alias: string, type: string, animal = 'a.id') =>
  `LEFT JOIN core.animal_identifier ${alias}
     ON ${alias}.animal_id = ${animal} AND ${alias}.active AND ${alias}.identifier_type = '${type}'`;

// ------------------------------------------------------------ movimentação

/**
 * Onde cada animal passou a estar, e quando: uma linha por mudança. Fazenda
 * nula = saiu (parceiro de fora, morte ou abate). Saldo e movimentação saem
 * daqui, então a conta sempre fecha. $1 = fazenda, $2 = fuso.
 */
export const LEDGER = `
  WITH mine AS (
    -- só quem passou por esta fazenda: registro de outro cliente não entra na conta
    SELECT animal_id FROM core.event WHERE property_id = $1 AND animal_id IS NOT NULL
    UNION SELECT animal_id FROM read_model.animal_state WHERE current_property_id = $1
    UNION SELECT sa.animal_id FROM core.shipment s
            JOIN core.shipment_animal sa ON sa.shipment_id = s.id
           WHERE s.dispatched_at IS NOT NULL AND $1 IN (s.origin_property_id, s.destination_property_id)
  ), raw AS (
    SELECT e.animal_id, e.property_id AS place, a.birth_type AS kind,
           -- Quem nasceu conta desde o nascimento, mesmo anotado depois.
           CASE WHEN a.birth_type = 'BORN_ON_PROPERTY'
                THEN LEAST(e.occurred_at, (a.birth_date + time '00:00') AT TIME ZONE $2)
                ELSE e.occurred_at END AS at,
           0 AS step, NULL::uuid AS other
      FROM core.event e JOIN core.animal a ON a.id = e.animal_id
     WHERE e.event_type = 'REGISTER_ANIMAL' AND e.animal_id IN (SELECT animal_id FROM mine)
    UNION ALL
    -- Carga antiga, direto no banco, sem registro de cadastro: conta desde o
    -- primeiro registro que tiver, na fazenda de onde saiu pela primeira vez.
    SELECT a.id,
           COALESCE((SELECT f.origin_property_id FROM core.shipment f
                       JOIN core.shipment_animal fa ON fa.shipment_id = f.id
                      WHERE fa.animal_id = a.id AND fa.received
                        AND fa.discrepancy IS DISTINCT FROM 'EXCESS'
                      ORDER BY f.received_at LIMIT 1), s.current_property_id),
           'IMPORTED_RECORD',
           LEAST(a.created_at, (SELECT min(e.occurred_at) FROM core.event e WHERE e.animal_id = a.id)),
           0, NULL
      FROM core.animal a JOIN read_model.animal_state s ON s.animal_id = a.id
     WHERE NOT EXISTS (SELECT 1 FROM core.event e
                        WHERE e.animal_id = a.id AND e.event_type = 'REGISTER_ANIMAL')
       AND a.id IN (SELECT animal_id FROM mine)
    UNION ALL
    SELECT e.animal_id, e.property_id, 'ENTRY', e.occurred_at, 1, NULL
      FROM core.event e
     WHERE e.event_type = 'PROPERTY_ENTRY' AND e.animal_id IN (SELECT animal_id FROM mine)
    UNION ALL
    SELECT sa.animal_id, s.destination_property_id, 'SHIPMENT', s.received_at, 1,
           s.id
      FROM core.shipment s JOIN core.shipment_animal sa ON sa.shipment_id = s.id
     WHERE s.received_at IS NOT NULL AND sa.received AND sa.discrepancy IS DISTINCT FROM 'EXCESS'
       AND sa.animal_id IN (SELECT animal_id FROM mine)
    UNION ALL
    SELECT e.animal_id, NULL, e.event_type, e.occurred_at, 2, NULL
      FROM core.event e WHERE e.event_type IN ('DEATH', 'SLAUGHTER')
       AND e.animal_id IN (SELECT animal_id FROM mine)
  ), timed AS (
    -- Cadastro anotado depois de um fato com data antiga (entrega, morte): o
    -- animal já estava ali antes dele, então o cadastro nunca vem por último.
    SELECT animal_id, place, kind, step, other,
           CASE WHEN step = 0 THEN min(at) OVER (PARTITION BY animal_id) ELSE at END AS at
      FROM raw
  ), ended AS (
    SELECT animal_id, min(at) AS at FROM timed WHERE step = 2 GROUP BY animal_id
  ), moves AS (
    SELECT r.*, lag(r.place) OVER w AS previous
      FROM timed r LEFT JOIN ended d ON d.animal_id = r.animal_id
     WHERE d.at IS NULL OR r.at <= d.at OR r.step = 2
    WINDOW w AS (PARTITION BY r.animal_id ORDER BY r.at, r.step)
  )`;

async function herdAt(pool: Pool, scope: Scope, until: string) {
  return pool.query(
    `${LEDGER}
     SELECT a.sex, to_char(a.birth_date, 'YYYY-MM-DD') AS birth
       FROM (SELECT DISTINCT ON (animal_id) animal_id, place FROM moves
              WHERE (at AT TIME ZONE $2)::date <= $3::date
              ORDER BY animal_id, at DESC, step DESC) here
       JOIN core.animal a ON a.id = here.animal_id
      WHERE here.place = $1`,
    [scope.user.propertyId, scope.user.timeZone, until]);
}

/** As mesmas faixas de idade que o site usa na ficha (web/src/lib/animals.tsx). */
const PHASES: [string, number][] = [
  ['Bezerros e bezerras (até 8 meses)', 8],
  ['Desmamados e desmamadas (9 a 24 meses)', 24],
  ['Novilhas e garrotes (25 a 36 meses)', 36],
  ['Vacas e bois (mais de 36 meses)', Infinity],
];

async function stock(pool: Pool, scope: Scope, query: Period): Promise<Table> {
  const at = day(query.date, scope.today);
  const { rows } = await herdAt(pool, scope, at);
  const names = [...PHASES.map(([name]) => name), 'Sem data de nascimento'];
  const counts = names.map(() => ({ F: 0, M: 0 }));
  for (const row of rows as { sex: 'F' | 'M'; birth: string | null }[]) {
    let at_ = names.length - 1;
    if (row.birth) {
      const months = Math.floor((Date.parse(at) - Date.parse(row.birth)) / (30.44 * 86_400_000));
      at_ = PHASES.findIndex(([, upTo]) => months <= upTo);
    }
    counts[at_]![row.sex] += 1;
  }
  const females = counts.reduce((sum, item) => sum + item.F, 0);
  const males = counts.reduce((sum, item) => sum + item.M, 0);
  return {
    title: `Rebanho em ${br(at)}`,
    columns: [
      { label: 'Fase' }, { label: 'Fêmeas', kind: 'number' },
      { label: 'Machos', kind: 'number' }, { label: 'Total', kind: 'number' },
    ],
    rows: females + males === 0 ? [] : [
      ...names.map((name, index) => {
        const { F, M } = counts[index]!;
        return [name, String(F), String(M), String(F + M)];
      }),
      ['Total', String(females), String(males), String(females + males)],
    ],
    summary: [],
    note: 'Conta o que foi registrado até a data. Animal em viagem conta na fazenda de origem até a chegada ser conferida.',
  };
}

const KINDS: Record<string, string> = {
  BORN_ON_PROPERTY: 'Nascimento',
  PURCHASED: 'Compra',
  IMPORTED_RECORD: 'Cadastro antigo',
  ENTRY: 'Entrada',
  DEATH: 'Morte',
  SLAUGHTER: 'Abate',
};

async function movements(pool: Pool, scope: Scope, query: Period): Promise<Table> {
  const { from, to } = period(query, scope.today);
  const [before, after, moved] = await Promise.all([
    herdAt(pool, scope, shift(from, -1)),
    herdAt(pool, scope, to),
    pool.query(
      `${LEDGER}
       SELECT to_char(m.at AT TIME ZONE $2, 'YYYY-MM-DD') AS day, m.kind,
              -- abate de quem já tinha sido entregue não mexe no saldo
              CASE WHEN m.place = $1 AND m.previous IS DISTINCT FROM $1 THEN 1
                   WHEN m.previous = $1 AND m.place IS DISTINCT FROM $1 THEN -1
                   ELSE 0 END AS effect,
              v.visual_tag_number AS tag, a.sex, a.official_animal_id AS official,
              origin.name AS origin, COALESCE(destination.name, partner.name) AS destination
         FROM moves m
         JOIN core.animal a ON a.id = m.animal_id
         ${identifier('v', 'VISUAL')}
         LEFT JOIN core.shipment s ON s.id = m.other
         LEFT JOIN core.property origin ON origin.id = s.origin_property_id
         LEFT JOIN core.property destination ON destination.id = s.destination_property_id
         LEFT JOIN core.partner partner ON partner.id = s.destination_partner_id
        WHERE (m.at AT TIME ZONE $2)::date BETWEEN $3::date AND $4::date
          AND (m.place = $1 AND m.previous IS DISTINCT FROM $1
               OR m.previous = $1 AND m.place IS DISTINCT FROM $1
               OR m.kind = 'SLAUGHTER' AND EXISTS (
                    SELECT 1 FROM core.event e WHERE e.animal_id = m.animal_id
                       AND e.event_type = 'SLAUGHTER' AND e.property_id = $1))
        ORDER BY m.at, v.visual_tag_number`,
      [scope.user.propertyId, scope.user.timeZone, from, to]),
  ]);

  const totals = new Map<string, number>();
  // Linha que muda o saldo nunca some (a conta deixaria de fechar): perde só o que foi.
  const listed = (moved.rows as Row[]).filter((row) => !(scope.hidden.slaughter && row.effect === 0));
  const rows = listed.map((row) => {
    let kind = KINDS[row.kind] ?? row.kind;
    let where = '';
    const plain = row.effect > 0 ? 'Entrada' : 'Saída';
    if (row.kind === 'SHIPMENT') {
      kind = scope.hidden.shipments ? plain : row.effect > 0 ? 'Chegou de embarque' : 'Saiu em embarque';
      if (!scope.hidden.shipments) where = text(row.effect > 0 ? row.origin : row.destination);
    } else if (row.effect === 0) {
      kind = 'Abate de animal já entregue';
    } else if (row.kind === 'SLAUGHTER' && scope.hidden.slaughter) {
      kind = plain;
    }
    totals.set(kind, (totals.get(kind) ?? 0) + 1);
    return [
      br(row.day), kind, row.effect > 0 ? 'Entrou' : row.effect < 0 ? 'Saiu' : 'Não muda o saldo',
      text(row.tag), sexLabel(row.sex), text(row.official), where,
    ];
  });

  return {
    title: `Movimentação de ${br(from)} a ${br(to)}`,
    columns: [
      { label: 'Data' }, { label: 'O que foi' }, { label: 'No saldo' }, { label: 'Brinco', kind: 'code' },
      { label: 'Sexo' }, { label: 'Número oficial', kind: 'code' }, { label: 'De onde ou para onde' },
    ],
    rows,
    summary: [
      { label: 'Animais no começo', value: String(before.rowCount) },
      ...[...totals].map(([label, value]) => ({ label, value: String(value) })),
      { label: 'Animais no fim', value: String(after.rowCount) },
    ],
    note: scope.hidden.shipments ? '' : 'O embarque conta como saída no dia em que a chegada é conferida.',
  };
}

// ------------------------------------------------------------- ganho de peso

async function gain(pool: Pool, scope: Scope, query: Period): Promise<Table> {
  const { from, to } = period(query, scope.today);
  const { rows } = await pool.query(
    `WITH w AS (
       SELECT w.animal_id, w.weight_kg, (w.occurred_at AT TIME ZONE $3)::date AS day, w.occurred_at
         FROM read_model.weight_record w
         JOIN core.event e ON e.id = w.event_id
        WHERE w.valid AND e.organization_id = $1 AND e.property_id = $2
          AND (w.occurred_at AT TIME ZONE $3)::date BETWEEN $4::date AND $5::date
     ), per AS (
       SELECT animal_id,
              (array_agg(weight_kg ORDER BY occurred_at))[1] AS first,
              (array_agg(weight_kg ORDER BY occurred_at DESC))[1] AS last,
              max(day) - min(day) AS days
         FROM w GROUP BY animal_id
     )
     SELECT CASE WHEN per.days > 0 THEN CASE WHEN $6 THEN 'Todos os animais' ELSE COALESCE(s.current_herd_lot, 'Sem lote') END END AS lot,
            count(*)::int AS animals, avg(per.first) AS first, avg(per.last) AS last,
            avg(per.last - per.first) AS gain,
            avg((per.last - per.first) / NULLIF(per.days, 0)) AS daily
       FROM per LEFT JOIN read_model.animal_state s ON s.animal_id = per.animal_id
      GROUP BY 1 ORDER BY 1`,
    [scope.user.organizationId, scope.user.propertyId, scope.user.timeZone, from, to, scope.hidden.lots]);
  const once = (rows as Row[]).find((row) => row.lot === null)?.animals ?? 0;
  return {
    title: `Ganho de peso${scope.hidden.lots ? '' : ' por lote'} de ${br(from)} a ${br(to)}`,
    columns: [
      { label: scope.hidden.lots ? 'Grupo' : 'Lote' }, { label: 'Animais', kind: 'number' },
      { label: 'Peso no começo (kg)', kind: 'number' }, { label: 'Peso no fim (kg)', kind: 'number' },
      { label: 'Ganho por animal (kg)', kind: 'number' }, { label: 'Ganho por dia (kg)', kind: 'number' },
    ],
    rows: (rows as Row[]).filter((row) => row.lot !== null).map((row) => [
      row.lot, String(row.animals), decimal(row.first, 1), decimal(row.last, 1),
      decimal(row.gain, 1), decimal(row.daily, 3),
    ]),
    summary: once ? [{ label: 'Animais com peso de um dia só (fora da conta)', value: String(once) }] : [],
    note: `Compara o primeiro e o último peso de cada animal no período.${scope.hidden.lots ? '' : ' O lote é o de hoje.'}`,
  };
}

// ----------------------------------------------------------------- sanidade

const EXAMS: Record<string, string> = {
  BRUCELLOSIS: 'Brucelose', TUBERCULOSIS: 'Tuberculose', FMD: 'Febre aftosa', ANEMIA: 'Anemia',
  PARASITE: 'Parasitas', BLOOD: 'Sangue', OTHER: 'Outro exame',
};
const RESULTS: Record<string, string> = {
  PENDING: 'Esperando resultado', NEGATIVE: 'Negativo', POSITIVE: 'Positivo',
  INCONCLUSIVE: 'Não deu para concluir',
};

async function health(pool: Pool, scope: Scope, query: Period): Promise<Table> {
  const { from, to } = period(query, scope.today);
  const { rows } = await pool.query(
    `SELECT to_char(h.occurred_at AT TIME ZONE $3, 'YYYY-MM-DD') AS day, v.visual_tag_number AS tag,
            h.record_type AS type, p.name AS product, h.product_ref AS code, h.dosage,
            h.exam_type AS exam, h.exam_result AS result, h.condition,
            to_char(h.withdrawal_until AT TIME ZONE $3, 'YYYY-MM-DD') AS until, u.name AS who
       FROM read_model.health_record h
       JOIN core.event e ON e.id = h.event_id
       JOIN core.app_user u ON u.id = e.actor_id
       LEFT JOIN core.vet_product p ON p.code = h.product_ref
       ${identifier('v', 'VISUAL', 'h.animal_id')}
      WHERE e.organization_id = $1 AND e.property_id = $2
        AND (h.occurred_at AT TIME ZONE $3)::date BETWEEN $4::date AND $5::date
      ORDER BY h.occurred_at, v.visual_tag_number`,
    [scope.user.organizationId, scope.user.propertyId, scope.user.timeZone, from, to]);
  const totals = new Map<string, number>();
  for (const row of rows as Row[]) {
    const kind = eventLabel(row.type);
    totals.set(kind, (totals.get(kind) ?? 0) + 1);
  }
  return {
    title: `Sanidade de ${br(from)} a ${br(to)}`,
    columns: [
      { label: 'Data' }, { label: 'Brinco', kind: 'code' }, { label: 'Registro' },
      { label: 'Produto, exame ou doença' }, { label: 'Dose' }, { label: 'Resultado' },
      { label: 'Carência até' }, { label: 'Quem registrou' },
    ],
    rows: (rows as Row[]).map((row) => [
      br(row.day), text(row.tag), eventLabel(row.type),
      text(row.product ?? (row.exam ? EXAMS[row.exam] ?? row.exam : row.condition ?? row.code)),
      text(row.dosage), row.result ? RESULTS[row.result] ?? row.result : '', br(row.until), text(row.who),
    ]),
    summary: [...totals].map(([label, value]) => ({ label, value: String(value) })),
    note: '',
  };
}

async function withdrawal(pool: Pool, scope: Scope): Promise<Table> {
  const { rows } = await pool.query(
    `SELECT v.visual_tag_number AS tag, a.sex, s.current_herd_lot AS lot, d.name AS paddock,
            last.product, to_char(s.withdrawal_until AT TIME ZONE $2, 'YYYY-MM-DD') AS until,
            (s.withdrawal_until AT TIME ZONE $2)::date - (now() AT TIME ZONE $2)::date AS days
       FROM read_model.animal_state s
       JOIN core.animal a ON a.id = s.animal_id
       ${identifier('v', 'VISUAL')}
       LEFT JOIN core.paddock d ON d.id = s.current_paddock_id
       LEFT JOIN LATERAL (
         SELECT COALESCE(p.name, h.product_ref) AS product FROM read_model.health_record h
           LEFT JOIN core.vet_product p ON p.code = h.product_ref
          WHERE h.animal_id = s.animal_id AND h.withdrawal_until > now()
          ORDER BY h.withdrawal_until DESC LIMIT 1
       ) last ON true
      WHERE s.current_property_id = $1 AND s.withdrawal_until > now()
        AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')
      ORDER BY s.withdrawal_until, v.visual_tag_number`,
    [scope.user.propertyId, scope.user.timeZone]);
  // Carência avisa sempre (é a situação do animal); o remédio, só para quem vê a sanidade.
  const { lots, paddocks, health: noHealth } = scope.hidden;
  const columns: (Column & { read: (row: Row) => string; off?: boolean })[] = [
    { label: 'Brinco', kind: 'code', read: (row) => text(row.tag) },
    { label: 'Sexo', read: (row) => sexLabel(row.sex) },
    { label: 'Lote', off: lots, read: (row) => text(row.lot) },
    { label: 'Pasto', off: paddocks, read: (row) => text(row.paddock) },
    { label: 'Produto', off: noHealth, read: (row) => text(row.product) },
    { label: 'Liberado em', read: (row) => br(row.until) },
    { label: 'Faltam (dias)', kind: 'number', read: (row) => String(row.days) },
  ];
  const shown = columns.filter((column) => !column.off);
  return {
    title: `Animais em carência em ${br(scope.today)}`,
    columns: shown.map(({ label, kind }) => ({ label, kind })),
    rows: (rows as Row[]).map((row) => shown.map((column) => column.read(row))),
    summary: [],
    note: 'Carência de abate. Não mande para o abate antes da data.',
  };
}

// ------------------------------------------------------- situação oficial

/** Lista para levar à certificadora ou ao órgão estadual. */
async function identification(pool: Pool, scope: Scope): Promise<Table> {
  const { rows } = await pool.query(
    `SELECT a.official_animal_id AS official, chip.rfid_code AS chip, second.rfid_code AS second,
            v.visual_tag_number AS tag, a.sex, a.breed_code AS breed,
            to_char(a.birth_date, 'YYYY-MM-DD') AS birth, s.lifecycle_status AS status,
            f.name AS farm, f.municipality, f.uf, f.official_property_code AS code
       FROM read_model.animal_state s
       JOIN core.animal a ON a.id = s.animal_id
       JOIN core.property f ON f.id = s.current_property_id
       ${identifier('chip', 'RFID')}
       ${identifier('second', 'RFID_SECONDARY')}
       ${identifier('v', 'VISUAL')}
      WHERE s.current_property_id = $1 AND f.organization_id = $2
        AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')
      ORDER BY v.visual_tag_number, a.id`,
    [scope.user.propertyId, scope.user.organizationId]);
  const situation = (official: string | null) =>
    !official ? 'Falta' : OFFICIAL.test(official) ? 'Tem número' : 'Número fora do padrão';
  const count = (value: string) =>
    ({ label: value, value: String((rows as Row[]).filter((row) => situation(row.official) === value).length) });
  return {
    title: `Identificação oficial do rebanho em ${br(scope.today)}`,
    columns: [
      { label: 'Situação do número' }, { label: 'Número oficial', kind: 'code' }, { label: 'Chip', kind: 'code' },
      { label: 'Segundo chip', kind: 'code' }, { label: 'Brinco', kind: 'code' }, { label: 'Sexo' },
      { label: 'Raça' }, { label: 'Nascimento' }, { label: 'Situação do animal' }, { label: 'Fazenda' },
      { label: 'Município' }, { label: 'UF' }, { label: 'Código oficial da fazenda', kind: 'code' },
    ],
    rows: (rows as Row[]).map((row) => [
      situation(row.official), text(row.official), text(row.chip), text(row.second), text(row.tag),
      sexLabel(row.sex), breedLabel(row.breed), br(row.birth), statusLabel(row.status),
      text(row.farm), text(row.municipality), text(row.uf), text(row.code),
    ]),
    summary: [count('Tem número'), count('Falta'), count('Número fora do padrão')],
    note: 'O sistema não envia estes dados ao governo.',
  };
}

export const TABLES: Record<string, (pool: Pool, scope: Scope, query: Period) => Promise<Table>> = {
  stock, movements, gain, health, withdrawal, identification,
};

// ----------------------------------------------------------------- planilha

/**
 * Célula para o Excel daqui. Número longo ou começado em zero vai como
 * ="…", senão vira 9,82E+14 ou perde o zero.
 */
export function csvCell(value: unknown, kind?: Column['kind']): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  // Chip com um "E" no meio (3008…E12) também viraria número.
  if (kind === 'code' && (/^\d+E\d+$/i.test(raw) ||
      (/^\d+$/.test(raw) && (raw.startsWith('0') || raw.length > 11)))) {
    return `"=""${raw}"""`;
  }
  // Texto começado por = + - @ viraria fórmula na planilha.
  const safe = /^[=+\-@\t\r]/.test(raw) && !/^-?\d+(,\d+)?$/.test(raw) ? `'${raw}` : raw;
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Ponto e vírgula e BOM para os acentos. */
export function csvFile(columns: Column[], rows: unknown[][]): string {
  const lines = [
    columns.map((column) => csvCell(column.label)),
    ...rows.map((row) => row.map((value, index) => csvCell(value, columns[index]?.kind))),
  ];
  return `\uFEFF${lines.map((line) => line.join(';')).join('\r\n')}`;
}
