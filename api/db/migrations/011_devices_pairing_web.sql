-- Aparelhos com identidade própria, código de entrada e escrita pelo site.
--
-- Até aqui todo login usava o mesmo device_id fixo: dois celulares da mesma
-- fazenda disputavam a mesma sequência e a fila offline de um deles voltava
-- como ORDER_VIOLATION (R27). Cada instalação do app passa a ter a sua linha.

ALTER TABLE core.device
  ADD COLUMN IF NOT EXISTS label           text,
  ADD COLUMN IF NOT EXISTS kind            text NOT NULL DEFAULT 'MOBILE',
  ADD COLUMN IF NOT EXISTS installation_id uuid,
  ADD COLUMN IF NOT EXISTS assigned_user_id uuid REFERENCES core.app_user(id),
  ADD COLUMN IF NOT EXISTS last_seen_at    timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_kind_check') THEN
    ALTER TABLE core.device ADD CONSTRAINT device_kind_check
      CHECK (kind IN ('MOBILE', 'WEB'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS device_installation_uq
  ON core.device (organization_id, installation_id)
  WHERE installation_id IS NOT NULL;

-- Um "aparelho" por organização para o que é registrado no site: a sequência
-- dele é reservada pelo servidor e nunca encosta na dos celulares.
CREATE UNIQUE INDEX IF NOT EXISTS device_web_uq
  ON core.device (organization_id) WHERE kind = 'WEB';

UPDATE core.device SET label = COALESCE(label, model) WHERE label IS NULL;

-- Código de entrada: quem cuida da fazenda gera no site, o peão digita só
-- números no celular. Guardado como HMAC, vale uma vez e por pouco tempo.
CREATE TABLE IF NOT EXISTS core.pairing_code (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organization(id),
  user_id         uuid NOT NULL REFERENCES core.app_user(id),
  code_hash       char(64) NOT NULL,
  created_by      uuid NOT NULL REFERENCES core.app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  used_device_id  uuid REFERENCES core.device(id),
  revoked_at      timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS pairing_code_open_uq
  ON core.pairing_code (code_hash) WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS pairing_code_user_idx
  ON core.pairing_code (user_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON core.pairing_code TO traceagro_app;

-- Produto cadastrado por uma organização não aparece para as outras; nulo =
-- catálogo comum.
ALTER TABLE core.vet_product
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES core.organization(id),
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'VACCINE';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vet_product_kind_check') THEN
    ALTER TABLE core.vet_product ADD CONSTRAINT vet_product_kind_check
      CHECK (kind IN ('VACCINE', 'DEWORMER', 'MEDICINE'));
  END IF;
END $$;

UPDATE core.vet_product SET kind = 'DEWORMER' WHERE code = 'IVERMECTINA-1';

ALTER TABLE core.sync_conflict
  ADD COLUMN IF NOT EXISTS resolution_note text;

CREATE INDEX IF NOT EXISTS event_org_recorded_idx
  ON core.event (organization_id, occurred_at DESC);

GRANT SELECT, INSERT, UPDATE ON core.vet_product TO traceagro_app;
GRANT SELECT, INSERT ON core.property TO traceagro_app;
GRANT SELECT, INSERT ON core.audit_log TO traceagro_app;
GRANT SELECT, INSERT, UPDATE ON core.sync_conflict TO traceagro_app;
GRANT SELECT, INSERT, UPDATE ON core.device TO traceagro_app;

-- Quem entra só pelo código do celular não tem senha; sem hash gravado o login
-- por e-mail recusa a pessoa.
ALTER TABLE core.app_user ALTER COLUMN password_hash DROP NOT NULL;
