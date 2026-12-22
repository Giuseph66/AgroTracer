import { Controller, Get, Inject, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { Area, rolesIn } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { conflictInFarms, deviceInFarms, documentInFarms } from '../auth/farm-scope';
import { onlyDrives } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { Settings, SettingsService } from '../settings/settings.service';

type Tone = 'urgent' | 'warn' | 'info';

type Alert = { key: string; tone: Tone; title: string; detail: string; count: number; to: string };

/** Uma linha da consulta: `late` é quanto do total já venceu. */
type Row = { key: string; id: string | null; name: string | null; n: number; late: number };

type Rule = {
  key: string;
  roles: string[];
  to: string;
  tone: Tone;
  /** Depois do número: [um, vários]. */
  title: [string, string];
  detail: string;
  /** Devolve (id, name, n, late). `p` traz organização, fazenda, fuso, pessoa, hoje e os prazos. */
  sql: string;
};

const FARM = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];
/** Transportador e frigorífico veem só o que é de embarque. */
const MOVE = [...FARM, 'TRAN', 'FRIG'];
/** Os mesmos da tela de aparelhos: aviso que não abre não é aviso. */
const DEVICES = ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'];

const count = (from: string, late = '0') =>
  `SELECT NULL::text AS id, NULL::text AS name, count(*)::int AS n, ${late}::int AS late FROM p ${from}`;

const SHIPMENTS = 'JOIN core.shipment s ON p.prop IN (s.origin_property_id, s.destination_property_id)';

/** Quem só dirige é avisado apenas das próprias viagens. */
const DRIVES = `JOIN core.driver m ON m.user_id = p.actor AND m.organization_id = p.org AND m.active
  JOIN core.shipment s ON s.driver_id = m.id`;
const DRIVER_RULES = ['late-shipment', 'no-gta', 'gta-expiring'];

/** Animais da fazenda em foco que ainda fazem parte do rebanho. */
const HERD = `JOIN read_model.animal_state s ON s.current_property_id = p.prop
   AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')
  JOIN core.animal a ON a.id = s.animal_id`;

/** Dentro do prazo de documento da organização, ou já venceu. */
const expiring = (from: string, column: string) =>
  count(`${from} AND ${column} <= p.today + p.document_days`, `count(*) FILTER (WHERE ${column} < p.today)`);

/** Avisos do campo que ninguém deu por resolvidos. */
const notices = (which: string) => count(`JOIN read_model.field_notice f ON f.property_id = p.prop AND ${which}
  WHERE NOT EXISTS (SELECT 1 FROM core.notice_resolution r WHERE r.notice_id = f.event_id)`);

const next = (count: number) => count === 1 ? 'hoje ou amanhã' : `os próximos ${count} dias`;
const days = (count: number) => count === 1 ? '1 dia' : `${count} dias`;

/** Avisos com os prazos que a organização escolheu em Ajustes. */
const rulesFor = (settings: Settings): Rule[] => [
  {
    key: 'urgent-notices', roles: FARM, to: '/avisos', tone: 'urgent',
    title: ['aviso grave do campo', 'avisos graves do campo'],
    detail: 'Animal doente, morto ou sumido, ou falta de água.',
    sql: notices("f.kind IN ('SICK', 'FOUND_DEAD', 'MISSING', 'NO_WATER')"),
  },
  {
    key: 'field-notices', roles: FARM, to: '/avisos', tone: 'warn',
    title: ['aviso do campo', 'avisos do campo'],
    detail: 'Alguém viu e espera resposta.',
    sql: notices("f.kind IN ('LOST_TAG', 'BROKEN_FENCE', 'OTHER')"),
  },
  {
    key: 'positive-exam', roles: FARM, to: '/exames', tone: 'urgent',
    title: ['animal com exame positivo sem quarentena', 'animais com exame positivo sem quarentena'],
    detail: 'Separe o animal e fale com o veterinário.',
    // Vale o último resultado conclusivo de cada tipo de exame.
    sql: `SELECT NULL::text, NULL::text, count(DISTINCT last.animal_id)::int, 0
      FROM p, LATERAL (
        SELECT DISTINCT ON (h.animal_id, h.exam_type) h.animal_id, h.exam_result
          FROM read_model.health_record h
          JOIN read_model.animal_state s ON s.animal_id = h.animal_id
         WHERE s.current_property_id = p.prop AND NOT s.quarantined
           AND s.lifecycle_status = 'ACTIVE' AND h.exam_result IN ('POSITIVE', 'NEGATIVE')
         ORDER BY h.animal_id, h.exam_type, h.occurred_at DESC, h.event_id DESC
      ) last WHERE last.exam_result = 'POSITIVE'`,
  },
  {
    key: 'late-shipment', roles: MOVE, to: '/viagens', tone: 'urgent',
    title: ['embarque atrasado', 'embarques atrasados'],
    detail: 'Passou da hora prevista de chegada.',
    sql: count(`${SHIPMENTS} AND s.status = 'DISPATCHED' AND s.expected_arrival < now()`),
  },
  {
    key: 'no-gta', roles: MOVE, to: '/gta', tone: 'urgent',
    title: ['viagem sem GTA', 'viagens sem GTA'],
    detail: 'Informe o número da guia.',
    sql: count(`${SHIPMENTS} AND s.status = 'DISPATCHED' AND s.gta_number IS NULL`),
  },
  {
    key: 'gta-expiring', roles: MOVE, to: '/gta', tone: 'warn',
    title: ['GTA vencida ou vencendo', 'GTAs vencidas ou vencendo'],
    detail: `Viagem ainda aberta com guia que vence em até ${days(settings['alerts.gtaDays'])}.`,
    sql: count(`${SHIPMENTS} AND s.status = 'DISPATCHED'
      JOIN read_model.gta_record g ON g.shipment_id = s.id AND g.active AND g.valid_until <= p.today + p.gta_days`,
    'count(*) FILTER (WHERE g.valid_until < p.today)'),
  },
  {
    key: 'missing-arrival', roles: MOVE, to: '/embarques', tone: 'urgent',
    title: ['animal faltou na chegada', 'animais faltaram na chegada'],
    detail: 'Procure o animal e dê a entrada ou a baixa.',
    sql: count(`${SHIPMENTS} AND s.status = 'RECEIVED_WITH_DISCREPANCY'
      JOIN core.shipment_animal sa ON sa.shipment_id = s.id AND sa.discrepancy = 'MISSING'
      JOIN read_model.animal_state st ON st.animal_id = sa.animal_id AND st.lifecycle_status = 'IN_TRANSIT'`),
  },
  {
    key: 'conflicts', roles: FARM.filter((role) => role !== 'CERT'), to: '/pendencias', tone: 'warn',
    title: ['registro do campo recusado', 'registros do campo recusados'],
    detail: 'Confira e resolva.',
    sql: count(`JOIN core.device d ON d.organization_id = p.org
      JOIN core.ingestion_verdict v ON v.device_id = d.id
      JOIN core.sync_conflict c ON c.event_id = v.event_id AND c.resolution_status = 'OPEN'
       AND ${conflictInFarms('p.farms', 'p.actor')}`),
  },
  {
    key: 'late-vaccine', roles: FARM, to: '/calendario', tone: 'warn',
    title: ['animal com vacina atrasada', 'animais com vacina atrasada'],
    detail: 'Pelo calendário da fazenda.',
    // Regra: ativo na fazenda, sexo e idade (meses completos) dentro da faixa,
    // sem dose do produto, ou última dose há repeat_days ou mais (igual ao /v1/health/calendar).
    sql: `SELECT h.id::text, h.name, count(*)::int, 0
      FROM p
      JOIN core.health_protocol h ON h.organization_id = p.org AND h.active
       AND (h.property_id IS NULL OR h.property_id = p.prop)
      JOIN read_model.animal_state s ON s.current_property_id = p.prop
       AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
      JOIN core.animal a ON a.id = s.animal_id AND (h.sex IS NULL OR a.sex = h.sex)
      LEFT JOIN dose ON dose.animal_id = a.id AND dose.product_ref = h.product_code
     WHERE (h.min_age_months IS NULL OR a.birth_date <= p.today - make_interval(months => h.min_age_months))
       AND (h.max_age_months IS NULL OR a.birth_date > p.today - make_interval(months => h.max_age_months + 1))
       AND (dose.day IS NULL OR dose.day + h.repeat_days <= p.today)
     GROUP BY h.id`,
  },
  {
    key: 'pending-exam', roles: FARM, to: '/exames', tone: 'warn',
    title: [`exame esperando resultado há ${days(settings['alerts.examDays'])} ou mais`,
      `exames esperando resultado há ${days(settings['alerts.examDays'])} ou mais`],
    detail: 'Cobre o laboratório ou informe o resultado.',
    sql: count(`${HERD}
      JOIN read_model.health_record h ON h.animal_id = a.id AND h.exam_result = 'PENDING'
       AND (h.occurred_at AT TIME ZONE p.tz)::date <= p.today - p.exam_days
     WHERE NOT EXISTS (SELECT 1 FROM read_model.health_record r WHERE r.result_of = h.event_id)`),
  },
  {
    key: 'quarantine', roles: FARM, to: '/rebanho?situacao=quarentena', tone: 'warn',
    title: ['animal em quarentena', 'animais em quarentena'],
    detail: 'Separado até a liberação.',
    sql: count(`${HERD} AND s.quarantined`),
  },
  {
    key: 'calving', roles: FARM, to: '/reproducao', tone: 'info',
    title: [`parto previsto para ${next(settings['alerts.calvingDays'])}`,
      `partos previstos para ${next(settings['alerts.calvingDays'])}`],
    detail: 'Deixe a fêmea em lugar fácil de olhar.',
    // Parto registrado ou exame mais novo desfaz a previsão anterior.
    sql: `SELECT NULL::text, NULL::text, count(*)::int, 0
      FROM p, LATERAL (
        SELECT DISTINCT ON (r.animal_id) r.event_type, r.result, r.expected_calving
          FROM read_model.reproduction_record r
          JOIN read_model.animal_state s ON s.animal_id = r.animal_id
         WHERE s.current_property_id = p.prop AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')
           AND r.event_type IN ('PREGNANCY_CHECK', 'CALVING')
         ORDER BY r.animal_id, r.occurred_at DESC, r.event_id DESC
      ) last
     WHERE last.result = 'PREGNANT' AND last.expected_calving BETWEEN p.today AND p.today + p.calving_days`,
  },
  {
    key: 'withdrawal-ending', roles: FARM, to: '/rebanho?situacao=carencia', tone: 'info',
    title: [`animal sai da carência em até ${days(settings['alerts.withdrawalDays'])}`,
      `animais saem da carência em até ${days(settings['alerts.withdrawalDays'])}`],
    detail: 'Antes da data não vai para abate.',
    sql: count(`${HERD} AND s.withdrawal_until > now() AND s.withdrawal_until <= now() + make_interval(days => p.withdrawal_days)`),
  },
  {
    key: 'silent-devices', roles: DEVICES, to: '/aparelhos', tone: 'warn',
    title: [`aparelho sem dar sinal há ${days(settings['alerts.silentDeviceDays'])}`,
      `aparelhos sem dar sinal há ${days(settings['alerts.silentDeviceDays'])}`],
    detail: 'Pode haver registro guardado só no celular.',
    sql: count(`JOIN core.device d ON d.organization_id = p.org AND d.kind = 'MOBILE'
      AND d.status = 'ACTIVE' AND d.last_seen_at < now() - make_interval(days => p.silent_days)
      AND ${deviceInFarms('p.farms', 'p.actor')}`),
  },
  {
    key: 'documents', roles: FARM, to: '/documentos', tone: 'warn',
    title: ['documento vencido ou vencendo', 'documentos vencidos ou vencendo'],
    detail: `Vence em até ${days(settings['alerts.documentDays'])}.`,
    // Versão substituída não conta. GTA de viagem aberta já tem aviso próprio.
    sql: expiring(`JOIN core.document d ON d.organization_id = p.org AND d.document_class <> 'GTA'
      AND ${documentInFarms('p.farms', 'p.actor')}
      AND NOT EXISTS (SELECT 1 FROM core.document n WHERE n.previous_version_id = d.id)`, 'd.valid_until'),
  },
  {
    key: 'driver-license', roles: FARM, to: '/frota', tone: 'warn',
    title: ['CNH vencida ou vencendo', 'CNHs vencidas ou vencendo'],
    detail: `Vence em até ${days(settings['alerts.documentDays'])}.`,
    sql: expiring('JOIN core.driver d ON d.organization_id = p.org AND d.active', 'd.license_valid_until'),
  },
  {
    key: 'vehicle-license', roles: FARM, to: '/frota', tone: 'warn',
    title: ['licenciamento vencido ou vencendo', 'licenciamentos vencidos ou vencendo'],
    detail: `Veículos com prazo em até ${days(settings['alerts.documentDays'])}.`,
    sql: expiring('JOIN core.vehicle v ON v.organization_id = p.org AND v.active', 'v.license_valid_until'),
  },
  {
    key: 'rntrc', roles: FARM, to: '/parceiros', tone: 'warn',
    title: ['RNTRC vencido ou vencendo', 'RNTRCs vencidos ou vencendo'],
    detail: `Registro de transportador com prazo em até ${days(settings['alerts.documentDays'])}.`,
    sql: expiring('JOIN core.partner c ON c.organization_id = p.org AND c.active', 'c.rntrc_valid_until'),
  },
  {
    key: 'no-chip', roles: FARM, to: '/rebanho?situacao=sem-chip', tone: 'info',
    title: ['animal sem chip', 'animais sem chip'],
    detail: 'Coloque o brinco eletrônico no próximo manejo.',
    sql: count(`${HERD} WHERE NOT EXISTS (SELECT 1 FROM core.animal_identifier i
      WHERE i.animal_id = a.id AND i.active AND i.identifier_type = 'RFID')`),
  },
  {
    key: 'no-official', roles: FARM, to: '/rebanho?situacao=sem-oficial', tone: 'info',
    title: ['animal sem número oficial', 'animais sem número oficial'],
    detail: 'Veja em Relatórios a lista para a certificadora.',
    sql: count(`${HERD} AND a.official_animal_id IS NULL`),
  },
  {
    key: 'no-weight', roles: FARM, to: '/rebanho?situacao=sem-peso', tone: 'info',
    title: [`animal sem pesagem há mais de ${days(settings['alerts.noWeightDays'])}`,
      `animais sem pesagem há mais de ${days(settings['alerts.noWeightDays'])}`],
    detail: 'Inclui os que nunca foram pesados.',
    sql: count(`${HERD} AND (s.last_weight_at IS NULL OR s.last_weight_at < now() - make_interval(days => p.no_weight_days))`),
  },
  // Sem peso de venda escolhido não há o que avisar.
  ...(settings['herd.targetWeightKg'] === null ? [] : [{
    key: 'sale-weight', roles: FARM, to: '/rebanho', tone: 'info' as const,
    title: ['animal chegou no peso de venda', 'animais chegaram no peso de venda'] as [string, string],
    detail: `Última pesagem de ${settings['herd.targetWeightKg']} kg ou mais, fora de carência e quarentena.`,
    sql: count(`${HERD} AND s.lifecycle_status = 'ACTIVE' AND NOT s.quarantined
      AND (s.withdrawal_until IS NULL OR s.withdrawal_until <= now()) AND s.last_weight_kg >= p.sale_kg`),
  }]),
];

/** Área da página que cada aviso abre: quem não vê a página não recebe o aviso. */
const AREA: Record<string, Area> = {
  '/avisos': 'NOTICES', '/pendencias': 'NOTICES', '/exames': 'HEALTH', '/calendario': 'HEALTH',
  '/viagens': 'SHIPMENTS', '/gta': 'SHIPMENTS', '/embarques': 'SHIPMENTS', '/frota': 'SHIPMENTS',
  '/rebanho': 'HERD', '/reproducao': 'REPRODUCTION', '/aparelhos': 'PEOPLE',
  '/documentos': 'DOCUMENTS', '/parceiros': 'REGISTRY',
};

const ORDER: Record<Tone, number> = { urgent: 0, warn: 1, info: 2 };

@Controller('alerts')
export class AlertsController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: SettingsService,
  ) {}

  private rules({ grants }: AuthPrincipal, settings: Settings): Rule[] {
    // Peão sem embarque que também dirige é avisado das viagens dele, e do resto como peão.
    const drives = onlyDrives({ roles: rolesIn(grants, 'SHIPMENTS', 'READ') });
    return rulesFor(settings).flatMap((rule) => {
      if (drives && DRIVER_RULES.includes(rule.key)) {
        return [{ ...rule, sql: rule.sql.replace(SHIPMENTS, DRIVES) }];
      }
      const area = AREA[rule.to.split('?')[0]!];
      const roles = rolesIn(grants, area ?? 'FREE', 'READ');
      return rule.roles.some((role) => roles.includes(role)) && !(drives && area === 'SHIPMENTS') ? [rule] : [];
    });
  }

  /** Avisos que esta pessoa pode receber, mesmo os que hoje não têm nada. */
  @Get('kinds')
  async kinds(@Req() request: { user: AuthPrincipal }) {
    const settings = await this.settings.get(request.user.organizationId);
    return {
      data: this.rules(request.user, settings).map(({ key, tone, title: [, many], detail }) =>
        ({ key, tone, title: many.charAt(0).toUpperCase() + many.slice(1), detail })),
    };
  }

  /** O que precisa de atenção hoje na fazenda em foco. Tudo contado na hora. */
  @Get()
  async list(@Req() request: { user: AuthPrincipal }) {
    const { organizationId, propertyId, timeZone } = request.user;
    const settings = await this.settings.get(organizationId);
    const rules = this.rules(request.user, settings);
    if (rules.length === 0) return { data: [] };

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
       ${rules.map((rule) => `SELECT '${rule.key}' AS key, q.* FROM (${rule.sql}) AS q(id, name, n, late)`)
    .join('\nUNION ALL\n')}`,
      [organizationId, propertyId, timeZone, request.user.actorId, request.user.propertyIds,
        settings['alerts.documentDays'], settings['alerts.gtaDays'], settings['alerts.noWeightDays'],
        settings['alerts.calvingDays'], settings['alerts.withdrawalDays'], settings['alerts.silentDeviceDays'],
        settings['alerts.examDays'], settings['herd.targetWeightKg']],
    );

    const data: Alert[] = rows.filter((row) => row.n > 0).map((row) => {
      const rule = rules.find((item) => item.key === row.key)!;
      const title = rule.title[row.n === 1 ? 0 : 1];
      return {
        key: row.id ? `${row.key}:${row.id}` : row.key,
        tone: row.late > 0 ? 'urgent' : rule.tone,
        title: row.name ? `${title}: ${row.name}` : title,
        detail: row.late > 0
          ? `${rule.detail} Já ${row.late === 1 ? 'venceu 1' : `venceram ${row.late}`}.`
          : rule.detail,
        count: row.n,
        to: rule.to,
      };
    });
    // A ordem das regras desempata dentro do mesmo tom.
    const position = (alert: Alert) => rules.findIndex((rule) => alert.key.startsWith(rule.key));
    data.sort((a, b) => ORDER[a.tone] - ORDER[b.tone] || position(a) - position(b) || a.title.localeCompare(b.title, 'pt-BR'));
    return { data };
  }
}
