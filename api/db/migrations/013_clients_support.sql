-- Um produto só para vários clientes (Doc 7 §6): administrador da plataforma
-- cuida dos clientes; cada cliente cuida da própria gente.

-- ------------------------------------------------------------------ clientes
ALTER TABLE core.organization
  -- anotação interna da plataforma: o cliente não vê
  ADD COLUMN IF NOT EXISTS platform_note     text,
  ADD COLUMN IF NOT EXISTS suspended_at      timestamptz,
  ADD COLUMN IF NOT EXISTS suspend_reason    text,
  -- o cliente pode fechar a porta para o suporte
  ADD COLUMN IF NOT EXISTS support_allowed   boolean NOT NULL DEFAULT true;

-- Inscrição estadual repetida em outro cliente não pode travar o cadastro
-- deste, nem revelar que o outro existe.
ALTER TABLE core.property DROP CONSTRAINT IF EXISTS property_state_registration_uf_key;
CREATE UNIQUE INDEX IF NOT EXISTS property_registration_org_uq
  ON core.property (organization_id, state_registration, uf);

-- ------------------------------------------------------------------- pessoas
ALTER TABLE core.app_user
  ADD COLUMN IF NOT EXISTS phone                text,
  -- senha criada por outra pessoa: troca-se na primeira entrada
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  -- sessão do site aberta antes deste instante não vale mais
  ADD COLUMN IF NOT EXISTS sessions_valid_from  timestamptz,
  -- segredo do segundo passo, cifrado pela aplicação (AES-256-GCM)
  ADD COLUMN IF NOT EXISTS totp_secret          text,
  ADD COLUMN IF NOT EXISTS totp_enabled_at      timestamptz,
  -- último intervalo aceito: o mesmo código não entra duas vezes
  ADD COLUMN IF NOT EXISTS totp_last_step       bigint;

-- Fazendas em que a pessoa trabalha (Doc 7 §1). Sem linha vigente = todas.
CREATE TABLE IF NOT EXISTS core.user_property_binding (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES core.app_user(id),
  organization_id  uuid NOT NULL REFERENCES core.organization(id),
  property_id      uuid NOT NULL REFERENCES core.property(id),
  valid_from       timestamptz NOT NULL DEFAULT now(),
  valid_to         timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS user_property_binding_open_uq
  ON core.user_property_binding (user_id, property_id) WHERE valid_to IS NULL;

-- Motorista que também entra no sistema: vê e avisa só das próprias viagens.
ALTER TABLE core.driver
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES core.app_user(id);
CREATE UNIQUE INDEX IF NOT EXISTS driver_user_uq
  ON core.driver (user_id) WHERE user_id IS NOT NULL;

-- ------------------------------------------------------------------- suporte
CREATE TABLE IF NOT EXISTS core.support_session (
  id               uuid PRIMARY KEY,
  admin_id         uuid NOT NULL REFERENCES core.app_user(id),
  organization_id  uuid NOT NULL REFERENCES core.organization(id),
  reason           text NOT NULL,
  started_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  ended_at         timestamptz
);
CREATE INDEX IF NOT EXISTS support_session_org_idx
  ON core.support_session (organization_id, started_at DESC);

-- -------------------------------------------------------- chaves de integração
-- Só leitura, para outro sistema do cliente. Guarda-se o hash; a chave aparece
-- uma vez.
CREATE TABLE IF NOT EXISTS core.api_key (
  id               uuid PRIMARY KEY,
  organization_id  uuid NOT NULL REFERENCES core.organization(id),
  name             text NOT NULL,
  prefix           text NOT NULL,
  key_hash         char(64) NOT NULL UNIQUE,
  created_by       uuid NOT NULL REFERENCES core.app_user(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  last_used_at     timestamptz,
  revoked_at       timestamptz
);

-- Encerrar é a única mudança permitida: motivo, dono e prazo não se reescrevem.
GRANT SELECT, INSERT ON
  core.user_property_binding, core.support_session, core.api_key TO traceagro_app;
GRANT UPDATE (valid_to) ON core.user_property_binding TO traceagro_app;
GRANT UPDATE (ended_at) ON core.support_session TO traceagro_app;
GRANT UPDATE (last_used_at, revoked_at) ON core.api_key TO traceagro_app;
GRANT SELECT, INSERT, UPDATE ON core.organization, core.app_user TO traceagro_app;
