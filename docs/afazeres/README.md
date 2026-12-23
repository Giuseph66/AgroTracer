# Afazeres

Lista viva do que falta. Pode editar à vontade: é aqui que se anota o que
apareceu, o que mudou e o que ficou pronto.

| Arquivo | O que tem |
|---|---|
| [1-nao-feito.md](1-nao-feito.md) | O que ainda não existe e o que está travando |
| [2-atencao.md](2-atencao.md) | O que precisa de cuidado antes de vender e hospedar |
| [3-ideias-app.md](3-ideias-app.md) | Ideias para o aplicativo do curral |
| [4-ideias-site.md](4-ideias-site.md) | Ideias para o site e para quem vende o sistema |
| [5-pedidos-ouvidos.md](5-pedidos-ouvidos.md) | O que foi pedido em conversa, em ordem de urgência |
| [6-teste-no-celular.md](6-teste-no-celular.md) | O que apareceu usando o aplicativo num celular de verdade |
| [7-revisao-do-site.md](7-revisao-do-site.md) | O que apareceu ao percorrer o site tela por tela |
| [8-viagens.md](8-viagens.md) | Viagens: rastreio, avisos e a tela da viagem |
| [9-nota-fiscal.md](9-nota-fiscal.md) | A aba de nota fiscal e a referência da tela |
| [10-rodada-23-12.md](10-rodada-23-12.md) | O que sobrou da rodada de 23/12 |
| [feito.md](feito.md) | Resumo do que já saiu da lista |

## O que falta, em detalhe

Atualizado em 23/12/2026. Dá para decidir lendo só aqui; o arquivo de cada bloco
tem o resto. (P) é pequeno, (M) médio, (G) grande.

### Primeiro: conferir o que acabou de sair ([10](10-rodada-23-12.md))

- **No telefone:** entrar com código marcando "li e concordo"; bloquear o celular
  e tentar voltar, inclusive reinstalando; trocar de fazenda; filtros do Rebanho.
  Nada disso foi testado num aparelho.
- **Animações:** estão no APK instalado, mas fora do GitHub até você autorizar.
- **Pessoas:** falta você apontar o que ainda incomoda; decidir se quem já existe
  fica só na Santa Rita; tirar as pessoas de teste da base.
- **Campos de escolha:** fora a fazenda e o Rebanho, o site usa o do navegador.

### Planos e limites ([10](10-rodada-23-12.md))

- Gerente limitado sem fazenda marcada enxerga fazenda nova.
- Registro recusado fica sem ter onde resolver quando a área "não aparece".
- Plano vencido barra documento de caminhão que já está na estrada.
- Um pedido pela API pode desativar fazenda sem o administrador perceber.
- Recebimento com falta e carcaça sem corte não contam como coisa aberta.
- Rascunho de outro cliente muda o que o destino vê.
- Limite de celulares se burla compartilhando aparelho.
- Dossiê e relatórios mostram o que o plano esconde nas telas.

### Nota fiscal ([9](9-nota-fiscal.md))

- Aba própria no menu, com lista das notas ligadas aos embarques.
- Rascunho com o DANFE ao lado, preenchido pelo que o sistema sabe, marcado "sem
  validade fiscal".
- Emitir de verdade pede certificado do cliente e SEFAZ, ou serviço contratado:
  decisão sua. Desde 05/01/2026 o produtor já é obrigado a emitir.

### Viagens ([8](8-viagens.md))

- Conferir no celular do motorista: tela apagada, sem internet, "Parar de
  mandar", fechar e reabrir, reiniciar, modo avião.
- Desenhar o caminho em cima da estrada: servidor próprio (posição não sai) ou
  serviço pago (posição sai para terceiro). Falta decidir.
- Chegada e desvio são medidos em linha reta. Cidade fora de MT e GO precisa ser
  incluída na lista.

### Site ([7](7-revisao-do-site.md))

- Compra de gado não diz de qual parceiro veio.
- Condenação no abate só se anota no site.
- Motorista repetido não dá para juntar.
- Histórico de "antes e depois" falta em fazenda, organização, papéis e calendário.
- Foto e lugar no aviso do campo; responder aviso pelo aplicativo.
- Aviso com o aplicativo fechado precisa de conta no Firebase.
- Rever depois: trazer planilha, blockchain e relatórios.

### Antes de vender e hospedar ([2](2-atencao.md))

- **Prazos:** 1º/01/2027 começa o PNIB; 10/01/2027 comprova brucelose.
- Domínio e HTTPS (sem isso a senha viaja aberta), segredos da API, trocar as
  senhas de laboratório, cópia automática fora da máquina, monitoramento.
- Contrato e termo: advogado, razão social, encarregado de dados.

### Depende de contrato, credencial ou aparelho ([1](1-nao-feito.md), [5](5-pedidos-ouvidos.md))

- GTA, SISBOV/PNIB, WhatsApp automático, e-mail de recuperação, blockchain com
  parceiros.
- Leitor de chip e balança ligados ao aplicativo (o que os produtores mais
  cobram), banco do celular criptografado.

### Dá para fazer quando quiser ([1](1-nao-feito.md), [3](3-ideias-app.md), [4](4-ideias-site.md))

- Restaurar cópia pelo site, planilha `.xlsx`, exame de vários animais de uma
  vez, sincronizar só o que mudou, mesma pessoa em dois clientes.
- Ideias de app: apartar no brete, alerta de carência na pesagem, contar o pasto,
  ronda, tarefas do dia, recado de voz, foto do animal.
- Ideias de site: comprovante da brucelose, painel do PNIB, tarefas da equipe,
  quando vender, custos, estoque, cobrança e implantação guiada.

## Como usar

- `- [ ]` está por fazer. Ficou pronto: tire daqui e ponha uma linha em
  [feito.md](feito.md).
- Item novo entra na lista certa, com uma linha dizendo por que importa.
- Item grande que for entrar em obra ganha uma seção em
  [19-BACKLOG-IMPLEMENTACAO.md](../19-BACKLOG-IMPLEMENTACAO.md), com o critério de
  pronto, e aqui fica o link.
- Desistiu de um item? Apague. O histórico fica no git.
