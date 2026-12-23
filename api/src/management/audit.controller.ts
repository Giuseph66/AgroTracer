import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { hiddenFor } from '../plans/plan';
import { requireAllFarms, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { matchesAll, pageSizeOf, searchWords } from '../database/search';

type Scoped = { user: AuthPrincipal };

const READERS = ['PROD', 'AUDI', 'ADMO', 'ADMP'];

/**
 * O que pode sair do detalhe de uma mudança. O livro guarda coisas que a tela
 * não precisa (e-mail, por exemplo): o que não está aqui não sai da API.
 */
const DETAIL = [
  'name', 'label', 'plate', 'changed', 'fields', 'before', 'after', 'passwordChanged', 'emailChanged',
  'phoneChanged', 'uiMode', 'twoStepReset', 'properties', 'reason', 'roles', 'status', 'outcome',
  'note', 'type', 'kind', 'support', 'how', 'other', 'trips',
];
/** O mesmo para o que foi registrado no campo: posição, preço e assinatura ficam de fora. */
const PAYLOAD = [
  'weightKg', 'note', 'notes', 'reason', 'paddockId', 'toLot', 'lot', 'herdLot', 'productRef', 'dosage',
  'sex', 'breedCode', 'birthDate', 'visualTagNumber', 'rfidCode', 'secondaryRfidCode', 'officialNumber',
  'newIdentifier', 'causeCategory', 'causeDetail', 'purpose', 'kind', 'place', 'loadedCount',
  'expectedCount', 'score', 'meaning', 'documentClass', 'examType', 'result', 'condition', 'diagnosis',
  'diet', 'expectedCalving', 'semenRef', 'sireRef', 'carcassWeightKg', 'cutName', 'outputWeightKg',
  'gtaNumber', 'gtaUf', 'correctedFields', 'animalIds', 'readAnimalIds',
];

const only = (value: unknown, keys: string[]) => value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).filter(([key]) => keys.includes(key)))
  : null;

/**
 * Tudo o que mexeu, numa linha do tempo: mudanças de cadastro e acesso, o que
 * foi registrado no campo e no site, entradas de aparelho e o que o sistema
 * recusou. `$1` é a organização; `$2`, os registros de área que a pessoa não vê.
 */
const BOOK = `
  SELECT CASE WHEN l.action IN ('DEVICE_ENTERED', 'SITE_ENTERED') THEN 'entry' ELSE 'admin' END AS source,
         l.id::text AS id, l.action, l.at, NULL::timestamptz AS received_at, l.actor_id,
         l.device_id, lower(l.origin) AS origin, l.target_type, l.target_id,
         l.detail, NULL::jsonb AS payload, NULL::jsonb AS previous
    FROM core.audit_log l
   WHERE l.organization_id = $1
  UNION ALL
  SELECT 'field', e.id::text, e.event_type, e.occurred_at, e.received_at, e.actor_id,
         e.device_id, CASE d.kind WHEN 'WEB' THEN 'site' ELSE 'app' END,
         CASE WHEN e.animal_id IS NULL THEN e.subject_type ELSE 'ANIMAL' END,
         COALESCE(e.animal_id, e.subject_id)::text,
         '{}'::jsonb, p.canonical_json, old.canonical_json
    FROM core.event e
    JOIN core.device d ON d.id = e.device_id
    LEFT JOIN core.event_payload p ON p.event_id = e.id
    LEFT JOIN core.event_payload old ON old.event_id = e.correction_of
   WHERE e.organization_id = $1 AND NOT (e.event_type = ANY($2::text[]))
  UNION ALL
  SELECT 'entry', c.id::text, 'DEVICE_ENTERED', c.used_at, NULL, c.user_id,
         c.used_device_id, 'app', 'DEVICE', c.used_device_id::text,
         '{"how":"code"}'::jsonb, NULL, NULL
    FROM core.pairing_code c
   WHERE c.organization_id = $1 AND c.used_at IS NOT NULL
  UNION ALL
  SELECT 'refused', c.id::text, c.detail->>'eventType', c.created_at, NULL, a.id,
         d.id, CASE d.kind WHEN 'WEB' THEN 'site' ELSE 'app' END,
         CASE WHEN c.detail->>'animalId' IS NULL THEN NULL ELSE 'ANIMAL' END, c.detail->>'animalId',
         jsonb_build_object('type', c.conflict_type), c.detail->'payload', NULL
    FROM core.sync_conflict c
    JOIN core.ingestion_verdict v ON v.event_id = c.event_id
    JOIN core.device d ON d.id = v.device_id
    LEFT JOIN core.app_user a ON a.id::text = c.detail->>'actorId' AND a.organization_id = d.organization_id
   WHERE d.organization_id = $1
     AND NOT COALESCE(c.detail->>'eventType' = ANY($2::text[]), false)`;

const isUuid = (value?: string) => !!value && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const isDay = (value?: string) => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

/** "Quem mexeu" (Doc 7 — Auditoria). */
@Controller('audit')
export class AuditController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async list(@Req() request: Scoped, @Query() query: Record<string, string | undefined>) {
    const { user } = this.reader(request);
    const page = Math.min(Math.max(Math.trunc(Number(query.page)) || 1, 1), 100_000);
    const pageSize = query.pageSize ? pageSizeOf(query.pageSize) : 300;
    const { rows } = await this.pool.query(
      `WITH book AS (${BOOK})
       SELECT b.source, b.id, b.action, b.at, b.received_at AS "receivedAt", b.actor_id AS "actorId",
              actor.name AS "actorName",
              -- feito por quem é da plataforma, não por gente da fazenda
              COALESCE(actor.organization_id <> $1, false) AS "bySupport",
              b.origin, device.id AS "deviceId", COALESCE(device.label, device.model) AS "deviceName",
              b.target_type AS "targetType", b.target_id AS "targetId",
              COALESCE(person.name, thing.label, thing.model, tag.visual_tag_number) AS "targetName",
              b.detail, b.payload, b.previous, count(*) OVER ()::int AS total
         FROM book b
         LEFT JOIN core.app_user actor ON actor.id = b.actor_id
         LEFT JOIN core.device device
           ON device.id = b.device_id AND device.organization_id = $1 AND device.kind = 'MOBILE'
         LEFT JOIN core.app_user person ON b.target_type = 'USER' AND person.id::text = b.target_id
         LEFT JOIN core.device thing ON b.target_type = 'DEVICE' AND thing.id::text = b.target_id
         LEFT JOIN core.animal_identifier tag ON b.target_type = 'ANIMAL' AND tag.animal_id::text = b.target_id
           AND tag.active AND tag.identifier_type = 'VISUAL'
        WHERE ($3::text IS NULL OR b.source = $3)
          AND ($4::text IS NULL OR b.action = $4)
          AND ($5::text IS NULL OR b.origin = $5)
          AND ($6::uuid IS NULL OR b.actor_id = $6)
          AND ($7::date IS NULL OR (b.at AT TIME ZONE $9)::date >= $7::date)
          AND ($8::date IS NULL OR (b.at AT TIME ZONE $9)::date <= $8::date)
          AND ($10::boolean IS NOT TRUE OR actor.organization_id <> $1)
          AND ($11::uuid IS NULL OR b.device_id = $11)
          AND ${matchesAll('$12', [
            'actor.name', 'person.name', 'thing.label', 'tag.visual_tag_number', 'device.label',
            `b.detail->>'name'`, `b.detail->>'label'`, `b.detail->>'plate'`, `b.detail->>'reason'`,
            `b.payload->>'note'`, `b.payload->>'herdLot'`,
          ])}
        ORDER BY b.at DESC, b.id DESC
        LIMIT ${pageSize} OFFSET $13`,
      [
        user.organizationId, hiddenFor(user),
        ['admin', 'field', 'entry', 'refused'].includes(query.source ?? '') ? query.source : null,
        /^[A-Z_]{3,60}$/.test(query.action ?? '') ? query.action : null,
        ['site', 'app'].includes(query.origin ?? '') ? query.origin : null,
        isUuid(query.actor) ? query.actor : null,
        isDay(query.from) ? query.from : null, isDay(query.to) ? query.to : null,
        user.timeZone, query.support === '1', isUuid(query.device) ? query.device : null,
        searchWords(query.q), (page - 1) * pageSize,
      ],
    );
    return {
      data: rows.map(({ total: _total, ...row }) => ({
        ...row,
        detail: only(row.detail, DETAIL) ?? {},
        payload: only(row.payload, PAYLOAD),
        previous: only(row.previous, PAYLOAD),
      })),
      total: rows[0]?.total ?? 0,
      page,
      pageSize,
    };
  }

  /** Quem e o quê aparecem no livro, para montar os filtros. */
  @Get('options')
  async options(@Req() request: Scoped) {
    const { user } = this.reader(request);
    const { rows: [found] } = await this.pool.query(
      `WITH book AS (${BOOK})
       SELECT ARRAY(SELECT DISTINCT action FROM book WHERE action IS NOT NULL) AS actions,
              (SELECT COALESCE(json_agg(json_build_object('id', u.id, 'name', u.name) ORDER BY lower(u.name)), '[]')
                 FROM core.app_user u WHERE u.id IN (SELECT actor_id FROM book)) AS people`,
      [user.organizationId, hiddenFor(user)]);
    return { data: found };
  }

  private reader(request: Scoped) {
    requireRole(request.user, READERS);
    requireAllFarms(request.user);
    return request;
  }
}
