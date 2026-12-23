-- Rotina do campo: lugar do aviso, contagem do pasto, ronda e chuva. Só
-- acrescenta; a API antiga continua funcionando com ela.

-- ------------------------------------------------------------ lugar do aviso
-- Coordenada é dado P3 (R21): fica fora do evento, então não entra no hash, no
-- histórico nem na blockchain. Só existe quando a pessoa toca para mandar.
CREATE TABLE core.notice_place (
  notice_id  uuid PRIMARY KEY REFERENCES core.event(id),
  lat        double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon        double precision NOT NULL CHECK (lon BETWEEN -180 AND 180),
  accuracy_m real CHECK (accuracy_m >= 0),
  created_by uuid NOT NULL REFERENCES core.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON core.notice_place TO traceagro_app;
CREATE TRIGGER live AFTER INSERT ON core.notice_place
  FOR EACH ROW EXECUTE FUNCTION core.live_notice();

-- ------------------------------------------------ contagem, ronda e chuva
CREATE TABLE read_model.paddock_count (
  event_id    uuid PRIMARY KEY REFERENCES core.event(id),
  property_id uuid NOT NULL REFERENCES core.property(id),
  paddock_id  uuid NOT NULL REFERENCES core.paddock(id),
  counted     integer NOT NULL CHECK (counted >= 0),
  -- O que o aparelho sabia que devia ter; nulo quando ele não sabia.
  expected    integer CHECK (expected >= 0),
  result      text NOT NULL CHECK (result IN ('OK', 'MISSING', 'EXTRA')),
  occurred_at timestamptz NOT NULL
);
CREATE INDEX paddock_count_farm_idx ON read_model.paddock_count (property_id, occurred_at DESC);

CREATE TABLE read_model.paddock_round (
  event_id    uuid PRIMARY KEY REFERENCES core.event(id),
  property_id uuid NOT NULL REFERENCES core.property(id),
  paddock_id  uuid NOT NULL REFERENCES core.paddock(id),
  water_ok    boolean NOT NULL,
  trough_ok   boolean NOT NULL,
  fence_ok    boolean NOT NULL,
  occurred_at timestamptz NOT NULL
);
CREATE INDEX paddock_round_farm_idx ON read_model.paddock_round (property_id, occurred_at DESC);

CREATE TABLE read_model.rain_reading (
  event_id    uuid PRIMARY KEY REFERENCES core.event(id),
  property_id uuid NOT NULL REFERENCES core.property(id),
  mm          integer NOT NULL CHECK (mm BETWEEN 0 AND 500),
  occurred_at timestamptz NOT NULL
);
CREATE INDEX rain_reading_farm_idx ON read_model.rain_reading (property_id, occurred_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE
  ON read_model.paddock_count, read_model.paddock_round, read_model.rain_reading TO traceagro_app;
