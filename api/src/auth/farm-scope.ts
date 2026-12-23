/**
 * Recortes de SQL para quem tem fazendas marcadas (Doc 7 §6). Recebem o número
 * do parâmetro com as fazendas (`user.propertyIds`, nulo = todas) e o da pessoa.
 * O apelido da tabela é fixo: `d` documento ou aparelho, `c` pendência.
 */

/** Aparelho próprio ou de quem trabalha numa destas fazendas. */
export const deviceInFarms = (farms: string, actor: string) =>
  `(${farms}::uuid[] IS NULL OR d.assigned_user_id = ${actor}::uuid OR EXISTS (
     SELECT 1 FROM core.user_property_binding b
      WHERE b.user_id = d.assigned_user_id AND b.valid_to IS NULL
        AND b.property_id = ANY(${farms}::uuid[])))`;

/** Registro recusado nestas fazendas. O antigo não guardava a fazenda: vale o aparelho. */
export const conflictInFarms = (farms: string, actor: string) =>
  `(${farms}::uuid[] IS NULL OR (c.detail->>'propertyId')::uuid = ANY(${farms}::uuid[])
     OR (c.detail->>'propertyId' IS NULL AND ${deviceInFarms(farms, actor)}))`;

/**
 * O documento e as versões anteriores dele. A versão nova herda os vínculos das
 * antigas na leitura: o registro de cada anexo continua apontando o arquivo que
 * foi anexado, com o código dele. Do novo para o antigo, nunca o contrário.
 */
export const versionsOf = (id: string) =>
  `(WITH RECURSIVE lineage(id) AS (
      SELECT ${id}
      UNION
      SELECT older.previous_version_id FROM core.document older
        JOIN lineage ON older.id = lineage.id WHERE older.previous_version_id IS NOT NULL
    ) SELECT lineage.id FROM lineage)`;

/**
 * A versão que vale hoje do documento: segue do antigo para o novo. Cada um tem
 * no máximo uma versão seguinte (índice único), então sobra uma só.
 */
export const newestOf = (id: string) =>
  `(WITH RECURSIVE newer(id) AS (
      SELECT ${id}
      UNION
      SELECT n.id FROM core.document n JOIN newer ON n.previous_version_id = newer.id
    ) SELECT newer.id FROM newer
       WHERE NOT EXISTS (SELECT 1 FROM core.document n WHERE n.previous_version_id = newer.id))`;

/** Arquivo que a pessoa guardou ou que está preso a algo destas fazendas. */
export const documentInFarms = (farms: string, actor: string) =>
  `(${farms}::uuid[] IS NULL OR d.created_by = ${actor}::uuid OR EXISTS (
     SELECT 1 FROM read_model.document_link f
       LEFT JOIN read_model.animal_state fa ON f.subject_type = 'ANIMAL' AND fa.animal_id = f.subject_id
       LEFT JOIN core.shipment fs ON f.subject_type = 'SHIPMENT' AND fs.id = f.subject_id
      WHERE f.document_id IN ${versionsOf('d.id')} AND (
        (f.subject_type = 'PROPERTY' AND f.subject_id = ANY(${farms}::uuid[]))
        OR fa.current_property_id = ANY(${farms}::uuid[])
        OR fs.origin_property_id = ANY(${farms}::uuid[])
        OR (fs.dispatched_at IS NOT NULL AND fs.destination_property_id = ANY(${farms}::uuid[])))))`;

/**
 * Pendências com este mesmo valor são o mesmo registro repetido: mesmo problema,
 * animal, resposta, dia e conteúdo. Sem saber de qual animal é, cada uma vale
 * só por si.
 */
export const sameContent = (c: string) =>
  `CASE WHEN ${c}.detail->>'animalId' IS NULL THEN ${c}.id::text ELSE md5(concat_ws('|', ${c}.conflict_type,
     COALESCE(${c}.detail->>'eventType', ''), ${c}.detail->>'animalId', COALESCE(${c}.detail->>'detail', ''),
     COALESCE(left(${c}.detail->>'occurredAt', 10), ''), COALESCE((${c}.detail->'payload')::text, ''))) END`;
