-- Dois cadastros da mesma pessoa viram um: o que sobra guarda para onde foi,
-- para um registro antigo (ou feito sem internet) continuar achando o motorista.
ALTER TABLE core.driver ADD COLUMN merged_into uuid REFERENCES core.driver(id);

-- Aparelho desligado da conta: não ocupa vaga de celular e precisa entrar de
-- novo. Não é bloqueio (`status`): o mesmo telefone pode voltar.
ALTER TABLE core.device ADD COLUMN released_at timestamptz;
