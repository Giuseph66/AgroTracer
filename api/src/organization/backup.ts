import { Pool } from 'pg';

/**
 * Listas da cópia. Colunas escritas uma a uma: senha, código de entrada,
 * identificação do aparelho e os bytes dos documentos não saem. `$org` é a
 * organização de quem pediu; nada de outra entra.
 */
const MY_PROPERTIES = `(SELECT id FROM core.property WHERE organization_id = $org)`;
const MY_EVENTS = `(SELECT id FROM core.event WHERE organization_id = $org)`;
/** Gado que está nas fazendas da organização (ou sem fazenda, cadastrado por ela). */
const MY_ANIMALS = `(SELECT s.animal_id FROM read_model.animal_state s
   WHERE s.current_property_id IN ${MY_PROPERTIES}
      OR (s.current_property_id IS NULL AND EXISTS (
            SELECT 1 FROM core.event e WHERE e.animal_id = s.animal_id AND e.organization_id = $org)))`;
const MY_SHIPMENTS = `(SELECT id FROM core.shipment
   WHERE origin_property_id IN ${MY_PROPERTIES}
      -- pasta que ainda não saiu é só de quem a montou
      OR (dispatched_at IS NOT NULL AND destination_property_id IN ${MY_PROPERTIES}))`;

const SECTIONS: [string, string][] = [
  ['organizacao', `SELECT id, legal_name, trade_name, cnpj, org_type, phone, email, municipality, uf, created_at
     FROM core.organization WHERE id = $org`],
  ['pessoas', `SELECT u.id, u.name, u.email, u.status, u.created_at,
       (SELECT json_agg(b.role_code) FROM core.user_role_binding b
         WHERE b.user_id = u.id AND b.organization_id = $org
           AND (b.valid_to IS NULL OR b.valid_to > now())) AS roles,
       (SELECT json_agg(DISTINCT b.custom_role_id) FROM core.user_role_binding b
         WHERE b.user_id = u.id AND b.organization_id = $org AND b.custom_role_id IS NOT NULL
           AND (b.valid_to IS NULL OR b.valid_to > now())) AS custom_roles
     FROM core.app_user u WHERE u.organization_id = $org ORDER BY u.created_at`],
  // Papéis próprios com todas as versões: é o que explica o que cada um podia.
  ['papeis', `SELECT c.id, c.name, c.description, c.created_by, c.created_at, c.archived_at,
       (SELECT json_agg(json_build_object('base_roles', v.base_roles, 'limits', v.limits,
                 'valid_from', v.valid_from, 'valid_to', v.valid_to) ORDER BY v.valid_from)
          FROM core.custom_role_version v WHERE v.custom_role_id = c.id) AS versions
     FROM core.custom_role c WHERE c.organization_id = $org ORDER BY c.name, c.id`],
  ['aparelhos', `SELECT id, label, model, kind, status, enrolled_at, last_seen_at
     FROM core.device WHERE organization_id = $org ORDER BY enrolled_at`],
  ['propriedades', `SELECT id, name, municipality, uf, state_registration, official_property_code,
       lat, lon, active, ST_AsGeoJSON(geom)::json AS geom, created_at
     FROM core.property WHERE organization_id = $org ORDER BY created_at`],
  ['pastos', `SELECT id, property_id, name, ST_AsGeoJSON(geom)::json AS geom, version, active, created_at
     FROM core.paddock WHERE property_id IN ${MY_PROPERTIES} ORDER BY created_at`],
  ['parceiros', `SELECT id, kind, name, cnpj, municipality, uf, phone, inspection_code, rntrc,
       rntrc_valid_until, lat, lon, notes, active, created_at, updated_at
     FROM core.partner WHERE organization_id = $org ORDER BY created_at`],
  ['veiculos', `SELECT id, plate, kind, description, capacity_head, carrier_partner_id,
       license_valid_until, notes, active, created_at, updated_at
     FROM core.vehicle WHERE organization_id = $org ORDER BY created_at`],
  ['motoristas', `SELECT id, name, phone, license_category, license_valid_until, autonomous, rntrc,
       carrier_partner_id, notes, active, merged_into, created_at, updated_at
     FROM core.driver WHERE organization_id = $org ORDER BY created_at`],
  ['produtos', `SELECT code, name, kind, target, active_ingredient, withdrawal_slaughter_days,
       withdrawal_milk_days, active, created_at
     FROM core.vet_product WHERE organization_id = $org ORDER BY code`],
  ['calendario', `SELECT id, property_id, name, product_code, sex, min_age_months, max_age_months,
       repeat_days, active, created_at, updated_at
     FROM core.health_protocol WHERE organization_id = $org ORDER BY created_at`],
  ['animais', `SELECT a.id, a.official_animal_id, a.species_code, a.breed_code, a.sex, a.birth_date,
       a.birth_type, a.dam_id, a.sire_ref, a.created_at, s.lifecycle_status, s.current_property_id,
       s.current_paddock_id, s.current_herd_lot, s.last_weight_kg, s.last_weight_at,
       s.withdrawal_until, s.quarantined
     FROM core.animal a JOIN read_model.animal_state s ON s.animal_id = a.id
     WHERE a.id IN ${MY_ANIMALS} ORDER BY a.created_at, a.id`],
  // De animal que já saiu, só o que a própria organização colocou.
  ['identificadores', `SELECT id, animal_id, identifier_type, rfid_code, visual_tag_number,
       official_number, active, linked_at, unlinked_at, unlink_reason
     FROM core.animal_identifier
     WHERE animal_id IN ${MY_ANIMALS} OR link_event_id IN ${MY_EVENTS}
     ORDER BY linked_at, id`],
  ['fatos', `SELECT e.id, e.event_type, e.subject_type, e.subject_id, e.animal_id, e.property_id,
       e.occurred_at, e.recorded_at, e.actor_id, e.device_id, e.source_system, e.correction_of,
       e.corrected, e.payload_hash, p.canonical_json AS payload
     FROM core.event e LEFT JOIN core.event_payload p ON p.event_id = e.id
     WHERE e.organization_id = $org ORDER BY e.occurred_at, e.id`],
  // O aviso está em "fatos"; a resolução é anotação e não sai de nenhum evento.
  ['avisosResolvidos', `SELECT r.notice_id, r.resolved_by, r.resolved_at, r.note
     FROM core.notice_resolution r JOIN core.event e ON e.id = r.notice_id
     WHERE e.organization_id = $org ORDER BY r.resolved_at, r.notice_id`],
  // Pedido de trabalho: não sai de nenhum evento.
  ['tarefas', `SELECT id, property_id, title, assignee_id, paddock_id, animal_id, due_on, created_by,
       created_at, done_by, done_at, cancelled_by, cancelled_at
     FROM core.task WHERE organization_id = $org ORDER BY created_at, id`],
  // Anotação administrativa: não sai de nenhum evento.
  ['combinados', `SELECT id, partner_id, property_id, kind, happened_on, note, amount, due_on, correction_of,
       created_by, created_at, closed_by, closed_at, closing_note
     FROM core.partner_note WHERE organization_id = $org ORDER BY created_at, id`],
  // Rascunho de nota: anotação para a prévia, sem validade fiscal.
  ['rascunhosDeNota', `SELECT id, property_id, shipment_id, data, created_by, created_at, updated_by,
       updated_at, discarded_at
     FROM core.invoice_draft WHERE organization_id = $org ORDER BY created_at, id`],
  ['pedidosDeAjuda', `SELECT h.id, h.subject, h.opened_by, h.opened_at, h.closed_at,
       (SELECT json_agg(json_build_object('from_platform', m.from_platform, 'at', m.at, 'body', m.body) ORDER BY m.seq)
          FROM core.help_message m WHERE m.request_id = h.id) AS mensagens
     FROM core.help_request h WHERE h.organization_id = $org ORDER BY h.opened_at`],
  ['embarques', `SELECT s.id, s.origin_property_id, o.name AS origin_name, s.destination_property_id,
       d.name AS destination_name, s.destination_partner_id, s.carrier_partner_id, s.vehicle_id,
       s.driver_id, s.vehicle_plate, s.purpose, s.status, s.gta_number, s.gta_uf, s.expected_arrival,
       s.created_at, s.dispatched_at, s.received_at, s.cancelled_at,
       (SELECT json_agg(json_build_object('animal_id', sa.animal_id, 'received', sa.received,
                 'discrepancy', sa.discrepancy))
          FROM core.shipment_animal sa WHERE sa.shipment_id = s.id) AS animals
     FROM core.shipment s
     JOIN core.property o ON o.id = s.origin_property_id
     LEFT JOIN core.property d ON d.id = s.destination_property_id
     WHERE s.id IN ${MY_SHIPMENTS} ORDER BY s.created_at`],
  ['documentos', `SELECT c.id, c.document_class, c.title, c.file_name, c.mime_type, c.size_bytes,
       c.sha256, c.number, c.issuer, c.issued_on, c.valid_until, c.extracted, c.previous_version_id,
       c.created_by, c.created_at,
       (SELECT json_agg(json_build_object('subject_type', l.subject_type, 'subject_id', l.subject_id))
          FROM read_model.document_link l WHERE l.document_id = c.id) AS links
     FROM core.document c WHERE c.organization_id = $org ORDER BY c.created_at`],
];

export async function* backup(pool: Pool, organizationId: string) {
  const client = await pool.connect();
  try {
    // Uma foto só do banco, do começo ao fim.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    // Cursor não aceita parâmetro; o id vem da sessão e vai escapado.
    const org = client.escapeLiteral(organizationId);
    yield `{"formato":"soberano-copia","versao":1,"geradoEm":"${new Date().toISOString()}"`;
    for (const [name, sql] of SECTIONS) {
      await client.query(`DECLARE rows_cursor NO SCROLL CURSOR FOR
        SELECT row_to_json(t)::text AS line FROM (${sql.replaceAll('$org', `${org}::uuid`)}) t`);
      yield `,\n"${name}":[`;
      let separator = '\n';
      for (;;) {
        const { rows } = await client.query('FETCH 500 FROM rows_cursor');
        if (rows.length === 0) break;
        yield separator + rows.map((row) => row.line).join(',\n');
        separator = ',\n';
      }
      yield ']';
      await client.query('CLOSE rows_cursor');
    }
    // Sem esta marca no fim, o arquivo foi cortado no meio.
    yield ',\n"completo":true}\n';
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}
