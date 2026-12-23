-- Atendimento de quem vende o sistema: versão do aplicativo, logotipo do
-- cliente, comunicados, pedidos de ajuda e cobrança manual. Só acrescenta.

-- Versão que a plataforma marcou como atual. Vale a última linha.
CREATE TABLE core.app_release (
  seq     bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  version text        NOT NULL CHECK (version ~ '^\d{1,4}(\.\d{1,4}){0,3}$'),
  set_by  uuid        NOT NULL REFERENCES core.app_user(id),
  set_at  timestamptz NOT NULL DEFAULT now()
);

-- Logotipo nos relatórios e impressos. Fora de core.organization para não
-- viajar junto em toda leitura.
CREATE TABLE core.organization_logo (
  organization_id uuid        PRIMARY KEY REFERENCES core.organization(id),
  mime_type       text        NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg')),
  content         bytea       NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 307200),
  updated_by      uuid        NOT NULL REFERENCES core.app_user(id),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Faixa que a plataforma escreve e cada pessoa fecha.
CREATE TABLE core.announcement (
  id           uuid        PRIMARY KEY,
  title        text        NOT NULL CHECK (char_length(title) BETWEEN 2 AND 80),
  body         text        NOT NULL CHECK (char_length(body) BETWEEN 2 AND 500),
  -- último dia em que aparece; nulo = até a plataforma tirar
  ends_on      date,
  created_by   uuid        NOT NULL REFERENCES core.app_user(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  withdrawn_by uuid        REFERENCES core.app_user(id),
  withdrawn_at timestamptz
);
CREATE TABLE core.announcement_dismissal (
  announcement_id uuid        NOT NULL REFERENCES core.announcement(id),
  user_id         uuid        NOT NULL REFERENCES core.app_user(id),
  dismissed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (announcement_id, user_id)
);

CREATE TABLE core.help_request (
  id              uuid        PRIMARY KEY,
  organization_id uuid        NOT NULL REFERENCES core.organization(id),
  opened_by       uuid        NOT NULL REFERENCES core.app_user(id),
  subject         text        NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 120),
  opened_at       timestamptz NOT NULL DEFAULT now(),
  closed_by       uuid        REFERENCES core.app_user(id),
  closed_at       timestamptz
);
CREATE INDEX help_request_org_idx ON core.help_request (organization_id, opened_at DESC);
CREATE TABLE core.help_message (
  seq           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id    uuid        NOT NULL REFERENCES core.help_request(id),
  author_id     uuid        NOT NULL REFERENCES core.app_user(id),
  from_platform boolean     NOT NULL,
  body          text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX help_message_request_idx ON core.help_message (request_id, seq);

-- Acesso de suporte aberto por causa de um pedido.
ALTER TABLE core.support_session
  ADD COLUMN IF NOT EXISTS help_request_id uuid REFERENCES core.help_request(id);

-- Cobrança acompanhada à mão: cada mudança é uma linha, vale a última.
-- Sem valor em dinheiro e sem suspender ninguém.
CREATE TABLE core.billing (
  seq             bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid        NOT NULL REFERENCES core.organization(id),
  -- próximo vencimento em aberto; nulo = não se cobra
  due_on          date,
  -- vencimento que esta linha deu como pago
  paid_due_on     date,
  notice_days     integer     NOT NULL DEFAULT 7 CHECK (notice_days BETWEEN 0 AND 60),
  note            text,
  created_by      uuid        NOT NULL REFERENCES core.app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_org_idx ON core.billing (organization_id, seq DESC);

GRANT SELECT, INSERT ON core.app_release, core.announcement, core.announcement_dismissal,
  core.help_request, core.help_message, core.billing TO traceagro_app;
GRANT UPDATE (withdrawn_by, withdrawn_at) ON core.announcement TO traceagro_app;
GRANT UPDATE (closed_by, closed_at) ON core.help_request TO traceagro_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON core.organization_logo TO traceagro_app;
