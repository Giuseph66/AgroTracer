# Revisão do site, 23/12/2026

O que apareceu ao percorrer o site tela por tela. Tamanho: **P** pequeno, **M** médio, **G** grande.

## Em obra

- [ ] **"Nada com X" em tabela do lado.** Em Vacinas, Provas e Calendário, a lista que não tem o que foi escrito avisa isso mesmo quando outra lista da tela achou. (P)
- [ ] **Condenação no abate pelo app.** O site já anota peso e motivo ao informar a carcaça; o app ainda não pergunta. (P)
- [ ] **Compra ligada ao vendedor.** A entrada de gado comprado não diz de qual parceiro veio, então compras não aparecem no histórico dele. (M)
- [ ] **Cadastros de motorista repetidos.** Não há como juntar dois cadastros da mesma pessoa; hoje se desativa o que sobra. (P)
- [ ] **Conferir o endereço de rede em produção.** Atrás do túnel é preciso `TRUST_PROXY_HOPS`, senão todo aparelho aparece com o endereço do proxy. (P)
- [ ] **Revisão do termo por advogado**, e definir o encarregado de dados e o canal de contato (Doc 13 §1). (P)
- [ ] **Prazos de guarda que faltam**: a posição gravada num aviso de viagem e o cadastro de aparelho não têm limpeza automática. Decidir se precisam. (M)
- [ ] **Antes e depois em fazenda, organização, papéis e calendário.** Essas mudanças ainda dizem só o que mudou. Entrada no site com senha não é registrada. (P)
- [ ] **Tirar acesso de quem junta papéis diferentes.** Quando os papéis têm cortes diferentes, a tela manda usar "Mudar o papel". (P)
- [ ] **Atalho de Pessoas para os acessos.** A lista de pessoas não leva a `/papeis?pessoa=` da própria pessoa. (P)
- [ ] **Vender papéis próprios e blockchain como itens do plano.** Ficaram fora da primeira versão: todo plano tem. (M)
- [ ] **Liberar vaga de celular sem suspender a pessoa.** Hoje a vaga só volta quando a pessoa é suspensa. (P)
- [ ] **Teste da inscrição estadual repetida no pedido de fazenda.** O teste antigo cobria a troca direta, que agora passa por pedido. (P)
- [ ] **Testes de API deixam a conta de teste só com algumas fazendas.** Os testes que criam fazenda na conta de exemplo restringem quem não marcou "todas", e o teste de sanidade falha numa segunda rodada no mesmo banco. (P)
- [ ] **Foto e lugar no aviso do campo.** Hoje o aplicativo manda só tipo, pasto, animal e texto. (M)
- [ ] **Aviso no celular com o aplicativo fechado.** Precisa de um serviço de fora (FCM, do Google). Falta: conta do projeto Firebase e o arquivo de configuração do Android; guardar o endereço de cada aparelho na API (e apagar ao sair); a API enviar ao gravar resposta, solução ou aviso urgente, sem o conteúdo na mensagem (só "tem novidade"); pedir a permissão no aparelho. Para iPhone, conta de desenvolvedor da Apple. (G)
- [ ] **Responder o aviso pelo aplicativo.** Hoje a conversa é escrita no site; o aplicativo só mostra. (M)
- [ ] **Site trava ao selecionar texto.** (P)

## Para dar atenção depois

- [ ] **Trazer planilha.** Rever a tela inteira. (M)
- [ ] **Blockchain.** Rever o que a tela mostra e para quem. (M)
- [ ] **Relatórios.** Rever quando o resto estiver pronto. (M)
- [ ] **Cobrança dos planos.** O plano controla o acesso; cobrar continua fora do sistema. (G)
