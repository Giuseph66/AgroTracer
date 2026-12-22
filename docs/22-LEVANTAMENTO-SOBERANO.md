# Documento 22 — Levantamento: o que faltava, o que foi feito, o que falta

Data de referência: 2026-12-22. Compara o protótipo de tela do parceiro
(funções que existiam só no navegador, sem gravar em servidor), as conversas de
produto e o que a TraceAgro já tinha. Serve de lista de conferência: cada linha
diz o estado real, não o desejado.

## 1. O que entrou agora

"Antes" é o estado da TraceAgro antes deste levantamento. Tudo grava no servidor
e, quando é fato de domínio, vira evento com prova.

| Assunto | Antes | Agora | Onde |
|---|---|---|---|
| Parceiros (frigorífico, comprador, transportadora, laboratório) | Não existia | Cadastro, edição e inativação | `/parceiros`, `/v1/registry/partners` |
| Veículos e motoristas | Placa em texto livre | Cadastro com validades (CNH, RNTRC) e aviso de vencido | `/frota`, `/v1/registry/*` |
| Embarque para fora da organização | Só entre fazendas próprias | Destino pode ser parceiro; a entrega encerra o animal como "Saiu da fazenda" | `/embarques` |
| Viagem | Saiu e chegou | Avisos no caminho (passou, parou, problema, chegando), previsão, atraso e cancelamento | `/viagens` e app, "Avisar da viagem" |
| GTA | Número no embarque | Registro com arquivo, validade e lista do que está sem guia | `/gta` |
| Documentos | Não existia | Envio de PDF ou foto, versão nova, anexo a animal, embarque e fazenda | `/documentos`, `/v1/documents` |
| Exames | Não existia | Coleta, resultado com laudo; positivo põe em quarentena | `/exames` |
| Calendário sanitário | Não existia | Protocolos por fazenda, o que está vencido e o que vem | `/calendario` |
| Reprodução | Só nascimento | Inseminação, monta, diagnóstico, previsão de parto e desempenho | `/reproducao` |
| Abate, carcaça e lote de carne | Não existia | Do animal entregue até o lote de carne, com página pública por QR | `/abate`, `/carne/:codigo` |
| Escore corporal | Não existia | Registro na ficha | ficha do animal |
| Brinco de dupla frequência (LF e UHF) | Um chip por animal | Dois chips ativos; qualquer um acha o animal no site e no app | `RFID_SECONDARY` |
| Importação de rebanho | Não existia | Planilha CSV com conferência antes de gravar | `/importar` |
| Relatórios | Inventário e dossiê | Rebanho, peso, sanidade, embarques e outros, na tela, em CSV e impressos | `/relatorios` |
| Alertas | Montados na tela | Calculados no servidor: carência, exame parado, documento, guia, viagem atrasada | sino e painel |
| Organização | Não editável | Dados da organização e cópia de segurança em arquivo | `/organizacao` |
| Propriedade | Só cadastrar | Editar e inativar | `/propriedades` |
| Senha própria | Só o administrador trocava | Cada pessoa troca a sua; 10 erros em 15 min bloqueiam | `/ajustes` |
| Tablet | Tela de celular esticada | Duas colunas em 720 px ou mais | `app/lib/core/widgets/adaptive.dart` |

## 2. Decisões

- **DECISÃO — arquivo no Postgres.** Documento fica em `bytea`, até 8 MB (PDF,
  JPEG, PNG ou WebP), com SHA-256. Um só lugar para copiar e restaurar. Se o
  volume passar de alguns gigabytes, migrar para armazenamento de objetos.
- **DECISÃO — sem número de CPF ou CNH do motorista.** Guarda-se nome, categoria
  e validade. O número não é usado por nenhuma regra e é dado pessoal (Doc 13).
- **DECISÃO — parceiro não recebe no sistema.** Quem registra a entrega é a
  origem (`SHIPMENT_RECEIVED`), até o parceiro ter acesso próprio.
- **DECISÃO — página pública do lote de carne** mostra só o que o consumidor
  pode ver: sem nome de pessoa, coordenada, preço ou documento (Doc 11 §3).
- **DECISÃO — nada de posição por satélite inventada.** Viagem mostra só o que
  alguém informou, com hora.

## 3. O que falta

A lista saiu daqui e virou lista viva em [`afazeres/`](afazeres/README.md), para
ser editada no dia a dia.

## 4. Questões respondidas pelo dono (2026-12-22)

| # | Questão | Resposta |
|---|---|---|
| L1 | Operador e produtor podem vacinar pelo site? | Operador, não: só no aplicativo. Produtor, sim, no aplicativo e no site |
| L2 | Administrador pode anexar documento a animal? | Sim |
| L3 | Quem pode ver as pendências? | Sem resposta ainda; hoje todos da organização, menos o motorista e a certificadora |
| L4 | O transportador deve avisar da viagem? | Sim, no site e no aplicativo, só da viagem dele |
