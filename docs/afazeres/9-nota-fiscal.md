# Nota fiscal: uma aba própria

Pedido em 23/12/2026. A referência é a tela que o parceiro do projeto desenhou
("Documentos Fiscais", modo demonstração, sem validade fiscal). A foto não está
no repositório: ela mostra as abas e favoritos do navegador de quem tirou.

Hoje o sistema lê e guarda a nota emitida fora, junto dos documentos. Não emite.

## O que a referência mostra

- Item próprio no menu, "Documentos Fiscais" (NF-e e CT-e), com "Criar NF-e"
  (rascunho) logo abaixo, perto das guias de trânsito (GTA).
- Botões no alto: Nova NF-e, Editar dados, Ocultar painel fiscal, Restaurar
  exemplo, Salvar rascunho, Imprimir ou PDF.
- Tela em duas metades. À esquerda, o formulário: número, série, data de
  emissão e de saída, protocolo, tipo de operação (saída ou entrada), natureza da
  operação, chave de acesso de 44 números, emitente (razão social, CNPJ,
  inscrição estadual, do substituto, endereço, município, UF, CEP, telefone,
  regime tributário) e, mais abaixo, os demais blocos da nota.
- À direita, o DANFE montado na hora, com uma segunda aba para o XML.
- Faixa avisando que é demonstração e não vale como documento fiscal.

## O que fazer

- [ ] **Aba "Nota fiscal" no menu**, separada de Documentos, só para quem pode
  ver embarque e venda. (M)
- [ ] **Lista das notas** já guardadas, ligadas ao embarque, com busca por número,
  chave, destinatário e data. (M)
- [ ] **Rascunho com prévia do DANFE** ao lado do formulário, preenchido com o que
  o sistema já sabe (fazenda, parceiro, animais do embarque), marcado "sem
  validade fiscal". No celular, formulário e prévia em abas. (G)
- [ ] **Decidir a emissão de verdade.** Precisa de certificado digital do cliente e
  credenciamento na SEFAZ, ou de um serviço de emissão contratado. Sem isso a
  tela não pode parecer que emite. (G, depende de decisão)
