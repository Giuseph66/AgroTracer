# Documento 24 — Pasta do embarque, rastreio, cocho, papéis e ajustes

Pedido do dono (2026-12-22), itens 2 a 9 de `docs/afazeres/5-pedidos-ouvidos.md`.
Leitor de chip, regra de brinco por estado e tamanho do servidor ficaram de fora
a pedido dele.

## 1. Pasta do embarque

- **DECISÃO — preparar não é fato, é plano.** O embarque em preparo é um `DRAFT`:
  edita-se, troca-se animal, descarta-se. O fato nasce na saída, com
  `SHIPMENT_DISPATCHED` e o mesmo identificador. Por isso o preparo é a única
  escrita de embarque que não passa por evento.
- **DECISÃO — a lista congela na saída.** Só `core.set_draft_animals` troca
  animal, e só em `DRAFT`. Depois da saída a lista é história.
- **DECISÃO — mudou a lista, a conferência do caminhão cai.** O papel que vai com
  o motorista tem que ser o do gado que subiu.
- **DECISÃO — o que falta avisa ou segura, conforme a organização.** GTA, nota e
  conferência têm ajuste próprio; de fábrica, avisam.
- **DECISÃO — a nota é guardada, não emitida.** Do XML se lê número, valor,
  quantidade e chave; documento de pessoa não é gravado à parte. A busca na SEFAZ
  exige certificado digital do cliente e não está feita.

## 2. Rastreio e motorista

- **DECISÃO — ponto de GPS não é evento.** São muitos por hora, não vão para a
  blockchain (R21) e não gastam a sequência do aparelho (R27). Ficam em
  `core.shipment_position`.
- **DECISÃO — só o motorista daquela viagem manda ponto**, da saída à chegada.
  Ponto guardado sem internet sobe até 7 dias depois, se foi marcado antes da
  chegada.
- **DECISÃO — vê o caminho quem é da fazenda de origem e o próprio motorista.** O
  destino, a consulta pública e a chave de integração não veem.
- **DECISÃO — a viagem não depende do celular.** Sem ponto, a página diz há quanto
  tempo não recebe; a chegada continua sendo confirmada pelo destino.
- **DECISÃO — o motorista entra por código**, feito pela fazenda em Frota. O
  aplicativo dele só mostra as viagens e os dados dele.

## 3. Leitura de cocho

- **DECISÃO — escala Elanco (2013)**, de meio em meio, até a organização trocar:

  | Nota | O que é | Trato |
  |---|---|---|
  | 0 | Cocho lambido | +5% |
  | 0,5 | Limpo, menos de 2% de sobra | mantém |
  | 1 | Perto de 10% de sobra | mantém |
  | 2 | Perto de 20% de sobra | −20% |
  | 3 | Metade ou mais de sobra | conferir a leitura |

- **DECISÃO — aumento só com 3 manhãs seguidas de cocho lambido.** Uma manhã só
  pode ser atraso do trato; antes disso a sugestão é manter.
- **DECISÃO — a leitura leva o significado do dia.** O evento `TROUGH_READING`
  grava a nota, o que ela queria dizer e a mudança. Trocar a escala não reescreve
  o passado.
- **DECISÃO — a leitura da manhã manda no trato do dia.** As outras acompanham.
- **DECISÃO — o sistema sugere, não muda o trato.** Quem decide é quem trata.

## 4. Papéis

Regras no Doc 7 §7. Papel próprio parte de papéis prontos e só tira.

## 5. Ajustes

- **DECISÃO — dois donos, duas abas.** Da pessoa (`core.user_preference`): letra,
  tema, movimento, página inicial. Da organização (`core.organization_setting`):
  prazos dos avisos, exigências do embarque, rastreio, escala do cocho. A tela diz
  em cada aba quem é afetado.
- **DECISÃO — só o produtor e o administrador de toda a organização mudam a
  segunda**, com auditoria (`SETTINGS_UPDATED`). O suporte não muda.

## 6. Blockchain

- **DECISÃO — o menu diz "Blockchain"** e a página junta as provas por viagem,
  lote e animal.
- **DECISÃO — simulação não é prova.** Enquanto a rede for simulada, a página diz
  isso e a consulta pública do lote não conta o envio como comprovado.

## 7. Ajuda dentro do site

- **DECISÃO — a ajuda não usa serviço de fora.** Responde com o conteúdo escrito
  no próprio site e leva até a tela. Mandar pergunta e dado da fazenda para outra
  empresa exige acordo e chave que não temos.
