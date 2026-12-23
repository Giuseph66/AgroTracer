-- Foto do aviso do campo. Só acrescenta; a API antiga continua funcionando.
-- Como o lugar, vai fora do evento: não entra no hash, no histórico nem na
-- blockchain, e só quem abre o aviso a vê. Uma por aviso.
CREATE TABLE core.notice_photo (
  notice_id  uuid PRIMARY KEY REFERENCES core.event(id),
  content    bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 1572864),
  created_by uuid NOT NULL REFERENCES core.app_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON core.notice_photo TO traceagro_app;
CREATE TRIGGER live AFTER INSERT ON core.notice_photo
  FOR EACH ROW EXECUTE FUNCTION core.live_notice();
