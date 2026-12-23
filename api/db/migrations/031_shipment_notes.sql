-- O que aconteceu com o celular do motorista na viagem (localização desligada,
-- aparelho desligado, sem internet) e o sinal de vida de quem está sem GPS.
-- É telemetria, como a posição: não é fato de domínio nem evento.
CREATE TABLE IF NOT EXISTS core.shipment_note (
  shipment_id uuid NOT NULL REFERENCES core.shipment (id),
  user_id     uuid NOT NULL,
  at          timestamptz NOT NULL,
  kind        text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shipment_id, at, kind)
);
GRANT SELECT, INSERT, DELETE ON core.shipment_note TO traceagro_app;

CREATE FUNCTION core.live_notes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live_shipment('posicao', t.shipment_id)
     FROM (SELECT DISTINCT shipment_id FROM added) t;
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT ON core.shipment_note
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION core.live_notes();
