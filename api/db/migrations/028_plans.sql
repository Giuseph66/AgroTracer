-- Planos e limites por cliente (Doc 25). Só acrescenta.
-- Sem linha em core.organization_plan o cliente segue sem teto nenhum.

CREATE TABLE core.plan (
  id          uuid PRIMARY KEY,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  -- nulo: veio com o sistema
  created_by  uuid REFERENCES core.app_user(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX plan_name_uq ON core.plan (lower(name)) WHERE archived_at IS NULL;

-- Cada mudança é uma versão: o que valia numa data continua respondendo.
CREATE TABLE core.plan_version (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id    uuid NOT NULL REFERENCES core.plan(id),
  -- {"HEALTH":"VIEW"}: recurso ausente = usa
  features   jsonb NOT NULL DEFAULT '{}'::jsonb,
  max_people integer CHECK (max_people >= 1),
  max_phones integer CHECK (max_phones >= 0),
  max_farms  integer CHECK (max_farms >= 1),
  max_heads  integer CHECK (max_heads >= 0),
  created_by uuid REFERENCES core.app_user(id),
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to   timestamptz
);
CREATE UNIQUE INDEX plan_version_open_uq ON core.plan_version (plan_id) WHERE valid_to IS NULL;

CREATE TABLE core.organization_plan (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organization(id),
  -- nulo: voltou a ficar sem plano
  plan_id         uuid REFERENCES core.plan(id),
  -- {"features":{...},"limits":{"people":40}}: chave ausente herda, null é sem limite
  overrides       jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_on      date,
  reason          text,
  created_by      uuid NOT NULL REFERENCES core.app_user(id),
  valid_from      timestamptz NOT NULL DEFAULT now(),
  valid_to        timestamptz
);
CREATE UNIQUE INDEX organization_plan_open_uq
  ON core.organization_plan (organization_id) WHERE valid_to IS NULL;

-- Fazenda nova, ou mudança que faria uma fazenda virar outra: o cliente pede,
-- o administrador do sistema decide.
CREATE TABLE core.property_request (
  id              uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES core.organization(id),
  kind            text NOT NULL CHECK (kind IN ('NEW', 'CHANGE')),
  -- a fazenda que muda; na nova, a que nasceu da aprovação
  property_id     uuid REFERENCES core.property(id),
  data            jsonb NOT NULL,
  requested_by    uuid NOT NULL REFERENCES core.app_user(id),
  requested_at    timestamptz NOT NULL DEFAULT now(),
  status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'DENIED')),
  decided_by      uuid REFERENCES core.app_user(id),
  decided_at      timestamptz,
  decision_note   text
);
CREATE INDEX property_request_org_idx ON core.property_request (organization_id, requested_at DESC);

-- Registro do campo que chegou usando recurso fora do plano. Aceito; só contado.
CREATE TABLE core.plan_outside (
  event_id        uuid PRIMARY KEY REFERENCES core.event(id),
  organization_id uuid NOT NULL REFERENCES core.organization(id),
  resource        text NOT NULL,
  received_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plan_outside_org_idx ON core.plan_outside (organization_id, received_at DESC);

GRANT SELECT, INSERT ON core.plan, core.plan_version, core.organization_plan,
  core.property_request, core.plan_outside TO traceagro_app;
GRANT UPDATE (name, archived_at) ON core.plan TO traceagro_app;
GRANT UPDATE (valid_to) ON core.plan_version, core.organization_plan TO traceagro_app;
GRANT UPDATE (status, property_id, decided_by, decided_at, decision_note)
  ON core.property_request TO traceagro_app;

-- Um plano pronto para o primeiro cliente não depender de criar um antes.
INSERT INTO core.plan (id, name) VALUES ('00000000-0000-7000-8000-000000000001', 'Completo');
INSERT INTO core.plan_version (plan_id) VALUES ('00000000-0000-7000-8000-000000000001');
