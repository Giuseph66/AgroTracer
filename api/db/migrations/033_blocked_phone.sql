-- Bloqueio do telefone, não só da instalação do app.
--
-- `hardware_id` é o número do Android, que continua o mesmo quando o aplicativo
-- é reinstalado. `block_note` é o recado que o telefone bloqueado mostra.
ALTER TABLE core.device ADD COLUMN IF NOT EXISTS hardware_id text;
ALTER TABLE core.device ADD COLUMN IF NOT EXISTS block_note text;
ALTER TABLE core.device ADD COLUMN IF NOT EXISTS blocked_by uuid REFERENCES core.app_user(id);
CREATE INDEX IF NOT EXISTS device_hardware_idx ON core.device (organization_id, hardware_id)
  WHERE hardware_id IS NOT NULL;

-- Tentativa de telefone bloqueado aparece nos avisos sem recarregar a tela.
CREATE FUNCTION core.live_refused() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live('alertas', NEW.organization_id);
  RETURN NULL;
END $$;
CREATE TRIGGER live_refused AFTER INSERT ON core.audit_log
  FOR EACH ROW WHEN (NEW.action = 'DEVICE_REFUSED') EXECUTE FUNCTION core.live_refused();
