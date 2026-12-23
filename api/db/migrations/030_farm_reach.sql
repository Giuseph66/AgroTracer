-- Quem alcança cada fazenda (Doc 7 §5). Sem fazenda marcada a pessoa vê todas,
-- o que só pode valer por escolha: esta coluna guarda que alguém escolheu "todas,
-- até as novas". Sem a escolha, fazenda cadastrada depois não aparece sozinha.
ALTER TABLE core.app_user
  ADD COLUMN IF NOT EXISTS all_properties boolean NOT NULL DEFAULT false;
