# Documento 21 — O que é do app e o que é do site

Data de referência: 2026-12-22.

## 1. Por que separar

O app cresceu com telas de escritório (pessoas, mapa de divisas, GTA,
exportação) que quem trabalha no curral não usa e não consegue ler. Pedido do
responsável: **o complexo vai para o site; no celular fica só o que se usa no
campo**, pensado para uma pessoa idosa que mal lê.

| | App (Flutter) | Site (React) |
|---|---|---|
| Quem usa | Quem mexe com o gado | Quem cuida da fazenda |
| Onde | Curral, sol, luva, sem internet | Mesa, computador, com internet |
| Como entra | Código de 8 números, uma vez | E-mail e senha |
| Faz | Ler brinco, pesar, vacinar, nascimento, morte, trocar brinco, mudar de pasto, receber embarque, avisar da viagem, ver o que falta enviar | Painel, rebanho e ficha completa, correções, desenho de pastos, lotes, catálogo de produtos, montar embarque, viagens e GTA, documentos, exames, calendário, reprodução, abate, parceiros e frota, importação, pendências, pessoas, aparelhos, propriedades, relatórios, provas, auditoria |
| Sem internet | Funciona inteiro e envia depois | Não funciona, e diz isso |

Regra para tela nova: se exige ler parágrafo, preencher mais de uma resposta
por tela ou comparar números, é do site.

## 2. Decisões

- **DECISÃO — React no site.** `web/` usa React 18, Vite, React Router,
  TanStack Query e Leaflet. Pedido explícito do responsável; Flutter web pesa
  no carregamento e não serve bem tabela, impressão e busca do navegador. Sem
  biblioteca de componentes: as peças estão em `web/src/ui/` e seguem os tokens
  do AGENTS §2.2.
- **DECISÃO — um servidor só.** A API entrega `web/dist` em `/`. Sem CORS, sem
  segunda hospedagem. `WEB_DIST` muda o caminho; pasta ausente só desliga o site.
- **DECISÃO — voz do aparelho.** `flutter_tts` usa o motor de fala do próprio
  sistema: funciona sem internet quando a voz pt-BR está instalada e nada sai do
  aparelho. Sem motor, o app fica mudo e continua funcionando.
- **DECISÃO — envio com o aplicativo fechado.** `workmanager` (WorkManager do
  Android) acorda o app quando há rede e fila. O trabalho de fundo só lê a
  fila; o veredicto fica à parte e o app junta ao abrir, porque dois lados
  gravando a mesma fila apagariam registro. O sistema escolhe a hora.
- **DECISÃO — rastreio da viagem em serviço nativo.** No Android quem lê o GPS,
  guarda e envia é o `TripService` (Kotlin, `LocationManager` e SQLite do
  sistema, sem dependência nova), e só ele; o `TripTracker` liga, desliga e
  mostra. Assim a posição segue com o app fechado sem duas fontes de pontos. Aviso
  fixo com "Parar de mandar", `stopWithTask=false` e `START_STICKY`. O serviço lê
  a sessão gravada pelo app e nunca a renova nem apaga. Depois de "forçar
  parada" nada volta sozinho: retoma ao abrir. Para o sistema recriar o serviço
  depois de matá-lo por memória é preciso local "o tempo todo" (Android 14 recusa
  sem ele), e a economia de bateria pode impedir mesmo assim. Aparelho reiniciado
  volta a mandar sozinho se houver local "o tempo todo". HTTP sem TLS só é liberado quando o app é compilado para um
  endereço `http://`.
- **DECISÃO — ocorrências do celular.** Localização desligada, permissão
  retirada, aparelho desligado e religado, app encerrado pelo sistema (Android
  11+), modo avião, sem internet por mais de 2 min, posição falsa, rastreio
  desligado e saída da conta vão para `core.shipment_note`: telemetria, como a
  posição, e não evento. Ligado sem GPS manda sinal de vida, nunca a posição
  repetida. O texto diz o que aconteceu, não quem fez. Saída sem internet só
  chega quando a mesma pessoa entrar de novo: o token não fica guardado depois
  de sair.
- **DECISÃO — textos do Flutter em português.** `flutter_localizations`, do
  próprio SDK, com pt-BR fixo em qualquer idioma do aparelho.
- **DECISÃO — entrada por código.** Quem não tem e-mail entra com 8 números
  gerados no site (Pessoas → Gerar código do celular). O código vale uma vez, por
  24 horas, e só o hash fica no banco. A sessão se renova com o uso.
- **DECISÃO — Passo a passo é o estilo inicial** de quem nunca escolheu. Os
  outros continuam em Ajustes → Mais opções.
- **DECISÃO — sem NF-e nem DANFE.** O protótipo do parceiro desenhava um
  documento fiscal de demonstração. Documento fiscal sem emissão autorizada
  engana quem o recebe; fica fora até haver integração de verdade.

## 3. Escrita pelo site

O site não ganhou CRUD de fatos. `POST /v1/events/web` recebe o fato e o
servidor monta o envelope (sequência, hash, dispositivo do tipo `WEB`), que
segue o mesmo pipeline de `POST /v1/sync/batches`. Corrigir peso cria
`CORRECTED` com `correctionOf`; o registro errado continua no histórico (R7/R8).

Cada instalação do app tem número próprio (`installationId`) e por isso
dispositivo e sequência próprios: dois celulares da mesma pessoa não disputam a
fila (R27).

## 4. Linguagem das telas de campo

- Figura e número primeiro; a palavra apoia e a voz lê. Botão **Ouvir** sempre no
  alto à direita. A leitura automática nasce ligada, porque quem não lê não
  leria o convite para ligar; o treino pergunta e Ajustes desliga.
- Figuras do curral em `core/widgets/ta_icons.dart` (fonte própria de 4 KB,
  recorte do Material Design Icons, Apache 2.0).
- Número entra pelo teclado do app (`NumberPad`), animal entra por
  `AnimalFinder` (leitor de chip ou brinco digitado). O teclado do sistema não
  aparece nas tarefas de campo.
- Nada vem preenchido: dose, raça, peso e sexo começam vazios.
- No primeiro uso, a pessoa treina digitando o número de um brinco de exemplo.
  O treino não grava nem enfileira nada.
- O teclado inteiro cabe na tela sem rolar, e não sai do lugar enquanto a pessoa
  digita. Tecla escondida não existe para quem não lê. Em tela curta com letra
  bem grande a pergunta sobe para o teclado caber.
- Celular fica em pé; tablet gira. Com 720 px ou mais de largura, as telas de
  campo usam duas colunas: pergunta e número de um lado, teclado ou ações do
  outro (`core/widgets/adaptive.dart`).
- Motorista entra pelo caminhãozinho da tela de entrada, com o código feito em
  Frota, e só tem a viagem, as passadas e os dados dele. O celular manda a posição
  enquanto a viagem está aberta e ele deixar ligado (Doc 24 §2).
- Embarque na estrada tem "Avisar da viagem": o que houve e onde, por figuras,
  sem precisar de internet.
- Leiaute precisa caber de 360×640 a 1280×800 (tablet de 10" é o aparelho
  previsto) com a letra do sistema em 1,5×.

## 5. Registro no nome certo

A API assina o lote com quem está na sessão. Registro feito por outra pessoa no
mesmo aparelho fica guardado e só sobe quando ela entrar de novo
(`Outbox.pending` filtra por `actorId`; `heldForOthersCount` mostra quantos são).

## 6. Em aberto

- Voz e leitor de chip ainda não foram conferidos num aparelho Android físico. O
  app foi testado no navegador, e o APK num emulador Android 16.
- O rastreio passou no emulador com a tela apagada e sem internet, por pouco mais
  de um minuto cada. Falta viagem longa em celular na bateria: o Android pode
  segurar o aplicativo para economizar.
- Balança: o peso é digitado; não há integração com indicador de balança.
- O operador (OPER) não registra morte: o Doc 5 reserva a PROD e VETE. Se o
  campo pedir, é mudança de regra, não de tela.
- O operador também não troca brinco (Doc 7 §4.4), e a troca precisa de internet.
  A tela do app só troca; o primeiro brinco ou chip de um animal já cadastrado
  entra pelo site, na ficha.
- Na chegada, o app anota quem faltou. Animal a mais e morte na viagem se
  resolvem no site; animal que faltou volta por "Está aqui", na ficha.
- Pendências são contadas por organização, não por propriedade.
- Preferências do app (som, letra, estilo) ficam no aparelho; as do site ficam na
  conta.
- Lote de manejo não tem cadastro: é o nome gravado em cada animal por
  `LOT_CHANGE`. Montar, trazer e renomear geram um evento por animal.
- As fases do rebanho (até 8 meses bezerro, até 24 desmamado, até 36
  garrote/novilha, depois boi/vaca) são convenção do site para organizar a
  lista, não regra oficial. Ficam em `PHASES`, `web/src/lib/animals.tsx`.
