-- Operação completa da fazenda: parceiros, frota, documentos, viagem, GTA,
-- calendário sanitário, reprodução, abate e correção de cadastro (Doc 22).
--
-- Cadastro (parceiro, veículo, motorista, calendário) é CRUD com auditoria.
-- Fato (viagem, GTA, exame, abate, documento anexado) entra só por evento, e
-- as tabelas daqui são projeção dele.

-- ---------------------------------------------------- controle de migração
CREATE TABLE IF NOT EXISTS core.schema_migration (
  name        text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);

-- Banco criado pelo initdb do Docker já rodou as anteriores, sem anotar.
INSERT INTO core.schema_migration (name) VALUES
  ('001_core.sql'), ('002_grants_and_seed.sql'), ('003_ingestion_verdict.sql'),
  ('004_event_anchor_fn.sql'), ('005_gmd_range.sql'), ('006_field_operations.sql'),
  ('007_access_control.sql'), ('008_admin_access.sql'),
  ('009_seed_giuseph_admin.sql'), ('010_user_passwords.sql'),
  ('011_devices_pairing_web.sql'), ('012_operations.sql')
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------ vínculo mãe e cria
-- O papel da aplicação só insere em core.animal. O UPDATE direto do
-- OFFSPRING_LINK era negado pelo banco: o lote voltava 500 e a fila do celular
-- ficava presa. A mudança legítima passa por função estreita (AGENTS §3.1).
CREATE OR REPLACE FUNCTION core.link_offspring(calf uuid, dam uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = core, pg_temp AS $$
  UPDATE core.animal SET dam_id = dam WHERE id = calf AND dam_id IS NULL AND calf <> dam;
$$;

-- Correção de cadastro (CORRECT_REGISTRATION): só estes campos, e nulo mantém
-- o que está. O número oficial só entra onde ainda não havia (R2); trocar um
-- número oficial existente é REIDENTIFICATION.
CREATE OR REPLACE FUNCTION core.correct_animal(
  target uuid, new_sex text, new_breed text, new_birth date, new_official text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = core, pg_temp AS $$
  UPDATE core.animal
     SET sex = COALESCE(new_sex, sex),
         breed_code = COALESCE(new_breed, breed_code),
         birth_date = COALESCE(new_birth, birth_date),
         official_animal_id = COALESCE(official_animal_id, new_official)
   WHERE id = target;
$$;

REVOKE ALL ON FUNCTION core.link_offspring(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION core.correct_animal(uuid, text, text, date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.link_offspring(uuid, uuid) TO traceagro_app;
GRANT EXECUTE ON FUNCTION core.correct_animal(uuid, text, text, date, text) TO traceagro_app;

-- Brinco de dupla frequência (134,2 kHz + UHF): dois chips no mesmo brinco.
-- RFID continua sendo o chip principal; RFID_SECONDARY é o outro. R4 segue
-- valendo (um ativo por tipo) e R3 passa a cobrir os dois juntos.
ALTER TABLE core.animal_identifier DROP CONSTRAINT IF EXISTS animal_identifier_identifier_type_check;
ALTER TABLE core.animal_identifier ADD CONSTRAINT animal_identifier_identifier_type_check
  CHECK (identifier_type IN ('RFID','RFID_SECONDARY','VISUAL','OFFICIAL','BIRTHMARK','OTHER'));
CREATE UNIQUE INDEX IF NOT EXISTS animal_identifier_chip_active_uq
  ON core.animal_identifier (rfid_code)
  WHERE active AND identifier_type IN ('RFID', 'RFID_SECONDARY');

-- --------------------------------------------------- organização e fazenda
ALTER TABLE core.organization
  ADD COLUMN IF NOT EXISTS trade_name   text,
  ADD COLUMN IF NOT EXISTS phone        text,
  ADD COLUMN IF NOT EXISTS email        text,
  ADD COLUMN IF NOT EXISTS municipality text,
  ADD COLUMN IF NOT EXISTS uf           varchar(2);

-- Ponto da sede para o mapa da viagem. Coordenada é P3: só a própria
-- organização lê, nunca em tela pública nem na rede (AGENTS §3.6).
ALTER TABLE core.property
  ADD COLUMN IF NOT EXISTS lat    numeric(9,6) CHECK (lat BETWEEN -90 AND 90),
  ADD COLUMN IF NOT EXISTS lon    numeric(9,6) CHECK (lon BETWEEN -180 AND 180),
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

-- --------------------------------------------------------- parceiros e frota
CREATE TABLE IF NOT EXISTS core.partner (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES core.organization(id),
  kind             text NOT NULL
                   CHECK (kind IN ('SLAUGHTERHOUSE','CARRIER','AUCTION','FARM','OTHER')),
  name             text NOT NULL,
  cnpj             varchar(14),
  municipality     text,
  uf               varchar(2),
  phone            text,
  -- SIF/SIE/SIM do frigorífico; RNTRC (ANTT) da transportadora ou do autônomo
  inspection_code  text,
  rntrc            text,
  rntrc_valid_until date,
  lat              numeric(9,6) CHECK (lat BETWEEN -90 AND 90),
  lon              numeric(9,6) CHECK (lon BETWEEN -180 AND 180),
  notes            text,
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_org_idx ON core.partner (organization_id, kind, active);

CREATE TABLE IF NOT EXISTS core.vehicle (
  id                  uuid PRIMARY KEY,
  organization_id     uuid NOT NULL REFERENCES core.organization(id),
  plate               varchar(8) NOT NULL,
  kind                text NOT NULL
                      CHECK (kind IN ('TRUCK','TRAILER','SEMI_TRAILER','PICKUP','OTHER')),
  description         text,
  capacity_head       integer CHECK (capacity_head BETWEEN 1 AND 500),
  carrier_partner_id  uuid REFERENCES core.partner(id),
  license_valid_until date,
  notes               text,
  active              boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, plate)
);

-- Motorista guarda o mínimo para operar. CPF e número da CNH não entram:
-- ninguém aqui precisa deles, e dado que não existe não vaza (R21, Doc 13).
CREATE TABLE IF NOT EXISTS core.driver (
  id                  uuid PRIMARY KEY,
  organization_id     uuid NOT NULL REFERENCES core.organization(id),
  name                text NOT NULL,
  phone               text,
  license_category    varchar(3),
  license_valid_until date,
  -- TAC: transportador autônomo de cargas, dono do próprio RNTRC
  autonomous          boolean NOT NULL DEFAULT false,
  rntrc               text,
  rntrc_valid_until   date,
  carrier_partner_id  uuid REFERENCES core.partner(id),
  notes               text,
  active              boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS driver_org_idx ON core.driver (organization_id, active);

-- ------------------------------------------------------------------- viagem
ALTER TABLE core.shipment
  ADD COLUMN IF NOT EXISTS destination_partner_id uuid REFERENCES core.partner(id),
  ADD COLUMN IF NOT EXISTS carrier_partner_id     uuid REFERENCES core.partner(id),
  ADD COLUMN IF NOT EXISTS vehicle_id             uuid REFERENCES core.vehicle(id),
  ADD COLUMN IF NOT EXISTS driver_id              uuid REFERENCES core.driver(id),
  ADD COLUMN IF NOT EXISTS route_note             text,
  ADD COLUMN IF NOT EXISTS cancelled_at           timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason          text;

CREATE TABLE IF NOT EXISTS read_model.shipment_checkpoint (
  event_id     uuid PRIMARY KEY REFERENCES core.event(id),
  shipment_id  uuid NOT NULL REFERENCES core.shipment(id),
  kind         text NOT NULL
               CHECK (kind IN ('PASSED','STOPPED','RESUMED','PROBLEM','NEAR')),
  place        text NOT NULL,
  note         text,
  lat          numeric(9,6) CHECK (lat BETWEEN -90 AND 90),
  lon          numeric(9,6) CHECK (lon BETWEEN -180 AND 180),
  occurred_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS shipment_checkpoint_idx
  ON read_model.shipment_checkpoint (shipment_id, occurred_at);

-- ---------------------------------------------------------------- documentos
-- DECISÃO (Doc 22): o arquivo mora no Postgres enquanto o volume é de fazenda
-- (limite de 8 MB cada). Entra no mesmo backup do banco e não pede serviço
-- novo; trocar por MinIO/S3 muda só quem lê document_content.
CREATE TABLE IF NOT EXISTS core.document (
  id                  uuid PRIMARY KEY,
  organization_id     uuid NOT NULL REFERENCES core.organization(id),
  document_class      text NOT NULL
                      CHECK (document_class IN ('GTA','HEALTH_CERTIFICATE','EXAM_REPORT',
                        'PRESCRIPTION','INVOICE','PHOTO','LICENSE','SLAUGHTER_REPORT','OTHER')),
  title               text NOT NULL,
  file_name           text NOT NULL,
  mime_type           text NOT NULL
                      CHECK (mime_type IN ('application/pdf','image/jpeg','image/png','image/webp')),
  size_bytes          integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  sha256              char(64) NOT NULL,
  number              text,
  issuer              text,
  issued_on           date,
  valid_until         date,
  -- R19/R20: versão nova aponta para a anterior, que continua guardada
  previous_version_id uuid REFERENCES core.document(id),
  created_by          uuid NOT NULL REFERENCES core.app_user(id),
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_org_idx ON core.document (organization_id, document_class, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS document_version_uq
  ON core.document (previous_version_id) WHERE previous_version_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS core.document_content (
  document_id  uuid PRIMARY KEY REFERENCES core.document(id),
  content      bytea NOT NULL
);

CREATE TABLE IF NOT EXISTS read_model.document_link (
  event_id      uuid PRIMARY KEY REFERENCES core.event(id),
  document_id   uuid NOT NULL REFERENCES core.document(id),
  subject_type  text NOT NULL CHECK (subject_type IN ('ANIMAL','SHIPMENT','PROPERTY')),
  subject_id    uuid NOT NULL,
  occurred_at   timestamptz NOT NULL,
  UNIQUE (document_id, subject_type, subject_id)
);
CREATE INDEX IF NOT EXISTS document_link_subject_idx
  ON read_model.document_link (subject_type, subject_id);

-- ---------------------------------------------------------------------- GTA
CREATE TABLE IF NOT EXISTS read_model.gta_record (
  event_id      uuid PRIMARY KEY REFERENCES core.event(id),
  shipment_id   uuid NOT NULL REFERENCES core.shipment(id),
  number        text NOT NULL,
  series        text NOT NULL DEFAULT '',
  uf            varchar(2) NOT NULL,
  issued_on     date,
  valid_until   date,
  animal_count  integer,
  document_id   uuid REFERENCES core.document(id),
  -- a guia substituída continua no histórico
  active        boolean NOT NULL DEFAULT true,
  occurred_at   timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS gta_record_number_uq
  ON read_model.gta_record (uf, series, number) WHERE active;
CREATE UNIQUE INDEX IF NOT EXISTS gta_record_shipment_uq
  ON read_model.gta_record (shipment_id) WHERE active;

-- Guias informadas antes desta migração, na ordem em que entraram.
INSERT INTO read_model.gta_record (event_id, shipment_id, number, uf, occurred_at)
SELECT DISTINCT ON (s.id) e.id, s.id, s.gta_number, s.gta_uf, e.occurred_at
  FROM core.shipment s
  JOIN core.event e ON e.subject_id = s.id
   AND e.event_type IN ('GTA_REGISTERED', 'SHIPMENT_DISPATCHED')
 WHERE s.gta_number IS NOT NULL AND s.gta_uf IS NOT NULL
 ORDER BY s.id, e.event_type, e.occurred_at DESC
ON CONFLICT DO NOTHING;

-- ----------------------------------------------------------------- sanidade
-- Calendário: regra simples "produto X em quem tem de A a B meses, a cada N dias".
CREATE TABLE IF NOT EXISTS core.health_protocol (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES core.organization(id),
  property_id      uuid REFERENCES core.property(id),
  name             text NOT NULL,
  product_code     text NOT NULL REFERENCES core.vet_product(code),
  sex              char(1) CHECK (sex IN ('M','F')),
  min_age_months   integer CHECK (min_age_months BETWEEN 0 AND 360),
  max_age_months   integer CHECK (max_age_months BETWEEN 0 AND 360),
  -- nulo = dose única na vida
  repeat_days      integer CHECK (repeat_days BETWEEN 1 AND 3650),
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (min_age_months IS NULL OR max_age_months IS NULL OR max_age_months >= min_age_months)
);
CREATE INDEX IF NOT EXISTS health_protocol_org_idx ON core.health_protocol (organization_id, active);

ALTER TABLE read_model.health_record
  ADD COLUMN IF NOT EXISTS exam_type    text,
  ADD COLUMN IF NOT EXISTS exam_result  text,
  ADD COLUMN IF NOT EXISTS condition    text,
  -- resultado que chega depois aponta para a coleta
  ADD COLUMN IF NOT EXISTS result_of    uuid REFERENCES core.event(id);
CREATE INDEX IF NOT EXISTS health_record_type_idx
  ON read_model.health_record (record_type, occurred_at DESC);

-- ------------------------------------------------------ reprodução e manejo
CREATE TABLE IF NOT EXISTS read_model.reproduction_record (
  event_id         uuid PRIMARY KEY REFERENCES core.event(id),
  animal_id        uuid NOT NULL REFERENCES core.animal(id),
  event_type       text NOT NULL,
  sire_ref         text,
  result           text,
  expected_calving date,
  occurred_at      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS reproduction_animal_idx
  ON read_model.reproduction_record (animal_id, occurred_at DESC);

ALTER TABLE read_model.animal_state
  ADD COLUMN IF NOT EXISTS current_diet   text,
  ADD COLUMN IF NOT EXISTS body_score     numeric(3,1),
  ADD COLUMN IF NOT EXISTS body_score_at  timestamptz;

-- ------------------------------------------------------------ abate e cortes
CREATE TABLE IF NOT EXISTS read_model.carcass (
  id                 uuid PRIMARY KEY,
  event_id           uuid NOT NULL UNIQUE REFERENCES core.event(id),
  -- R33: uma carcaça por animal
  animal_id          uuid NOT NULL UNIQUE REFERENCES core.animal(id),
  organization_id    uuid NOT NULL REFERENCES core.organization(id),
  carcass_weight_kg  numeric(7,2) NOT NULL CHECK (carcass_weight_kg > 0),
  typification       text,
  inspection_code    text,
  occurred_at        timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS read_model.cut_lot (
  id                uuid PRIMARY KEY,
  event_id          uuid NOT NULL UNIQUE REFERENCES core.event(id),
  organization_id   uuid NOT NULL REFERENCES core.organization(id),
  property_id       uuid REFERENCES core.property(id),
  cut_name          text NOT NULL,
  output_weight_kg  numeric(9,2) NOT NULL CHECK (output_weight_kg > 0),
  packaging_date    date NOT NULL,
  expiry_date       date,
  -- R39: aleatório, não dá para adivinhar o próximo
  public_code       varchar(24) NOT NULL UNIQUE,
  occurred_at       timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS read_model.cut_lot_carcass (
  cut_lot_id  uuid NOT NULL REFERENCES read_model.cut_lot(id),
  carcass_id  uuid NOT NULL REFERENCES read_model.carcass(id),
  PRIMARY KEY (cut_lot_id, carcass_id)
);
CREATE INDEX IF NOT EXISTS cut_lot_carcass_idx ON read_model.cut_lot_carcass (carcass_id);

-- ------------------------------------------------------------------- grants
GRANT SELECT ON core.schema_migration TO traceagro_app;
GRANT SELECT, INSERT, UPDATE ON
  core.partner, core.vehicle, core.driver, core.health_protocol TO traceagro_app;
-- Documento é histórico: entra e se lê, não se troca nem se apaga (R19).
GRANT SELECT, INSERT ON core.document, core.document_content TO traceagro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  read_model.shipment_checkpoint, read_model.document_link, read_model.gta_record,
  read_model.reproduction_record, read_model.carcass, read_model.cut_lot,
  read_model.cut_lot_carcass TO traceagro_app;
