-- Pedido de ajuda no canal: quem cuida da plataforma sabe na hora que há
-- pedido esperando. O aviso vai para a organização da plataforma, nunca para a
-- do cliente, e sem conteúdo.
CREATE FUNCTION core.live_help() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org uuid;
BEGIN
  FOR org IN SELECT id FROM core.organization WHERE org_type = 'FOUNDATION' LOOP
    PERFORM core.live('ajuda', org);
  END LOOP;
  RETURN NULL;
END $$;

-- Abrir e responder gravam mensagem; encerrar muda o pedido.
CREATE TRIGGER live AFTER INSERT ON core.help_message
  FOR EACH ROW EXECUTE FUNCTION core.live_help();
CREATE TRIGGER live AFTER UPDATE OF closed_at ON core.help_request
  FOR EACH ROW EXECUTE FUNCTION core.live_help();
