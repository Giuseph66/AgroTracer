# Revisão do site, 23/12/2026

O que apareceu ao percorrer o site tela por tela. Tamanho: **P** pequeno, **M** médio, **G** grande.

## Em obra

- [x] **Busca do alto serve para a tela aberta**, além de achar o animal. _(23/12/2026)_ (M)
- [x] **Escolher quantas linhas por página**, de 15 a 500, em toda tabela. _(23/12/2026)_ (P)
- [x] **Busca e filtro onde falta:** pastos, cocho por lote, vacinas e remédios, calendário, exames, embarques. As outras listas passaram a usar o campo do alto, que também acha pasto, lote, embarque, pessoa e parceiro. _(23/12/2026)_ (M)
- [ ] **"Nada com X" em tabela do lado.** Em Vacinas, Provas e Calendário, a lista que não tem o que foi escrito avisa isso mesmo quando outra lista da tela achou. (P)
- [x] **Abate com painel do período**, busca e páginas. _(23/12/2026)_ (M)
- [ ] **Condenação no abate pelo app.** O site já anota peso e motivo ao informar a carcaça; o app ainda não pergunta. (P)
- [x] **Pendências mais completas.** _(23/12/2026)_ (M)
- [x] **Histórico com cada parceiro:** vendas, abates, transporte, documentos e combinados. _(23/12/2026)_ (M)
- [ ] **Compra ligada ao vendedor.** A entrada de gado comprado não diz de qual parceiro veio, então compras não aparecem no histórico dele. (M)
- [x] **Pessoas com busca e filtro.** Busca pelo campo do alto; filtros por papel, situação, fazenda e jeito de entrar, guardados no endereço. _(23/12/2026)_ (P)
- [x] **Motorista é uma pessoa só.** Quem ganha o papel Transportador entra na frota; as duas telas dizem quem tem e quem não tem acesso, com o mesmo número. Nome parecido só vira sugestão. _(23/12/2026)_ (M)
- [ ] **Cadastros de motorista repetidos.** Não há como juntar dois cadastros da mesma pessoa; hoje se desativa o que sobra. (P)
- [x] **Aparelhos para fazenda com muita gente:** busca, filtro, bloquear vários, detalhe com quem usou, entradas, recusados e endereço de rede (90 dias, só quem administra). _(23/12/2026)_ (M)
- [ ] **Conferir o endereço de rede em produção.** Atrás do túnel é preciso `TRUST_PROXY_HOPS`, senão todo aparelho aparece com o endereço do proxy. (P)
- [x] **Termo de uso** dizendo que o aparelho é rastreado e o que fica guardado. Feito em 23/12/2026: página no site e tela no app (funciona sem internet e fala), com o "li e entendi" guardado por pessoa e versão. (P)
- [ ] **Revisão do termo por advogado**, e definir o encarregado de dados e o canal de contato (Doc 13 §1). (P)
- [ ] **Prazos de guarda que faltam**: a posição gravada num aviso de viagem e o cadastro de aparelho não têm limpeza automática. Decidir se precisam. (M)
- [x] **Quem mexeu abre o detalhe** do que mudou e traz o que veio dos aparelhos, com filtros e páginas feitas no servidor. _(23/12/2026)_ (M)
- [ ] **Antes e depois em fazenda, organização, papéis e calendário.** Essas mudanças ainda dizem só o que mudou. Entrada no site com senha não é registrada. (P)
- [x] **Papéis e acessos refeita.** Abre numa pessoa e diz em palavras o que ela anota, o que só olha e o que não vê; responde quem mexe em cada assunto; tira acesso de uma pessoa sem mexer nas outras. _(23/12/2026)_ (G)
- [ ] **Tirar acesso de quem junta papéis diferentes.** Quando os papéis têm cortes diferentes, a tela manda usar "Mudar o papel". (P)
- [ ] **Atalho de Pessoas para os acessos.** A lista de pessoas não leva a `/papeis?pessoa=` da própria pessoa. (P)
- [x] **Administrador do sistema com planos:** o que cada cliente pode ver e quanto pode usar. Vale por cima dos papéis da fazenda. _(23/12/2026)_ (G)
- [x] **Fazenda nova só com autorização do administrador do sistema.** Vale também para mudar estado, inscrição ou código oficial e para reativar. _(23/12/2026)_ (P)
- [ ] **Vender papéis próprios e blockchain como itens do plano.** Ficaram fora da primeira versão: todo plano tem. (M)
- [ ] **Liberar vaga de celular sem suspender a pessoa.** Hoje a vaga só volta quando a pessoa é suspensa. (P)
- [ ] **Teste da inscrição estadual repetida no pedido de fazenda.** O teste antigo cobria a troca direta, que agora passa por pedido. (P)
- [ ] **Testes de API deixam a conta de teste só com algumas fazendas.** Os testes que criam fazenda na conta de exemplo restringem quem não marcou "todas", e o teste de sanidade falha numa segunda rodada no mesmo banco. (P)
- [x] **Tela "Avisos"** com o sino, novo, visto, feito e adiar, filtros e busca. _(23/12/2026)_ (G)
- [x] **Avisos do campo:** filtros por pessoa e dia, ligar ou chamar no WhatsApp quem avisou e conversa no aviso. _(23/12/2026)_ (M)
- [ ] **Foto e lugar no aviso do campo.** Hoje o aplicativo manda só tipo, pasto, animal e texto. (M)
- [x] **Aplicativo: quem avisou vê que viram, responderam ou resolveram.** _(23/12/2026)_ (M)
- [ ] **Aviso no celular com o aplicativo fechado.** Precisa de um serviço de fora (FCM, do Google). Falta: conta do projeto Firebase e o arquivo de configuração do Android; guardar o endereço de cada aparelho na API (e apagar ao sair); a API enviar ao gravar resposta, solução ou aviso urgente, sem o conteúdo na mensagem (só "tem novidade"); pedir a permissão no aparelho. Para iPhone, conta de desenvolvedor da Apple. (G)
- [ ] **Responder o aviso pelo aplicativo.** Hoje a conversa é escrita no site; o aplicativo só mostra. (M)
- [x] **Avisos e viagens em tempo real**, sem recarregar a página. _(23/12/2026)_ (G)
- [ ] **Site trava ao selecionar texto.** (P)

## Para dar atenção depois

- [ ] **Trazer planilha.** Rever a tela inteira. (M)
- [ ] **Blockchain.** Rever o que a tela mostra e para quem. (M)
- [ ] **Relatórios.** Rever quando o resto estiver pronto. (M)
- [ ] **Cobrança dos planos.** O plano controla o acesso; cobrar continua fora do sistema. (G)
