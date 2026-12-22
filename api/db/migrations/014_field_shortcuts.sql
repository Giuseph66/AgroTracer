-- Atalhos do campo (Doc 23): aviso do campo, vacina de brucelose, conferência
-- do caminhão. Só acrescenta; a API antiga continua funcionando com ela.

-- ----------------------------------------------------------------- catálogo
-- DECISÃO: a vacina de brucelose é marcada, não adivinhada pelo nome. Sem a
-- marca o app não sabe dizer quais bezerras faltam.
ALTER TABLE core.vet_product
  ADD COLUMN IF NOT EXISTS target text
    CHECK (target IS NULL OR (target = 'BRUCELLOSIS' AND kind = 'VACCINE'));

-- ----------------------------------------------------------- aviso do campo
CREATE TABLE IF NOT EXISTS read_model.field_notice (
  event_id     uuid PRIMARY KEY REFERENCES core.event(id),
  property_id  uuid NOT NULL REFERENCES core.property(id),
  kind         text NOT NULL
               CHECK (kind IN ('SICK','FOUND_DEAD','MISSING','LOST_TAG',
                 'NO_WATER','BROKEN_FENCE','OTHER')),
  animal_id    uuid REFERENCES core.animal(id),
  paddock_id   uuid REFERENCES core.paddock(id),
  note         text,
  occurred_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS field_notice_property_idx
  ON read_model.field_notice (property_id, occurred_at DESC);

-- Fora do read_model de propósito: refazer as projeções não reabre o que
-- alguém já resolveu. Uma linha por aviso, e não se reescreve.
CREATE TABLE IF NOT EXISTS core.notice_resolution (
  notice_id    uuid PRIMARY KEY REFERENCES core.event(id),
  resolved_by  uuid NOT NULL REFERENCES core.app_user(id),
  resolved_at  timestamptz NOT NULL DEFAULT now(),
  note         text
);

-- ------------------------------------------------------- caminhão carregado
ALTER TABLE read_model.shipment_checkpoint
  DROP CONSTRAINT IF EXISTS shipment_checkpoint_kind_check;
ALTER TABLE read_model.shipment_checkpoint
  ADD CONSTRAINT shipment_checkpoint_kind_check
    CHECK (kind IN ('PASSED','STOPPED','RESUMED','PROBLEM','NEAR','LOADED')),
  ADD COLUMN IF NOT EXISTS loaded_count   integer,
  ADD COLUMN IF NOT EXISTS expected_count integer;

GRANT SELECT, INSERT, UPDATE, DELETE ON read_model.field_notice TO traceagro_app;
GRANT SELECT, INSERT ON core.notice_resolution TO traceagro_app;
