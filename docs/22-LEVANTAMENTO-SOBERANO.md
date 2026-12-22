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

## 3. O que não foi feito e por quê

| Item | O que impede |
|---|---|
| Nota fiscal eletrônica (NF-e) | Adiada a pedido do responsável. Exige certificado digital e credenciamento na SEFAZ |
| Emissão de GTA pelo sistema | O órgão estadual emite; não há credencial nem convênio. Hoje se registra a guia já emitida |
| SISBOV / PNIB | Exige certificadora, credencial e liberação de endereço de rede. O número oficial é guardado, mas não conferido no órgão |
| Acesso próprio da certificadora e do responsável técnico externo | Falta definir as organizações e os poderes de cada uma (Docs 7 e 17) |
| Transferência de propriedade aceita pelos dois lados | Depende do parceiro ter acesso próprio |
| Rede Fabric com parceiros reais | Falta parceiro, governança e certificados; hoje a prova roda simulada ou em laboratório |
| Rastreamento por satélite | Falta contratar aparelho ou serviço. Avisos são informados por pessoa |
| Leitor de chip, voz e APK num aparelho físico | Nenhum aparelho conectado durante o trabalho |
| Peso direto da balança | Falta o modelo do indicador; o peso é digitado |
| Assinatura no Android Keystore (B12) e banco local criptografado (B11) | Backlog; exigem aparelho para validar |
| Restaurar cópia de segurança pelo site | Só exporta. Restauração é feita no banco, com `pg_dump`/`pg_restore` |
| Importar `.xlsx` | Só CSV; o Excel salva nesse formato |

Pontos menores conhecidos: trocar a senha não encerra sessões já abertas;
versão nova de um documento não herda os anexos da antiga (a ficha mostra as
duas); resultado de exame é informado um por vez; RNTRC é conferido pelo site da
ANTT, por link; o QR usa o endereço em que o site está aberto e precisa de um
domínio público para valer na embalagem.

## 4. Questões em aberto para o dono

| # | Questão | Situação hoje |
|---|---|---|
| L1 | Operador pode vacinar pelo site? E o produtor? | A API aceita operador, técnico e veterinário; o site mostra só para técnico e veterinário (Doc 19, Q5). Produtor não pode em lugar nenhum |
| L2 | Administrador pode anexar documento a animal? | Envia, mas não anexa, porque anexar é evento de campo |
| L3 | Quem pode ver as pendências? | Qualquer papel da organização |
| L4 | O transportador deve avisar da viagem? | Hoje avisam operador, produtor e técnico |
