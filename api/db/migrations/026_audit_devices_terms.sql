-- Quem mexeu passa a guardar de onde veio a mudança; aparelho passa a ter
-- histórico curto de endereço de rede; aceite do termo por pessoa.
-- Só acrescenta.

-- De onde: site ou aparelho. Linha antiga fica vazia: não se sabe, não se inventa.
ALTER TABLE core.audit_log
  ADD COLUMN IF NOT EXISTS origin    text CHECK (origin IN ('SITE', 'APP')),
  ADD COLUMN IF NOT EXISTS device_id uuid;

CREATE INDEX IF NOT EXISTS audit_org_at_idx ON core.audit_log (organization_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_device_idx ON core.audit_log (device_id, at DESC)
  WHERE device_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS event_device_time_idx ON core.event (device_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS event_org_type_idx ON core.event (organization_id, event_type);

-- Endereço de rede é dado pessoal (Doc 13): fica fora do livro de auditoria e
-- dos eventos, que não se apagam. Aqui tem prazo: a API apaga o que passou dele.
CREATE TABLE IF NOT EXISTS core.device_address (
  device_id       uuid        NOT NULL REFERENCES core.device(id),
  organization_id uuid        NOT NULL REFERENCES core.organization(id),
  ip              inet        NOT NULL,
  first_seen_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, ip)
);
CREATE INDEX IF NOT EXISTS device_address_seen_idx ON core.device_address (last_seen_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON core.device_address TO traceagro_app;

-- Aceite do termo: versão e hora por pessoa. A hora é a do toque, que pode ter
-- sido sem internet; received_at é quando chegou.
CREATE TABLE IF NOT EXISTS core.terms_acceptance (
  user_id     uuid        NOT NULL REFERENCES core.app_user(id),
  version     text        NOT NULL,
  accepted_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, version)
);
GRANT SELECT, INSERT ON core.terms_acceptance TO traceagro_app;
