-- Pasta do embarque, rastreio da viagem, leitura de cocho, papéis próprios e
-- ajustes (Doc 24). Só acrescenta; a API antiga continua funcionando com ela.

-- ------------------------------------------------------- pasta do embarque
-- DECISÃO: preparar não é fato, é plano. A pasta usa o embarque em DRAFT, que
-- se edita e se descarta; o fato nasce na saída (SHIPMENT_DISPATCHED).
ALTER TABLE core.shipment
  ADD COLUMN IF NOT EXISTS created_by         uuid REFERENCES core.app_user(id),
  ADD COLUMN IF NOT EXISTS updated_at         timestamptz,
  -- mudou a lista depois de conferir o caminhão: a conferência não vale mais
  ADD COLUMN IF NOT EXISTS animals_changed_at timestamptz;

-- A pasta troca de animal até a hora de sair; depois disso a lista é história.
CREATE OR REPLACE FUNCTION core.set_draft_animals(p_shipment uuid, p_animals uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = core, pg_temp AS $$
BEGIN
  PERFORM 1 FROM core.shipment WHERE id = p_shipment AND status = 'DRAFT' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'embarque não está em preparo' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM core.shipment_animal
   WHERE shipment_id = p_shipment AND NOT (animal_id = ANY(p_animals));
  INSERT INTO core.shipment_animal (shipment_id, animal_id)
  SELECT p_shipment, unnest(p_animals) ON CONFLICT DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION core.set_draft_animals(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.set_draft_animals(uuid, uuid[]) TO traceagro_app;

-- XML da nota: guarda-se o arquivo e o que se lê dele, sem documento de pessoa.
ALTER TABLE core.document DROP CONSTRAINT IF EXISTS document_mime_type_check;
ALTER TABLE core.document
  ADD CONSTRAINT document_mime_type_check CHECK (mime_type IN
    ('application/pdf','image/jpeg','image/png','image/webp','application/xml')),
  ADD COLUMN IF NOT EXISTS extracted jsonb;

-- ------------------------------------------------------- rastreio da viagem
-- DECISÃO: ponto de GPS não é evento. São muitos por hora, não vão para a
-- blockchain e não gastam a sequência do aparelho (R27).
CREATE TABLE IF NOT EXISTS core.shipment_position (
  shipment_id  uuid NOT NULL REFERENCES core.shipment(id),
  user_id      uuid NOT NULL REFERENCES core.app_user(id),
  recorded_at  timestamptz NOT NULL,
  lat          numeric(9,6) NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon          numeric(9,6) NOT NULL CHECK (lon BETWEEN -180 AND 180),
  accuracy_m   real CHECK (accuracy_m >= 0),
  speed_kmh    real CHECK (speed_kmh >= 0),
  heading      real,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shipment_id, user_id, recorded_at)
);
CREATE INDEX IF NOT EXISTS shipment_position_time_idx
  ON core.shipment_position (shipment_id, recorded_at DESC);
GRANT SELECT, INSERT, DELETE ON core.shipment_position TO traceagro_app;

-- -------------------------------------------------------- leitura de cocho
CREATE TABLE IF NOT EXISTS read_model.trough_reading (
  event_id     uuid PRIMARY KEY REFERENCES core.event(id),
  property_id  uuid NOT NULL REFERENCES core.property(id),
  paddock_id   uuid NOT NULL REFERENCES core.paddock(id),
  score        numeric(2,1) NOT NULL CHECK (score BETWEEN 0 AND 5),
  -- o que a nota queria dizer no dia: mudar a escala não reescreve o passado
  meaning      text NOT NULL,
  adjust_pct   numeric(5,1),
  moment       text NOT NULL CHECK (moment IN ('MORNING','AFTERNOON','NIGHT')),
  offered_kg   numeric(10,1) CHECK (offered_kg >= 0),
  note         text,
  occurred_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS trough_reading_paddock_idx
  ON read_model.trough_reading (property_id, paddock_id, occurred_at DESC);
GRANT SELECT, INSERT, UPDATE, DELETE ON read_model.trough_reading TO traceagro_app;

-- ---------------------------------------------------------- papéis próprios
-- O papel próprio parte de papéis prontos e só tira: nunca dá mais que eles.
CREATE TABLE IF NOT EXISTS core.custom_role (
  id              uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES core.organization(id),
  name            text NOT NULL,
  description     text,
  created_by      uuid NOT NULL REFERENCES core.app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  archived_at     timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS custom_role_name_uq
  ON core.custom_role (organization_id, lower(name)) WHERE archived_at IS NULL;

-- Registro feito sem internet vale pela regra do dia em que foi feito: cada
-- mudança do papel é uma versão com vigência.
CREATE TABLE IF NOT EXISTS core.custom_role_version (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custom_role_id uuid NOT NULL REFERENCES core.custom_role(id),
  base_roles     text[] NOT NULL CHECK (cardinality(base_roles) > 0
                   AND base_roles <@ ARRAY['OPER','PROD','TECN','VETE','CERT','TRAN','FRIG','AUDI','ADMO']),
  -- só o que foi reduzido: {"HEALTH":"READ","SHIPMENTS":"NONE"}
  limits         jsonb NOT NULL DEFAULT '{}'::jsonb,
  valid_from     timestamptz NOT NULL DEFAULT now(),
  valid_to       timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS custom_role_version_open_uq
  ON core.custom_role_version (custom_role_id) WHERE valid_to IS NULL;

ALTER TABLE core.user_role_binding
  ADD COLUMN IF NOT EXISTS custom_role_id uuid REFERENCES core.custom_role(id);
GRANT SELECT, INSERT, UPDATE ON core.custom_role, core.custom_role_version TO traceagro_app;

-- ------------------------------------------------------------------ ajustes
CREATE TABLE IF NOT EXISTS core.organization_setting (
  organization_id uuid NOT NULL REFERENCES core.organization(id),
  key             text NOT NULL,
  value           jsonb NOT NULL,
  updated_by      uuid NOT NULL REFERENCES core.app_user(id),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, key)
);
CREATE TABLE IF NOT EXISTS core.user_preference (
  user_id    uuid PRIMARY KEY REFERENCES core.app_user(id),
  value      jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON core.organization_setting TO traceagro_app;
GRANT SELECT, INSERT, UPDATE ON core.user_preference TO traceagro_app;
