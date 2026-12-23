-- Tarefas da equipe: pedido de trabalho, não fato do gado. Não é evento, não
-- entra no hash nem prova nada; marcar "feito" não cria vacina, peso nem outro
-- registro. Só acrescenta; a API antiga continua funcionando com ela.
CREATE TABLE core.task (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organization(id),
  property_id     uuid NOT NULL REFERENCES core.property(id),
  title           text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  -- Nulo = qualquer pessoa da fazenda.
  assignee_id     uuid REFERENCES core.app_user(id),
  paddock_id      uuid REFERENCES core.paddock(id),
  animal_id       uuid REFERENCES core.animal(id),
  due_on          date NOT NULL,
  created_by      uuid NOT NULL REFERENCES core.app_user(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  done_by         uuid REFERENCES core.app_user(id),
  -- A hora em que a pessoa tocou "feito", mesmo que sem internet.
  done_at         timestamptz,
  cancelled_by    uuid REFERENCES core.app_user(id),
  cancelled_at    timestamptz,
  CHECK ((done_at IS NULL) = (done_by IS NULL)),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)),
  CHECK (done_at IS NULL OR cancelled_at IS NULL)
);
CREATE INDEX task_open_idx ON core.task (property_id, due_on) WHERE done_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX task_done_idx ON core.task (property_id, done_at DESC) WHERE done_at IS NOT NULL;
-- Tarefa não se apaga: cancela.
GRANT SELECT, INSERT, UPDATE ON core.task TO traceagro_app;

CREATE FUNCTION core.live_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM core.live('tarefas', NEW.organization_id, ARRAY[NEW.property_id], NEW.id::text);
  RETURN NULL;
END $$;
CREATE TRIGGER live AFTER INSERT OR UPDATE ON core.task
  FOR EACH ROW EXECUTE FUNCTION core.live_task();
