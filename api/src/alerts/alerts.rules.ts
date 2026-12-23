/**
 * As regras de "Precisa de você". Cada consulta devolve uma linha por coisa que
 * pede atenção: (id, name, item, day, late, label, ref).
 *
 * - `id`/`name` separam avisos da mesma regra (um por vacina); senão nulos.
 * - `item` identifica a coisa E o momento dela: resolvido e voltando, é outro
 *   item, e a pessoa é avisada de novo. Nunca leva o dia de hoje.
 * - `day` é a data do fato, para filtrar; `late` marca o que já venceu.
 * - `label` é como a pessoa conhece a coisa e `ref` leva a ela.
 */
import { Area, rolesIn } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { conflictInFarms, deviceInFarms, documentInFarms } from '../auth/farm-scope';
import { onlyDrives } from '../auth/require-role';
import { conflictsHidden, planHides, Resource, stateOf } from '../plans/plan';
import { Settings } from '../settings/settings.service';
import { completesOn, isBrucellosis } from '../health/age.sql';

export type Tone = 'urgent' | 'warn' | 'info';

export type Rule = {
  key: string;
  roles: string[];
  to: string;
  tone: Tone;
  /** Depois do número: [um, vários]. */
  title: [string, string];
  detail: string;
  /** Vale para a conta inteira: não se repete em cada fazenda. */
  wide?: boolean;
  /** Para onde leva um exemplo; sem isto, ele é só texto. */
  open?: (ref: string) => string;
  /** `p` traz organização, fazenda, fuso, pessoa, hoje e os prazos. */
  sql: string;
};

const FARM = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];
/** Transportador e frigorífico veem só o que é de embarque. */
const MOVE = [...FARM, 'TRAN', 'FRIG'];
/** Os mesmos da tela de aparelhos: aviso que não abre não é aviso. */
const DEVICES = ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'];

type Columns = { item: string; day?: string; late?: string; label?: string; ref?: string };

const local = (moment: string) => `(${moment} AT TIME ZONE p.tz)::date`;

const things = (from: string, { item, day = 'NULL', late = 'false', label = 'NULL', ref = 'NULL' }: Columns) =>
  `SELECT NULL::text, NULL::text, (${item})::text, (${day})::date, ${late}, (${label})::text, (${ref})::text FROM p ${from}`;

/** Como se chama o bicho: pelo brinco que se lê de longe. */
const tag = (animal: string) => `COALESCE((SELECT 'Brinco ' || v.visual_tag_number FROM core.animal_identifier v
  WHERE v.animal_id = ${animal} AND v.active AND v.identifier_type = 'VISUAL' LIMIT 1), 'Animal sem brinco')`;

const animals = (from: string, columns: Omit<Columns, 'label' | 'ref'>) =>
  things(from, { ...columns, label: tag('a.id'), ref: 'a.id' });

const toAnimal = (ref: string) => `/rebanho/${ref}`;
const toShipment = (ref: string) => `/embarques?pasta=${ref}`;

/** Para onde vai, como a pessoa chama a viagem. */
const TRIP = `COALESCE((SELECT 'Para ' || x.name FROM core.property x WHERE x.id = s.destination_property_id),
  (SELECT 'Para ' || x.name FROM core.partner x WHERE x.id = s.destination_partner_id), 'Viagem') ||
  COALESCE(', ' || s.vehicle_plate, '')`;

const trips = (from: string, columns: Omit<Columns, 'label' | 'ref'>) =>
  things(from, { ...columns, label: TRIP, ref: 's.id' });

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
const expiring = (from: string, column: string, id: string, label: string) =>
  things(`${from} AND ${column} <= p.today + p.document_days`, {
    item: `${id} || ':' || ${column}`, day: column, late: `${column} < p.today`, label,
  });

/** Avisos do campo que ninguém deu por resolvidos. */
const notices = (which: string) => things(`JOIN read_model.field_notice f ON f.property_id = p.prop AND ${which}
  WHERE NOT EXISTS (SELECT 1 FROM core.notice_resolution r WHERE r.notice_id = f.event_id)`, {
  item: 'f.event_id', day: local('f.occurred_at'), ref: 'f.event_id',
  label: `CASE f.kind WHEN 'SICK' THEN 'Animal doente' WHEN 'FOUND_DEAD' THEN 'Animal morto'
      WHEN 'MISSING' THEN 'Animal sumido' WHEN 'LOST_TAG' THEN 'Brinco caiu' WHEN 'NO_WATER' THEN 'Falta água'
      WHEN 'BROKEN_FENCE' THEN 'Cerca caída' ELSE 'Outro aviso' END
    || COALESCE(', ' || (SELECT x.name FROM core.paddock x WHERE x.id = f.paddock_id), '')
    || CASE WHEN f.animal_id IS NULL THEN '' ELSE ', ' || ${tag('f.animal_id')} END`,
});

const next = (count: number) => count === 1 ? 'hoje ou amanhã' : `os próximos ${count} dias`;
const days = (count: number) => count === 1 ? '1 dia' : `${count} dias`;

/** Avisos com os prazos que a organização escolheu em Ajustes. */
const rulesFor = (settings: Settings): Rule[] => [
  {
    key: 'urgent-notices', roles: FARM, to: '/avisos', tone: 'urgent',
    title: ['aviso grave do campo', 'avisos graves do campo'],
    detail: 'Animal doente, morto ou sumido, ou falta de água.',
    open: (ref) => `/avisos?aviso=${ref}`,
    sql: notices("f.kind IN ('SICK', 'FOUND_DEAD', 'MISSING', 'NO_WATER')"),
  },
  {
    key: 'field-notices', roles: FARM, to: '/avisos', tone: 'warn',
    title: ['aviso do campo', 'avisos do campo'],
    detail: 'Alguém viu e espera resposta.',
    open: (ref) => `/avisos?aviso=${ref}`,
    sql: notices("f.kind IN ('LOST_TAG', 'BROKEN_FENCE', 'OTHER')"),
  },
  {
    // Só para quem cuida: a consulta não separa as tarefas de cada pessoa.
    key: 'late-tasks', roles: ['PROD', 'TECN', 'ADMO', 'ADMP'], to: '/tarefas', tone: 'warn',
    title: ['tarefa atrasada', 'tarefas atrasadas'],
    detail: 'Passou do dia e ninguém marcou como feita.',
    sql: things(`JOIN core.task t ON t.organization_id = p.org AND t.property_id = p.prop
       AND t.done_at IS NULL AND t.cancelled_at IS NULL AND t.due_on < p.today`,
    { item: `t.id || ':' || t.due_on`, day: 't.due_on', label: 't.title' }),
  },
  {
    key: 'positive-exam', roles: FARM, to: '/exames', tone: 'urgent',
    title: ['animal com exame positivo sem quarentena', 'animais com exame positivo sem quarentena'],
    detail: 'Separe o animal e fale com o veterinário.',
    open: toAnimal,
    // Vale o último resultado conclusivo de cada tipo de exame; o bicho conta uma vez.
    sql: `SELECT DISTINCT ON (last.animal_id) NULL::text, NULL::text, (last.animal_id || ':' || last.event_id)::text,
        (last.occurred_at AT TIME ZONE p.tz)::date, false, ${tag('last.animal_id')}, last.animal_id::text
      FROM p, LATERAL (
        SELECT DISTINCT ON (h.animal_id, h.exam_type) h.animal_id, h.exam_result, h.event_id, h.occurred_at
          FROM read_model.health_record h
          JOIN read_model.animal_state s ON s.animal_id = h.animal_id
         WHERE s.current_property_id = p.prop AND NOT s.quarantined
           AND s.lifecycle_status = 'ACTIVE' AND h.exam_result IN ('POSITIVE', 'NEGATIVE')
         ORDER BY h.animal_id, h.exam_type, h.occurred_at DESC, h.event_id DESC
      ) last WHERE last.exam_result = 'POSITIVE'
      ORDER BY last.animal_id, last.occurred_at DESC`,
  },
  {
    // Só a origem: o caminho e o celular são dela. Falta de internet não entra.
    key: 'truck-phone', roles: FARM, to: '/viagens', tone: 'urgent',
    title: ['viagem com o celular sem mandar posição', 'viagens com o celular sem mandar posição'],
    detail: 'Localização desligada, saída da conta ou posição falsa.',
    open: (ref) => `/viagens/${ref}`,
    sql: trips(`JOIN core.shipment s ON s.origin_property_id = p.prop AND s.status = 'DISPATCHED'
      JOIN LATERAL (
        SELECT n.at FROM core.shipment_note n
         WHERE n.shipment_id = s.id
           AND n.kind IN ('LOCATION_OFF', 'PERMISSION_OFF', 'PHONE_OFF', 'APP_CLOSED', 'TRACKING_OFF', 'LOGOUT', 'MOCK_ON')
           AND NOT EXISTS (SELECT 1 FROM core.shipment_note u WHERE u.shipment_id = s.id AND u.at >= n.at
                 AND u.kind = CASE n.kind WHEN 'LOCATION_OFF' THEN 'LOCATION_ON' WHEN 'PERMISSION_OFF' THEN 'PERMISSION_ON'
                                          WHEN 'PHONE_OFF' THEN 'PHONE_ON' WHEN 'MOCK_ON' THEN 'MOCK_OFF' END)
           AND NOT (n.kind IN ('APP_CLOSED', 'TRACKING_OFF', 'LOGOUT', 'PHONE_OFF') AND EXISTS (
                 SELECT 1 FROM core.shipment_note a WHERE a.shipment_id = s.id AND a.kind = 'ALIVE' AND a.at > n.at))
           AND (n.kind = 'MOCK_ON' OR NOT EXISTS (SELECT 1 FROM core.shipment_position x
                 WHERE x.shipment_id = s.id AND x.recorded_at > n.at + interval '1 minute'))
         ORDER BY n.at DESC LIMIT 1) w ON true`, { item: `s.id || ':' || w.at`, day: local('w.at') }),
  },
  {
    key: 'late-shipment', roles: MOVE, to: '/viagens', tone: 'urgent',
    title: ['embarque atrasado', 'embarques atrasados'],
    detail: 'Passou da hora prevista de chegada.',
    open: (ref) => `/viagens/${ref}`,
    sql: trips(`${SHIPMENTS} AND s.status = 'DISPATCHED' AND s.expected_arrival < now()`,
      { item: `s.id || ':' || s.expected_arrival`, day: local('s.expected_arrival') }),
  },
  {
    key: 'no-gta', roles: MOVE, to: '/gta', tone: 'urgent',
    title: ['viagem sem GTA', 'viagens sem GTA'],
    detail: 'Informe o número da guia.',
    open: toShipment,
    sql: trips(`${SHIPMENTS} AND s.status = 'DISPATCHED' AND s.gta_number IS NULL`,
      { item: 's.id', day: local('s.dispatched_at') }),
  },
  {
    key: 'gta-expiring', roles: MOVE, to: '/gta', tone: 'warn',
    title: ['GTA vencida ou vencendo', 'GTAs vencidas ou vencendo'],
    detail: `Viagem ainda aberta com guia que vence em até ${days(settings['alerts.gtaDays'])}.`,
    open: toShipment,
    sql: trips(`${SHIPMENTS} AND s.status = 'DISPATCHED'
      JOIN read_model.gta_record g ON g.shipment_id = s.id AND g.active AND g.valid_until <= p.today + p.gta_days`,
    { item: `s.id || ':' || g.valid_until`, day: 'g.valid_until', late: 'g.valid_until < p.today' }),
  },
  {
    key: 'missing-arrival', roles: MOVE, to: '/embarques', tone: 'urgent',
    title: ['animal faltou na chegada', 'animais faltaram na chegada'],
    detail: 'Procure o animal e dê a entrada ou a baixa.',
    open: toShipment,
    sql: things(`${SHIPMENTS} AND s.status = 'RECEIVED_WITH_DISCREPANCY'
      JOIN core.shipment_animal sa ON sa.shipment_id = s.id AND sa.discrepancy = 'MISSING'
      JOIN read_model.animal_state st ON st.animal_id = sa.animal_id AND st.lifecycle_status = 'IN_TRANSIT'`, {
      item: `s.id || ':' || sa.animal_id`, day: local('s.received_at'),
      label: tag('sa.animal_id'), ref: 's.id',
    }),
  },
  {
    key: 'conflicts', roles: FARM.filter((role) => role !== 'CERT'), to: '/pendencias', tone: 'warn',
    title: ['registro do campo recusado', 'registros do campo recusados'],
    detail: 'Confira e resolva.',
    wide: true,
    sql: things(`JOIN core.device d ON d.organization_id = p.org
      JOIN core.ingestion_verdict v ON v.device_id = d.id
      JOIN core.sync_conflict c ON c.event_id = v.event_id AND c.resolution_status = 'OPEN'
       AND ${conflictInFarms('p.farms', 'p.actor')}`, { item: 'c.id', day: local('c.created_at') }),
  },
  {
    key: 'late-vaccine', roles: FARM, to: '/calendario', tone: 'warn',
    title: ['animal com vacina atrasada', 'animais com vacina atrasada'],
    detail: 'Pelo calendário da fazenda.',
    open: toAnimal,
    // Regra: ativo na fazenda, sexo e idade (meses completos) dentro da faixa,
    // sem dose do produto, ou última dose há repeat_days ou mais (igual ao /v1/health/calendar).
    sql: `SELECT h.id::text, h.name, (a.id || ':' || COALESCE(dose.day::text, 'nunca'))::text,
        COALESCE(dose.day + h.repeat_days, ${local('h.created_at')}), false, ${tag('a.id')}, a.id::text
      FROM p
      JOIN core.health_protocol h ON h.organization_id = p.org AND h.active
       AND (h.property_id IS NULL OR h.property_id = p.prop)
      JOIN read_model.animal_state s ON s.current_property_id = p.prop
       AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
      JOIN core.animal a ON a.id = s.animal_id AND (h.sex IS NULL OR a.sex = h.sex)
      LEFT JOIN dose ON dose.animal_id = a.id AND dose.product_ref = h.product_code
     WHERE (h.min_age_months IS NULL OR a.birth_date <= p.today - make_interval(months => h.min_age_months))
       AND (h.max_age_months IS NULL OR CASE WHEN ${isBrucellosis('h.product_code')}
              THEN p.today < ${completesOn('a.birth_date', 'h.max_age_months')}
              ELSE a.birth_date > p.today - make_interval(months => h.max_age_months + 1) END)
       AND (dose.day IS NULL OR dose.day + h.repeat_days <= p.today)`,
  },
  {
    key: 'pending-exam', roles: FARM, to: '/exames', tone: 'warn',
    title: [`exame esperando resultado há ${days(settings['alerts.examDays'])} ou mais`,
      `exames esperando resultado há ${days(settings['alerts.examDays'])} ou mais`],
    detail: 'Cobre o laboratório ou informe o resultado.',
    open: toAnimal,
    sql: animals(`${HERD}
      JOIN read_model.health_record h ON h.animal_id = a.id AND h.exam_result = 'PENDING'
       AND (h.occurred_at AT TIME ZONE p.tz)::date <= p.today - p.exam_days
     WHERE NOT EXISTS (SELECT 1 FROM read_model.health_record r WHERE r.result_of = h.event_id)`,
    { item: 'h.event_id', day: local('h.occurred_at') }),
  },
  {
    key: 'quarantine', roles: FARM, to: '/rebanho?situacao=quarentena', tone: 'warn',
    title: ['animal em quarentena', 'animais em quarentena'],
    detail: 'Separado até a liberação.',
    open: toAnimal,
    sql: animals(`${HERD}
      LEFT JOIN LATERAL (SELECT e.id, e.occurred_at FROM core.event e
        WHERE e.animal_id = a.id AND e.event_type = 'QUARANTINE' ORDER BY e.occurred_at DESC LIMIT 1) q ON true
      WHERE s.quarantined`, { item: `a.id || ':' || COALESCE(q.id::text, '')`, day: local('q.occurred_at') }),
  },
  {
    key: 'calving', roles: FARM, to: '/reproducao', tone: 'info',
    title: [`parto previsto para ${next(settings['alerts.calvingDays'])}`,
      `partos previstos para ${next(settings['alerts.calvingDays'])}`],
    detail: 'Deixe a fêmea em lugar fácil de olhar.',
    open: toAnimal,
    // Parto registrado ou exame mais novo desfaz a previsão anterior.
    sql: `SELECT NULL::text, NULL::text, (last.animal_id || ':' || last.expected_calving)::text, last.expected_calving,
        false, ${tag('last.animal_id')}, last.animal_id::text
      FROM p, LATERAL (
        SELECT DISTINCT ON (r.animal_id) r.animal_id, r.event_type, r.result, r.expected_calving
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
    open: toAnimal,
    sql: animals(`${HERD} AND s.withdrawal_until > now() AND s.withdrawal_until <= now() + make_interval(days => p.withdrawal_days)`,
      { item: `a.id || ':' || s.withdrawal_until`, day: local('s.withdrawal_until') }),
  },
  {
    key: 'silent-devices', roles: DEVICES, to: '/aparelhos', tone: 'warn',
    title: [`aparelho sem dar sinal há ${days(settings['alerts.silentDeviceDays'])}`,
      `aparelhos sem dar sinal há ${days(settings['alerts.silentDeviceDays'])}`],
    detail: 'Pode haver registro guardado só no celular.',
    wide: true,
    sql: things(`JOIN core.device d ON d.organization_id = p.org AND d.kind = 'MOBILE'
      AND d.status = 'ACTIVE' AND d.released_at IS NULL AND d.last_seen_at < now() - make_interval(days => p.silent_days)
      AND ${deviceInFarms('p.farms', 'p.actor')}`, {
      item: `d.id || ':' || ${local('d.last_seen_at')}`, day: local('d.last_seen_at'),
      label: `COALESCE(d.label, d.model, 'Celular')`,
    }),
  },
  {
    key: 'blocked-phone', roles: DEVICES, to: '/aparelhos', tone: 'urgent',
    title: ['celular bloqueado tentou entrar', 'celulares bloqueados tentaram entrar'],
    detail: 'Veja quem tentou e, se for o caso, fale com a pessoa ou libere o celular.',
    wide: true,
    sql: things(`JOIN core.device d ON d.organization_id = p.org AND d.kind = 'MOBILE'
      AND d.status <> 'ACTIVE' AND ${deviceInFarms('p.farms', 'p.actor')}
      CROSS JOIN LATERAL (SELECT max(a.at) AS at FROM core.audit_log a
        WHERE a.device_id = d.id AND a.action = 'DEVICE_REFUSED'
          AND a.at >= d.revoked_at AND a.at > now() - interval '7 days') t
      WHERE t.at IS NOT NULL`, {
      item: `d.id || ':' || ${local('t.at')}`, day: local('t.at'),
      label: `COALESCE(d.label, d.model, 'Celular')`,
    }),
  },
  {
    key: 'documents', roles: FARM, to: '/documentos', tone: 'warn',
    title: ['documento vencido ou vencendo', 'documentos vencidos ou vencendo'],
    detail: `Vence em até ${days(settings['alerts.documentDays'])}.`,
    wide: true,
    // Versão substituída não conta. GTA de viagem aberta já tem aviso próprio.
    sql: expiring(`JOIN core.document d ON d.organization_id = p.org AND d.document_class <> 'GTA'
      AND ${documentInFarms('p.farms', 'p.actor')}
      AND NOT EXISTS (SELECT 1 FROM core.document n WHERE n.previous_version_id = d.id)`, 'd.valid_until', 'd.id', 'd.title'),
  },
  {
    key: 'driver-license', roles: FARM, to: '/frota?aba=motoristas', tone: 'warn',
    title: ['CNH vencida ou vencendo', 'CNHs vencidas ou vencendo'],
    detail: `Vence em até ${days(settings['alerts.documentDays'])}.`,
    wide: true,
    sql: expiring('JOIN core.driver d ON d.organization_id = p.org AND d.active', 'd.license_valid_until', 'd.id', 'd.name'),
  },
  {
    key: 'vehicle-license', roles: FARM, to: '/frota', tone: 'warn',
    title: ['licenciamento vencido ou vencendo', 'licenciamentos vencidos ou vencendo'],
    detail: `Veículos com prazo em até ${days(settings['alerts.documentDays'])}.`,
    wide: true,
    sql: expiring('JOIN core.vehicle v ON v.organization_id = p.org AND v.active', 'v.license_valid_until', 'v.id', 'v.plate'),
  },
  {
    key: 'rntrc', roles: FARM, to: '/parceiros', tone: 'warn',
    title: ['RNTRC vencido ou vencendo', 'RNTRCs vencidos ou vencendo'],
    detail: `Registro de transportador com prazo em até ${days(settings['alerts.documentDays'])}.`,
    wide: true,
    sql: expiring('JOIN core.partner c ON c.organization_id = p.org AND c.active', 'c.rntrc_valid_until', 'c.id', 'c.name'),
  },
  {
    key: 'no-chip', roles: FARM, to: '/rebanho?situacao=sem-chip', tone: 'info',
    title: ['animal sem chip', 'animais sem chip'],
    detail: 'Coloque o brinco eletrônico no próximo manejo.',
    open: toAnimal,
    sql: animals(`${HERD} WHERE NOT EXISTS (SELECT 1 FROM core.animal_identifier i
      WHERE i.animal_id = a.id AND i.active AND i.identifier_type = 'RFID')`, { item: 'a.id', day: local('a.created_at') }),
  },
  {
    key: 'no-official', roles: FARM, to: '/rebanho?situacao=sem-oficial', tone: 'info',
    title: ['animal sem número oficial', 'animais sem número oficial'],
    detail: 'Veja em Relatórios a lista para a certificadora.',
    open: toAnimal,
    sql: animals(`${HERD} AND a.official_animal_id IS NULL`, { item: 'a.id', day: local('a.created_at') }),
  },
  {
    key: 'no-weight', roles: FARM, to: '/rebanho?situacao=sem-peso', tone: 'info',
    title: [`animal sem pesagem há mais de ${days(settings['alerts.noWeightDays'])}`,
      `animais sem pesagem há mais de ${days(settings['alerts.noWeightDays'])}`],
    detail: 'Inclui os que nunca foram pesados.',
    open: toAnimal,
    sql: animals(`${HERD} AND (s.last_weight_at IS NULL OR s.last_weight_at < now() - make_interval(days => p.no_weight_days))`,
      { item: `a.id || ':' || COALESCE(${local('s.last_weight_at')}::text, 'nunca')`, day: local('s.last_weight_at') }),
  },
  {
    // Um mês antes de 10/07 e de 10/01. O sistema não sabe se o papel já foi entregue.
    key: 'brucellosis-proof', roles: ['PROD', 'TECN', 'VETE', 'ADMO', 'ADMP'],
    to: '/relatorios?relatorio=brucellosis', tone: 'warn',
    title: ['bezerra vacinada contra brucelose para comprovar no órgão',
      'bezerras vacinadas contra brucelose para comprovar no órgão'],
    detail: 'Imprima o comprovante e confirme o prazo no órgão do seu estado.',
    open: toAnimal,
    sql: `SELECT w.deadline::text, 'até ' || to_char(w.deadline, 'DD/MM/YYYY'), (a.id || ':' || w.deadline)::text,
        w.deadline, false, ${tag('a.id')}, a.id::text
      FROM p
      JOIN LATERAL (
        SELECT d AS deadline, (d - 9) AS finish, ((d - 9) - interval '6 months')::date AS start
          FROM (SELECT make_date(y, m, 10) AS d
                  FROM generate_series(extract(year FROM p.today)::int, extract(year FROM p.today)::int + 1) y,
                       unnest(ARRAY[1, 7]) m) days
         WHERE p.today BETWEEN d - 30 AND d
      ) w ON true
      JOIN LATERAL (
        SELECT DISTINCT h.animal_id AS id
          FROM core.event e
          JOIN read_model.health_record h ON h.event_id = e.id AND h.record_type = 'VACCINATION'
          JOIN core.vet_product v ON v.code = h.product_ref AND v.target = 'BRUCELLOSIS'
         WHERE e.organization_id = p.org AND e.property_id = p.prop
           AND (e.occurred_at AT TIME ZONE p.tz)::date >= w.start
           AND (e.occurred_at AT TIME ZONE p.tz)::date < w.finish
      ) a ON true`,
  },
  // Sem peso de venda escolhido não há o que avisar.
  ...(settings['herd.targetWeightKg'] === null ? [] : [{
    key: 'sale-weight', roles: FARM, to: '/rebanho', tone: 'info' as const,
    title: ['animal chegou no peso de venda', 'animais chegaram no peso de venda'] as [string, string],
    detail: `Última pesagem de ${settings['herd.targetWeightKg']} kg ou mais, fora de carência e quarentena.`,
    open: toAnimal,
    sql: animals(`${HERD} AND s.lifecycle_status = 'ACTIVE' AND NOT s.quarantined
      AND (s.withdrawal_until IS NULL OR s.withdrawal_until <= now()) AND s.last_weight_kg >= p.sale_kg`,
    { item: 'a.id', day: local('s.last_weight_at') }),
  }]),
];

/** Área da página que cada aviso abre: quem não vê a página não recebe o aviso. */
const AREA: Record<string, Area> = {
  '/avisos': 'NOTICES', '/tarefas': 'NOTICES', '/pendencias': 'NOTICES', '/exames': 'HEALTH', '/calendario': 'HEALTH',
  '/viagens': 'SHIPMENTS', '/gta': 'SHIPMENTS', '/embarques': 'SHIPMENTS', '/frota': 'SHIPMENTS',
  '/rebanho': 'HERD', '/reproducao': 'REPRODUCTION', '/aparelhos': 'PEOPLE',
  '/documentos': 'DOCUMENTS', '/parceiros': 'REGISTRY', '/relatorios': 'REPORTS',
};

/** As regras que esta pessoa recebe. */
/**
 * O que o plano cala. NOT_USE: aviso para fazer algo que o cliente não tem.
 * HIDE: aviso sobre algo em andamento, que só some se a parte sumir. Carência e
 * quarentena são situação do animal e avisam sempre.
 */
const BY_PLAN: Record<string, [Resource, 'HIDE' | 'NOT_USE']> = {
  'late-vaccine': ['HEALTH', 'NOT_USE'], 'positive-exam': ['HEALTH', 'HIDE'], 'pending-exam': ['HEALTH', 'HIDE'],
  'late-shipment': ['SHIPMENTS', 'HIDE'], 'missing-arrival': ['SHIPMENTS', 'HIDE'],
  'no-gta': ['FLEET', 'HIDE'], 'gta-expiring': ['FLEET', 'HIDE'],
  'driver-license': ['FLEET', 'NOT_USE'], 'vehicle-license': ['FLEET', 'NOT_USE'], rntrc: ['FLEET', 'NOT_USE'],
  documents: ['DOCUMENTS', 'NOT_USE'], calving: ['REPRODUCTION', 'HIDE'],
  'no-chip': ['CHIP', 'NOT_USE'], 'no-official': ['REPORTS', 'NOT_USE'],
  'brucellosis-proof': ['REPORTS', 'HIDE'],
};

const silenced = (plan: AuthPrincipal['plan'], key: string) => {
  const [resource, when] = BY_PLAN[key] ?? [];
  return !!resource && (when === 'HIDE' ? planHides(plan, resource) : stateOf(plan, resource) !== 'USE');
};

/** Não acende pendência que a pessoa não abre. Os tipos são nomes fixos do catálogo. */
function reachable(rule: Rule, hidden: string[]): Rule {
  if (rule.key !== 'conflicts' || !hidden.length) return rule;
  return { ...rule, sql: `${rule.sql}
       AND NOT COALESCE(c.detail->>'eventType' IN (${hidden.map((type) => `'${type}'`).join(', ')}), false)` };
}

export function rulesOf({ grants, plan }: AuthPrincipal, settings: Settings): Rule[] {
  const hidden = conflictsHidden({ grants, plan });
  // Peão sem embarque que também dirige é avisado das viagens dele, e do resto como peão.
  const drives = onlyDrives({ roles: rolesIn(grants, 'SHIPMENTS', 'READ') });
  // O comprovante é de sanidade: plano que esconde a sanidade não abre o relatório.
  return rulesFor(settings).filter((rule) => !silenced(plan, rule.key)
    && !(rule.key === 'brucellosis-proof' && planHides(plan, 'HEALTH'))).flatMap((rule) => {
    if (drives && DRIVER_RULES.includes(rule.key)) {
      return [{ ...rule, sql: rule.sql.replace(SHIPMENTS, DRIVES), open: (ref: string) => `/viagens/${ref}` }];
    }
    const area = AREA[rule.to.split('?')[0]!];
    const roles = rolesIn(grants, area ?? 'FREE', 'READ');
    return rule.roles.some((role) => roles.includes(role)) && !(drives && area === 'SHIPMENTS') ? [reachable(rule, hidden)] : [];
  });
}
