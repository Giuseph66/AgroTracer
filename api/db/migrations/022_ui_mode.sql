-- Modo da interface do aplicativo que o administrador escolheu para a pessoa;
-- nulo = ela mesma escolhe (Doc 20 §6). Só organiza a tela, nunca dá permissão.
ALTER TABLE core.app_user
  ADD COLUMN IF NOT EXISTS ui_mode text
  CHECK (ui_mode IN ('management', 'field', 'operator', 'technical'));
