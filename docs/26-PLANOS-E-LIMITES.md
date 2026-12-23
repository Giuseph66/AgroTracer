# Documento 26 — Planos e limites

O administrador do sistema (ADMP) define o que cada cliente usa e quanto. Vale
por cima dos papéis da fazenda (Doc 7). O plano não cobra: a cobrança é
acompanhada à parte (§7).

## 1. Modelo (migração 028, só acrescenta)

| Tabela | Guarda |
|---|---|
| `core.plan` + `core.plan_version` | nome (pode mudar), estado de cada recurso e limites; mudança = versão nova |
| `core.organization_plan` | plano do cliente, exceções, validade (`válido até`, inclusive, hora de Brasília) e motivo; troca = linha nova |
| `core.property_request` | pedido de fazenda nova ou de mudança, resposta e motivo |
| `core.plan_outside` | registro do celular que chegou fora do plano, com a hora do servidor |

- **Sem plano = tudo liberado.** É como ficam os clientes que já existiam. Voltar
  alguém para sem plano pede confirmação. Cliente novo nasce com plano.
- O plano "Completo" vem semeado: tudo em "usa", sem limite.
- Editar um plano muda todos os clientes dele. Plano com cliente não se arquiva.
- Exceção do cliente: chave ausente **herda** do plano; limite nulo é **sem limite**.
- Auditoria nos dois livros: `PLAN_*`, `CLIENT_PLAN_CHANGED`, `FARM_*`. A troca
  avisa as telas abertas pelo canal ao vivo (tópico `plano`).

## 2. Três estados por recurso

| Estado | Efeito |
|---|---|
| **Usa** | normal |
| **Só consulta** | lê tudo, não cria. Padrão ao desligar |
| **Não aparece** | some do menu e das leituras daquela área (painel, alertas, busca, indicadores, relatórios). Nada se apaga e a cópia dos dados traz tudo |

Recursos: Sanidade, Reprodução, Pastos, Lotes, Leitura de cocho (pede Pastos),
Brinco eletrônico (chip), Embarques e viagens, Frota e GTA (pede Embarques),
Rastreio do caminhão por GPS (pede Embarques), Abate, Documentos, Relatórios e
indicadores, Integração com outro sistema. O que depende de outro fica no pior
dos dois estados. O básico do rebanho (animal, pesagem, nascimento, entrada,
morte, aviso) nunca se desliga.

- **Coisa aberta:** "não aparece" com embarque, quarentena, exame ou abate em
  andamento fica como "só consulta" até fechar (`plan.open`). Conta também o
  animal que faltou na chegada e a carcaça sem corte (até 90 dias). Rascunho só
  conta para quem o montou.
- **Fechar sempre pode:** receber, cancelar, liberar quarentena, parto, resultado
  de exame, GTA e documento de viagem que já saiu, carcaça e cortes de animal
  abatido, correção, apagar rascunho de embarque. O arquivo de uma viagem na
  estrada se guarda dizendo a viagem (`POST /v1/documents?shipmentId=`), por quem
  envia ou por quem recebe.
- **Registro recusado não some:** de área que não aparece, a administração sem
  corte ainda vê e encerra a pendência, só com o tipo, quem, quando, aparelho e
  fazenda. Os demais não veem a pendência nem a contagem dela.
- **Dossiê e relatórios** seguem o "não aparece" e o papel próprio. Carência e
  quarentena continuam aparecendo; na movimentação, a linha que muda o saldo
  fica, sem dizer que foi viagem ou abate. A cópia dos dados traz tudo, com os
  papéis próprios e as versões deles.
- **Vencido:** tudo que era "usa" vira "só consulta"; não entra pessoa, celular
  nem fazenda. O celular perdido ainda se troca.

## 3. Onde a API decide (`api/src/plans`)

O plano **não** entra em `grants`, `areas` nem `permissions`: esses são só do
papel. Vai à parte na sessão: `plan: { name, expiresOn, expired, states, open,
limits }`. O app usa `plan` só para esconder ações de criar; misturar com
`areas` fazia o app instalado esconder o recebimento de gado.

| Ponto | Regra |
|---|---|
| Guard | mapa **método + modelo exato** (`ROUTE_RESOURCE`); recusa `ERR-PLAN-OFF`, nunca `ERR-AUTH-403`. Toda rota está no mapa ou em `BASE_ROUTES` (teste cobra) |
| Leituras compostas | `hiddenFor`, `planHides` e `areaHidden` |
| `/events/web` | devolve o veredicto já existente (R23) antes de recusar por plano |
| Celular (`/sync/batches`, `/events`) | **nunca recusa por plano**: grava e anota em `plan_outside` |
| Indicadores | sem Relatórios sobram o peso e a agenda |
| Rastreio | decidido por viagem, pelo plano vigente quando o servidor recebeu a saída |
| Suporte e chave | obedecem ao plano do cliente |

## 4. Limites

- **Pessoas ativas, pessoas com celular e fazendas em uso** barram. **Cabeças só
  avisam.**
- Vaga de celular é da pessoa ativa que já entrou por um (`app_user.phone_at`);
  libera suspendendo a pessoa. Aparelho compartilhado conta cada pessoa que entra
  nele. Trocar aparelho perdido ou bloqueado é sempre livre. A recusa vem já ao gerar
  o código e não conta como tentativa errada.
- A organização é travada primeiro em todos os caminhos (conta e grava na mesma
  transação, sem nó).
- Baixar o limite não desliga ninguém; só não entra gente nova.

## 5. Fazenda

- Fazenda nova **só com autorização**, para todos os clientes: o dono pede em
  Propriedades, a plataforma autoriza ou recusa com motivo. O cliente novo já
  nasce com a primeira.
- Pedido não desativa fazenda: isso é do cliente, em Propriedades, que confere
  gado e viagem. Fazenda desativada não recebe registro novo (vira pendência
  `PROPERTY_INACTIVE`). Passa o que termina ou documenta algo que já aconteceu
  (inclusive documento e abate informado depois) e o que o celular anotou antes
  de desativar.
- Só a administração sem corte passa a ver sozinha a fazenda nova; papel próprio
  limitado sem fazenda marcada fica nas que já existiam.
- Mudar UF, inscrição estadual ou código oficial, e reativar, também é pedido.
  Nome e ponto no mapa o cliente muda sozinho.
- Cadastro direto (`POST /v1/properties`) só em suporte, respeitando o limite.

## 6. Fora desta versão

Papéis próprios e blockchain como itens vendáveis; preço, boleto e Pix; contagem
de documentos guardados por área desligada.

## 7. Cobrança acompanhada à mão

- `core.billing` (migração 036): próximo vencimento, dias de aviso e anotação
  interna, por cliente; cada mudança é uma linha. Não guarda valor.
- Situação pela data de Brasília: em dia, vence em N dias, atrasada. PROD e ADMO
  veem o aviso no site dentro do prazo de aviso e no atraso.
- **Não suspende nem muda o plano sozinha.** A validade do plano (§4) é outra
  coisa: ela põe o cliente em só consulta; o vencimento da cobrança, não.
