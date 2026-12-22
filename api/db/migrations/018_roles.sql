-- Papel próprio põe um vínculo por papel de partida. Dois papéis próprios que
-- partem do mesmo papel pronto, dados na mesma hora, batiam na chave antiga.
ALTER TABLE core.user_role_binding
  DROP CONSTRAINT IF EXISTS user_role_binding_user_id_organization_id_role_code_valid_f_key;
CREATE UNIQUE INDEX IF NOT EXISTS user_role_binding_uq
  ON core.user_role_binding (user_id, organization_id, role_code, valid_from, custom_role_id)
  NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS user_role_binding_custom_idx
  ON core.user_role_binding (custom_role_id) WHERE custom_role_id IS NOT NULL;
