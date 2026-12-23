-- Tempo real e avisos.
--
-- 1) Cada gravação que muda uma tela avisa o canal `soberano_live` ("mudou isto",
--    nunca o conteúdo). É gatilho e não código da rota: o Postgres só entrega o
--    NOTIFY depois do COMMIT, e todo processo da API que escuta recebe.
-- 2) O que cada pessoa já viu, fez ou adiou dos avisos do sistema.
-- 3) Conversa e "visto" dos avisos do campo.

-- ------------------------------------------------------------------ canal
CREATE FUNCTION core.live(
  topic text, org uuid, farms uuid[] DEFAULT NULL, ref text DEFAULT NULL,
  users uuid[] DEFAULT NULL, kind text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF org IS NULL THEN RETURN; END IF;
  PERFORM pg_notify('soberano_live', json_strip_nulls(json_build_object(
    't', topic, 'o', org, 'p', NULLIF(array_remove(farms, NULL), '{}'), 'i', ref,
    'u', NULLIF(array_remove(users, NULL), '{}'), 'k', kind))::text);
END $$;

-- Todo fato novo pode mudar a lista "Precisa de você". Sem id de propósito:
-- o Postgres junta avisos iguais da mesma transação.
CREATE FUNCTION core.live_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live('alertas', NEW.organization_id, ARRAY[NEW.property_id], kind => NEW.event_type);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT ON core.event FOR EACH ROW EXECUTE FUNCTION core.live_event();

-- Aviso do campo, resposta, resolução e "visto".
CREATE FUNCTION core.live_notice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ref uuid; org uuid; farm uuid;
BEGIN
  IF TG_TABLE_NAME = 'field_notice' THEN ref := NEW.event_id; ELSE ref := NEW.notice_id; END IF;
  SELECT organization_id, property_id INTO org, farm FROM core.event WHERE id = ref;
  PERFORM core.live('avisos', org, ARRAY[farm], ref::text);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT ON read_model.field_notice
  FOR EACH ROW EXECUTE FUNCTION core.live_notice();
CREATE TRIGGER live AFTER INSERT ON core.notice_resolution
  FOR EACH ROW EXECUTE FUNCTION core.live_notice();

-- Recusado pelo servidor: o veredicto é o que diz de qual organização é.
CREATE FUNCTION core.live_verdict() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org uuid;
BEGIN
  SELECT organization_id INTO org FROM core.device WHERE id = NEW.device_id;
  PERFORM core.live('pendencias', org, ref => NEW.event_id::text);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT ON core.ingestion_verdict
  FOR EACH ROW WHEN (NEW.status = 'CONFLICT') EXECUTE FUNCTION core.live_verdict();

CREATE FUNCTION core.live_conflict() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org uuid;
BEGIN
  SELECT d.organization_id INTO org FROM core.ingestion_verdict v
    JOIN core.device d ON d.id = v.device_id WHERE v.event_id = NEW.event_id;
  PERFORM core.live('pendencias', org, ref => NEW.event_id::text);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER UPDATE ON core.sync_conflict
  FOR EACH ROW EXECUTE FUNCTION core.live_conflict();

-- Aparelhos. O "último sinal" muda a cada pedido do celular: só conta de minuto em minuto.
CREATE FUNCTION core.live_device() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live('aparelhos', NEW.organization_id, ref => NEW.id::text);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT ON core.device
  FOR EACH ROW EXECUTE FUNCTION core.live_device();
CREATE TRIGGER live_update AFTER UPDATE ON core.device FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.label IS DISTINCT FROM NEW.label
     OR OLD.assigned_user_id IS DISTINCT FROM NEW.assigned_user_id
     OR (NEW.last_seen_at IS NOT NULL
         AND (OLD.last_seen_at IS NULL OR NEW.last_seen_at - OLD.last_seen_at > interval '1 minute')))
  EXECUTE FUNCTION core.live_device();

-- Viagem: avisa a organização de origem e, se for outra e já saiu, a de destino.
-- `users` são as contas dos motoristas (o de antes e o de agora).
CREATE FUNCTION core.live_shipment(topic text, shipment uuid, old_driver uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE s record;
BEGIN
  SELECT x.origin_property_id AS origin, x.destination_property_id AS destination,
         x.dispatched_at, o.organization_id AS org, d.organization_id AS dest_org,
         ARRAY(SELECT user_id FROM core.driver WHERE id IN (x.driver_id, old_driver)) AS drivers
    INTO s
    FROM core.shipment x
    JOIN core.property o ON o.id = x.origin_property_id
    LEFT JOIN core.property d ON d.id = x.destination_property_id
   WHERE x.id = shipment;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM core.live(topic, s.org,
    ARRAY[s.origin, CASE WHEN s.dest_org = s.org THEN s.destination END],
    shipment::text, s.drivers);
  -- Posição é só de quem despachou.
  IF topic = 'viagem' AND s.dest_org <> s.org AND s.dispatched_at IS NOT NULL THEN
    PERFORM core.live(topic, s.dest_org, ARRAY[s.destination], shipment::text);
  END IF;
END $$;

CREATE FUNCTION core.live_shipment_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live_shipment('viagem', NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.driver_id END);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT OR UPDATE ON core.shipment
  FOR EACH ROW EXECUTE FUNCTION core.live_shipment_row();

CREATE FUNCTION core.live_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live_shipment('viagem', NEW.shipment_id);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT ON read_model.shipment_checkpoint
  FOR EACH ROW EXECUTE FUNCTION core.live_checkpoint();

-- Um aviso por viagem, não um por ponto: o celular manda até 500 de uma vez.
CREATE FUNCTION core.live_positions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live_shipment('posicao', t.shipment_id)
     FROM (SELECT DISTINCT shipment_id FROM added) t;
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT ON core.shipment_position
  REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION core.live_positions();

-- Cadastros que entram na lista de avisos.
CREATE FUNCTION core.live_registry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live('alertas', NEW.organization_id, kind => TG_ARGV[0]);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT ON core.document
  FOR EACH ROW EXECUTE FUNCTION core.live_registry('DOCUMENTS');
CREATE TRIGGER live AFTER INSERT OR UPDATE ON core.driver
  FOR EACH ROW EXECUTE FUNCTION core.live_registry('SHIPMENTS');
CREATE TRIGGER live AFTER INSERT OR UPDATE ON core.vehicle
  FOR EACH ROW EXECUTE FUNCTION core.live_registry('SHIPMENTS');
CREATE TRIGGER live AFTER INSERT OR UPDATE ON core.partner
  FOR EACH ROW EXECUTE FUNCTION core.live_registry('REGISTRY');
CREATE TRIGGER live AFTER INSERT OR UPDATE ON core.health_protocol
  FOR EACH ROW EXECUTE FUNCTION core.live_registry('HEALTH');
CREATE TRIGGER live AFTER INSERT OR UPDATE OR DELETE ON core.organization_setting
  FOR EACH ROW EXECUTE FUNCTION core.live_registry('FREE');

-- Mudou o que alguém pode ver: a API confere de novo quem está escutando.
CREATE FUNCTION core.live_access() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'app_user' THEN
      PERFORM core.live('acesso', (r->>'organization_id')::uuid, users => ARRAY[(r->>'id')::uuid]);
    WHEN 'organization' THEN
      PERFORM core.live('acesso', (r->>'id')::uuid);
    WHEN 'custom_role_version' THEN
      PERFORM core.live('acesso',
        (SELECT organization_id FROM core.custom_role WHERE id = (r->>'custom_role_id')::uuid));
    WHEN 'support_session' THEN
      PERFORM core.live('acesso', (r->>'organization_id')::uuid, users => ARRAY[(r->>'admin_id')::uuid]);
    WHEN 'device' THEN
      PERFORM core.live('acesso', (r->>'organization_id')::uuid);
    ELSE
      PERFORM core.live('acesso', (r->>'organization_id')::uuid, users => ARRAY[(r->>'user_id')::uuid]);
  END CASE;
  RETURN NULL;
END $$;
CREATE TRIGGER live_access AFTER UPDATE ON core.app_user FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status
     OR OLD.sessions_valid_from IS DISTINCT FROM NEW.sessions_valid_from
     OR OLD.organization_id IS DISTINCT FROM NEW.organization_id)
  EXECUTE FUNCTION core.live_access();
CREATE TRIGGER live_access AFTER UPDATE ON core.organization FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.support_allowed IS DISTINCT FROM NEW.support_allowed)
  EXECUTE FUNCTION core.live_access();
CREATE TRIGGER live_access AFTER INSERT OR UPDATE OR DELETE ON core.user_role_binding
  FOR EACH ROW EXECUTE FUNCTION core.live_access();
CREATE TRIGGER live_access AFTER INSERT OR UPDATE OR DELETE ON core.user_property_binding
  FOR EACH ROW EXECUTE FUNCTION core.live_access();
CREATE TRIGGER live_access AFTER INSERT OR UPDATE ON core.custom_role_version
  FOR EACH ROW EXECUTE FUNCTION core.live_access();
CREATE TRIGGER live_access AFTER INSERT OR UPDATE ON core.support_session
  FOR EACH ROW EXECUTE FUNCTION core.live_access();
CREATE TRIGGER live_access AFTER UPDATE ON core.device FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION core.live_access();

-- ------------------------------------------------- o que cada pessoa fez
-- `items` são as coisas que a pessoa já viu naquele aviso. Coisa nova faz o
-- aviso voltar a ser novo; a que sumiu sai da lista, e se voltar é nova.
CREATE TABLE core.alert_state (
  user_id         uuid NOT NULL REFERENCES core.app_user(id),
  organization_id uuid NOT NULL REFERENCES core.organization(id),
  -- Zeros = aviso da conta inteira (documento, frota, aparelho).
  property_id     uuid NOT NULL,
  alert_key       text NOT NULL,
  status          text NOT NULL CHECK (status IN ('SEEN', 'DONE', 'SNOOZED')),
  items           text[] NOT NULL,
  snooze_until    timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, organization_id, property_id, alert_key)
);
GRANT SELECT, INSERT, UPDATE ON core.alert_state TO traceagro_app;

CREATE FUNCTION core.live_mine() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live('meu', NEW.organization_id, users => ARRAY[NEW.user_id]);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT OR UPDATE ON core.alert_state
  FOR EACH ROW EXECUTE FUNCTION core.live_mine();

-- ------------------------------------------------- conversa do aviso
CREATE TABLE core.notice_reply (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notice_id  uuid NOT NULL REFERENCES core.event(id),
  author_id  uuid NOT NULL REFERENCES core.app_user(id),
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notice_reply_notice_idx ON core.notice_reply (notice_id, created_at);
-- Conversa não se edita nem se apaga.
GRANT SELECT, INSERT ON core.notice_reply TO traceagro_app;

CREATE TABLE core.notice_view (
  notice_id uuid NOT NULL REFERENCES core.event(id),
  user_id   uuid NOT NULL REFERENCES core.app_user(id),
  seen_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notice_id, user_id)
);
GRANT SELECT, INSERT ON core.notice_view TO traceagro_app;

CREATE TRIGGER live AFTER INSERT ON core.notice_reply
  FOR EACH ROW EXECUTE FUNCTION core.live_notice();
CREATE TRIGGER live AFTER INSERT ON core.notice_view
  FOR EACH ROW EXECUTE FUNCTION core.live_notice();
