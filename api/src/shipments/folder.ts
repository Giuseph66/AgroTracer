import { Settings } from '../settings/settings.service';

/**
 * Pasta em preparo ou descartada é plano de quem expede, e só dele: destino,
 * motorista e chave de integração só enxergam o que já saiu. Vale a data de
 * saída, não a situação, porque a pasta descartada fica como cancelada.
 */
export const departed = (alias = 's') => `${alias}.dispatched_at IS NOT NULL`;

/** Animais do embarque `s`; o lido a mais na chegada não era da carga. */
const LISTED = `(SELECT COALESCE(array_agg(sa.animal_id), '{}') FROM core.shipment_animal sa
  WHERE sa.shipment_id = s.id AND sa.discrepancy IS DISTINCT FROM 'EXCESS')`;

/** Documentos da origem presos ao embarque `s`, já na versão mais nova de cada um. */
export const FOLDER_DOCUMENTS = `(
  WITH RECURSIVE version AS (
    SELECT d.id, l.occurred_at AS linked_at
      FROM read_model.document_link l
      JOIN core.document d ON d.id = l.document_id
      JOIN core.property owner ON owner.id = s.origin_property_id AND owner.organization_id = d.organization_id
     WHERE l.subject_type = 'SHIPMENT' AND l.subject_id = s.id
    UNION
    SELECT n.id, v.linked_at FROM version v JOIN core.document n ON n.previous_version_id = v.id
  )
  SELECT d.id, d.document_class, d.title, d.file_name, d.mime_type, d.size_bytes, d.number, d.extracted,
         min(v.linked_at) AS linked_at
    FROM version v JOIN core.document d ON d.id = v.id
   WHERE NOT EXISTS (SELECT 1 FROM core.document n WHERE n.previous_version_id = d.id)
   GROUP BY d.id)`;

/** Nota do embarque `s`: a última presa, com o que se leu do XML. */
export const INVOICE = `(SELECT json_build_object('number', COALESCE(f.extracted->>'number', f.number),
    'headCount', (f.extracted->>'headCount')::int)
  FROM ${FOLDER_DOCUMENTS} f WHERE f.document_class = 'INVOICE'
  -- o XML diz mais que a foto da mesma nota
  ORDER BY f.extracted IS NULL, f.linked_at DESC LIMIT 1)`;

/**
 * Última conferência do caminhão. `list` são os animais que ela precisa cobrir:
 * os da pasta ou, na saída, os que o registro diz que foram.
 */
export const loading = (list = LISTED) => `(SELECT json_build_object(
    'loaded', c.loaded_count, 'expected', c.expected_count, 'listed', cardinality(${list}),
    'staying', CASE WHEN jsonb_typeof(p.canonical_json->'animalIds') = 'array' THEN (
      SELECT count(*)::int FROM unnest(${list}) listed(id)
       WHERE NOT (p.canonical_json->'animalIds') @> to_jsonb(listed.id::text)) END,
    -- relógio do aparelho adiantado não pode validar conferência antiga
    'fresh', s.animals_changed_at IS NULL OR
      LEAST(c.occurred_at, e.received_at) >= date_trunc('milliseconds', s.animals_changed_at))
  FROM read_model.shipment_checkpoint c
  JOIN core.event e ON e.id = c.event_id
  LEFT JOIN core.event_payload p ON p.event_id = c.event_id
 WHERE c.shipment_id = s.id AND c.kind = 'LOADED'
 ORDER BY c.occurred_at DESC, c.event_id DESC LIMIT 1)`;

export type Loading = {
  loaded: number; expected: number; listed: number;
  /** Quantos da lista não subiram; nulo quando a conferência só contou. */
  staying: number | null;
  fresh: boolean;
};

/**
 * Com a lista de quem subiu, vale enquanto ela for igual à da pasta: tirar quem
 * ficou para trás não obriga a conferir de novo. Só com a contagem, qualquer
 * mudança na lista derruba a conferência.
 */
export function loadingHolds(loading: Loading | null): boolean {
  if (!loading) return false;
  return loading.staying !== null
    ? loading.staying === 0 && loading.loaded === loading.listed
    : loading.fresh && loading.loaded === loading.expected && loading.expected === loading.listed;
}

/** Animal da pasta que não embarca mais: morreu, foi vendido ou já saiu. */
export const GONE = `(st.animal_id IS NULL OR st.current_property_id IS DISTINCT FROM s.origin_property_id
  OR st.lifecycle_status NOT IN ('ACTIVE', 'QUARANTINED'))`;
/** R18: quarentena e carência barram só o abate. */
export const BLOCKED = `(s.purpose = 'ABATE' AND (st.quarantined OR st.withdrawal_until > now()))`;
export const SHARED = `EXISTS (SELECT 1 FROM core.shipment_animal oa JOIN core.shipment o ON o.id = oa.shipment_id
  WHERE oa.animal_id = sa.animal_id AND o.id <> s.id AND o.status = 'DRAFT'
    AND o.origin_property_id = s.origin_property_id)`;

/** Fatos de onde saem as etapas do embarque `s`, com a guia em `g`. `zone` é o fuso. */
export const facts = (zone: string) => `json_build_object(
  'animals', (SELECT json_build_object('count', count(*)::int,
      'gone', count(*) FILTER (WHERE s.dispatched_at IS NULL AND ${GONE})::int,
      'blocked', count(*) FILTER (WHERE s.dispatched_at IS NULL AND NOT ${GONE} AND ${BLOCKED})::int,
      'shared', count(*) FILTER (WHERE s.status = 'DRAFT' AND ${SHARED})::int)
    FROM core.shipment_animal sa LEFT JOIN read_model.animal_state st ON st.animal_id = sa.animal_id
   WHERE sa.shipment_id = s.id AND sa.discrepancy IS DISTINCT FROM 'EXCESS'),
  'gtaExpired', COALESCE(g.valid_until <
    (COALESCE(s.dispatched_at, now()) AT TIME ZONE ${zone})::date, false),
  'invoice', ${INVOICE},
  'loading', ${loading()})`;

export type Facts = {
  animals: { count: number; gone: number; blocked: number; shared: number };
  gtaExpired: boolean;
  invoice: { number: string | null; headCount: number | null } | null;
  loading: Loading | null;
};

export type StepKey = 'ANIMALS' | 'TRUCK' | 'GTA' | 'INVOICE' | 'LOADED' | 'DEPARTED';
export type Step = {
  key: StepKey;
  done: boolean;
  /** Sem isto a pasta não sai. */
  required: boolean;
  detail: string | null;
  /** Não impede: é para alguém conferir. */
  warning: string | null;
  /** A organização desligou esta cobrança nos ajustes. */
  optional: boolean;
};

export type FolderRow = {
  status: string;
  destinationPropertyId: string | null;
  destinationPartnerId: string | null;
  purpose: string | null;
  vehicleId: string | null;
  vehiclePlate: string | null;
  driverId: string | null;
  gtaNumber: string | null;
  gtaUf: string | null;
  gta: { validUntil: string | null; animalCount: number | null } | null;
  dispatchedAt: Date | null;
};

const animals = (count: number) => `${count} ${count === 1 ? 'animal' : 'animais'}`;
const day = (iso: string) => iso.split('-').reverse().join('/');
const differs = (what: string, said: number | null | undefined, count: number) =>
  typeof said === 'number' && said !== count ? `${what} diz ${said} e a carga tem ${count}.` : null;

/** O que falta para a pasta sair, em palavras; o mesmo texto na tela e na recusa (ERR-MOV-009). */
export const MISSING: Record<'GTA' | 'INVOICE' | 'LOADED', string> = {
  GTA: 'informar a GTA',
  INVOICE: 'anexar a nota fiscal',
  LOADED: 'conferir o carregamento',
};

/** Etapas da pasta, na ordem em que o caminhão passa por elas. */
export function stepsOf(row: FolderRow, facts: Facts, settings: Settings): Step[] {
  const draft = row.status === 'DRAFT';
  const { count, gone, blocked, shared } = facts.animals;
  const { loading, invoice } = facts;
  const truck = !!(row.vehicleId || row.vehiclePlate);
  const must = (setting: string) => draft && setting === 'BLOCK';
  const guide = [row.gtaNumber, row.gtaUf].filter(Boolean).join(' ');
  const until = row.gta?.validUntil;

  const steps: Step[] = [
    {
      key: 'ANIMALS', done: count > 0 && gone === 0 && blocked === 0, required: draft, optional: false,
      detail: count ? animals(count) : null,
      warning: gone ? `${animals(gone)} não ${gone === 1 ? 'está' : 'estão'} mais na fazenda. Tire da pasta.`
        : blocked ? `${animals(blocked)} em quarentena ou carência não ${blocked === 1 ? 'vai' : 'vão'} para abate.`
          : shared ? `${animals(shared)} também ${shared === 1 ? 'está' : 'estão'} em outra pasta em preparo.` : null,
    },
    {
      key: 'TRUCK', done: truck && !!row.driverId, required: false, optional: false,
      detail: row.vehiclePlate ?? null,
      warning: truck === !!row.driverId ? null : truck ? 'Falta o motorista.' : 'Falta o caminhão.',
    },
    {
      key: 'GTA', done: !!guide && !facts.gtaExpired, required: must(settings['shipment.requireGta']), optional: false,
      detail: guide || null,
      warning: !guide ? null : facts.gtaExpired && until ? `A guia venceu em ${day(until)}.`
        : differs('A guia', row.gta?.animalCount, count),
    },
    {
      key: 'INVOICE', done: !!invoice, required: must(settings['shipment.requireInvoice']),
      optional: settings['shipment.requireInvoice'] === 'OFF',
      detail: invoice ? invoice.number ? `Nota ${invoice.number}` : 'Nota anexada' : null,
      warning: invoice ? differs('A nota', invoice.headCount, count) : null,
    },
    {
      key: 'LOADED', done: loadingHolds(loading), required: must(settings['shipment.requireLoaded']), optional: false,
      // Quem ficou e já saiu da pasta não é mais assunto desta etapa.
      detail: !loading ? null
        : loadingHolds(loading) ? `${animals(loading.loaded)} ${loading.loaded === 1 ? 'subiu' : 'subiram'}`
          : `${loading.loaded} de ${loading.expected} subiram`,
      warning: !loading || loadingHolds(loading) ? null
        : !loading.fresh ? 'A lista mudou depois da conferência. Confira de novo.'
          : loading.staying !== null ? `${animals(loading.staying)} não ${loading.staying === 1 ? 'subiu' : 'subiram'}.`
            : 'Nem todos subiram.',
    },
  ];
  const missing = [
    ...(row.destinationPropertyId || row.destinationPartnerId ? [] : ['escolher o destino']),
    ...(row.purpose ? [] : ['escolher a finalidade']),
    ...(steps[0]!.done ? [] : [count ? 'resolver os animais que não podem ir' : 'escolher os animais']),
    ...steps.filter((step) => step.required && !step.done && step.key in MISSING)
      .map((step) => MISSING[step.key as keyof typeof MISSING]),
  ];
  return [...steps, {
    key: 'DEPARTED', done: !!row.dispatchedAt, required: draft, optional: false,
    detail: draft && missing.length ? `Falta ${missing.join(', ')}.` : null, warning: null,
  }];
}
