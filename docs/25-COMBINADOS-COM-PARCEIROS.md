# 25 — Histórico e combinados com parceiros

Pedido de quem usa (23/12/2026): abrir um parceiro e ver tudo o que já houve com
ele, e deixar registrado o que se conversa e combina.

## DECISÃO: combinado é anotação administrativa, não evento

AGENTS §3.1 manda para o catálogo de eventos o **fato de domínio** (o que
aconteceu com o gado). Conversa, empréstimo, parceria e acerto são anotação de
quem administra a fazenda, levam preço e nome de pessoa e não provam nada sobre
o animal. Por isso ficam em `core.partner_note` (migração 025), **fora do
pipeline de eventos**: não têm hash, não são ancorados e nunca vão para a
blockchain (R21, AGENTS §3.6).

- **Nada se apaga.** Corrigir grava uma linha nova com `correction_of`; a antiga
  continua legível. Encerrar preenche quem, quando e como. O papel da aplicação
  não tem `DELETE`, e `UPDATE` só nas três colunas de encerramento.
- **Auditoria** em "Quem mexeu" diz quem anotou, corrigiu ou encerrou e com qual
  parceiro. Texto e valor não se repetem lá.
- **Quem lê:** Produtor, Técnico, Administrador (da fazenda e do sistema) e
  Auditor, com a área de cadastro. **Quem anota:** Produtor, Técnico e
  Administrador da fazenda. Cada combinado guarda a fazenda em foco, e quem tem
  fazendas marcadas só vê os delas.
- Entra na cópia de segurança da conta (`combinados`).

## Histórico

`GET /v1/registry/partners/:id/history` junta o que já está registrado:
embarques para ele (venda, abate, outro), viagens como transportador, volta de
gado entregue, abates e documentos dos embarques. Cada parte só sai para quem vê
a área dela. Rascunho e cancelado aparecem com a situação e não entram nas somas.

**Fica de fora:** compra de gado. Nenhum registro liga hoje a entrada de um
animal ao parceiro vendedor, e a tela diz isso em vez de deduzir pelo nome.
