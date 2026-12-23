# Documento 5 — Catálogo de Eventos

## 1. Envelope canônico

Todo evento, de qualquer tipo, usa o envelope abaixo. O payload específico do tipo
vai em documento separado (`EventPayload.canonicalJson`) referenciado por
`payloadRef`; `payloadHash` é o SHA-256 da serialização canônica (regras no
Documento 11 §4).

```json
{
  "eventId": "018f6b2a-7c3d-7e21-a5b0-9f31c2d4e8a1",
  "schemaVersion": "1.0",
  "eventType": "VACCINATION",
  "subjectType": "ANIMAL",
  "animalId": "018f6b2a-....",
  "officialAnimalId": "076000123456789",
  "rfidCode": "982000123456789",
  "subjectId": "018f6b2a-....",
  "occurredAt": "2026-07-30T14:22:05-03:00",
  "recordedAt": "2026-07-30T14:22:31-03:00",
  "organizationId": "UUID",
  "actorId": "UUID",
  "deviceId": "UUID",
  "deviceSequence": 4812,
  "appVersion": "1.4.2",
  "propertyId": "UUID",
  "payloadRef": "UUID",
  "payloadHash": "sha256-hex-64",
  "signature": "base64(assinatura ECDSA P-256 sobre payloadHash + campos do envelope)",
  "sourceSystem": "MOBILE_OFFLINE",
  "correctionOf": null,
  "blockchainTxId": null
}
```

Observações fixas:

- `officialAnimalId` e `rfidCode` no envelope são **cópias de conveniência para
  conferência** no momento do evento; a fonte de verdade do vínculo é
  `AnimalIdentifier`. Divergência entre a cópia e o vínculo vigente gera rejeição
  (`ORDER_VIOLATION`/`IDENTIFIER_TAKEN`).
- `blockchainTxId` é sempre nulo na origem; preenchido pelo anchor-worker.
- Assinatura cobre: `eventId | eventType | subjectId | occurredAt | deviceSequence | payloadHash`.

## 2. Atributos comuns de aceitação (valem para todos os tipos)

1. `eventId` inédito (R22); repetido ⇒ resposta idempotente com resultado original.
2. `(deviceId, deviceSequence)` inédito (R22).
3. Dispositivo ativo, assinatura válida (R25, R26).
4. Ator com permissão para o tipo, avaliada em `occurredAt` (R28, Doc 7).
5. Sujeito existente e em estado compatível (R13, R14).
6. Payload válido contra JSON Schema do `schemaVersion`.
7. Todos os eventos aceitos são ancorados (hash) — coluna "Endosso" abaixo indica
   apenas quando a âncora exige **política de endosso reforçada** (múltiplas orgs)
   em vez da política padrão.

## 3. Tabela mestra

Legenda — Ator: OP operador, TE técnico, VE veterinário, PR produtor, CE certificador,
TR transportador, FR frigorífico, AD admin org, SY sistema. Endosso: **P** padrão
(OrgFundacao + org autora), **R** reforçado (política específica no Doc 10 §8).
Corr.: pode ser alvo de `correctionOf`.

| eventType | Descrição | Ator | Pré-condições principais | Muda estado derivado | Endosso | Corr. |
|-----------|-----------|------|--------------------------|----------------------|:-:|:-:|
| REGISTER_ANIMAL | Cria identidade digital do animal | OP/TE/PR | Propriedade ativa; identificadores livres | Cria Animal `ACTIVE` | P | ✔ |
| LINK_IDENTIFIER | Associa chip, brinco ou número oficial | OP/TE/PR | R3, R4; animal ativo | AnimalIdentifier ativo | P | ✔ |
| REIDENTIFICATION | Troca identificador com motivo | OP+aprovação TE/PR | Identificador anterior ativo; motivo | Inativa anterior, ativa novo | **R** | ✔ |
| CORRECT_REGISTRATION | Corrige dados cadastrais do animal | TE/PR | Animal existente | Campos cadastrais | P | ✔ |
| WEIGHING | Pesagem | OP | Animal ativo; peso em faixa | Peso atual, GMD | P | ✔ |
| LOT_CHANGE | Troca de lote de manejo | OP/TE | Lote destino ativo; R14 | currentHerdLotId | P | ✔ |
| PADDOCK_CHANGE | Realocação lote→piquete | OP/TE | Piquete da mesma propriedade | Lotação do piquete | P | ✔ |
| DIET_CHANGE | Mudança de dieta do lote | TE | Lote ativo | Dieta vigente | P | ✔ |
| TROUGH_READING | Leitura do cocho (Doc 24 §3) | OP/TE/PR/VE | Pasto da fazenda | Última leitura e sugestão do trato | P | ✖ |
| PADDOCK_COUNT | Contagem do pasto | OP/TE/PR/VE | Pasto da fazenda | Nenhum; entra na tela Ronda do pasto | P | ✖ |
| PADDOCK_ROUND | Ronda do pasto: água, cocho e cerca | OP/TE/PR/VE | Pasto da fazenda | Nenhum; o "ruim" vai à parte, como FIELD_NOTICE | P | ✖ |
| RAIN_READING | Chuva do dia em milímetros | OP/TE/PR/VE | Fazenda | Vale a última leitura de cada dia | P | ✖ |
| SUPPLY_PLACED | Sal ou ração posto no cocho do pasto | OP/TE/PR/VE | Pasto da fazenda | Nenhum; entra na tela Ronda e chuva. Não é leitura de cocho | P | ✖ |
| WEANING | Desmame: bezerro separado da mãe | OP/TE/PR/VE | Animal na fazenda; ainda não desmamado | Data do desmame | P | ✖ |
| HEAT_OBSERVED | Cio observado | OP/TE/PR/VE | Fêmea na fazenda | Lista de cios; não muda a situação reprodutiva | P | ✖ |
| BODY_SCORE | Escore corporal | TE/VE | Escala do programa | Último escore | P | ✔ |
| VACCINATION | Vacinação | VE / TE-delegado | R17; produto catalogado; sem bloqueio | Status sanitário; inicia carência se aplicável | P | ✔ |
| EXAM | Exame/coleta | VE | R17 | Histórico sanitário | P | ✔ |
| DIAGNOSIS | Diagnóstico | VE | R17; exam opcional referenciado | Status sanitário | P | ✔ |
| TREATMENT | Tratamento medicamentoso | VE / TE-delegado | R17; produto catalogado | Inicia carência | P | ✔ |
| WITHDRAWAL_PERIOD | Carência explícita (ajuste/registro) | VE | Evento sanitário de origem | WithdrawalPeriod | P | ✔ |
| QUARANTINE | Início de quarentena | VE/SY | Motivo; sujeito animal ou lote | Bloqueios R18 | **R** | ✔ |
| RELEASE | Fim de quarentena/bloqueio | VE | Quarentena aberta | Remove bloqueio | **R** | ✔ |
| BREEDING | Cobertura natural | TE/OP | Fêmea apta; touro identificado | Histórico reprodutivo | P | ✔ |
| INSEMINATION | IA/IATF | TE/VE | Fêmea apta; sêmen identificado | Histórico reprodutivo | P | ✔ |
| PREGNANCY_CHECK | Diagnóstico de gestação | VE/TE | Fêmea | Status reprodutivo | P | ✔ |
| CALVING | Parto | OP/TE | Fêmea gestante (alerta se não) | Pode encadear REGISTER_ANIMAL | P | ✔ |
| OFFSPRING_LINK | Vínculo mãe-cria | OP/TE/SY | Ambos existem; cria sem mãe vinculada | damId da cria | P | ✔ |
| PROPERTY_ENTRY | Entrada em propriedade | OP/PR | Shipment recebido ou entrada avulsa justificada | currentPropertyId | P | ✔ |
| PROPERTY_EXIT | Saída de propriedade | OP/PR | Animal na propriedade; sem bloqueio R18 | Estado `IN_TRANSIT` | P | ✔ |
| SHIPMENT_DISPATCHED | Expedição de embarque | PR/OP | R15; animais sem bloqueio; GTA conforme UF | Shipment `DISPATCHED`; animais `IN_TRANSIT` | **R** | ✖ (cancela via evento próprio) |
| SHIPMENT_RECEIVED | Recebimento de embarque | FR/PR destino | Shipment `DISPATCHED`; conferência feita | Shipment `RECEIVED[_WITH_DISCREPANCY]` | **R** | ✖ |
| SHIPMENT_CANCELLED | Cancelamento do embarque | PR/TE origem | Shipment `DISPATCHED`; motivo | Shipment `CANCELLED`; animais voltam; GTA liberada | **R** | ✖ |
| SHIPMENT_CHECKPOINT | Aviso da viagem | OP/TE/PR | Shipment `DISPATCHED` da propriedade | Linha do tempo da viagem | P | ✖ |
| CUSTODY_TRANSFERRED | Transferência de posse física | TR/PR/FR | Cadeia de custódia consistente | Custody | **R** | ✔ |
| OWNERSHIP_TRANSFERRED | Transferência de propriedade jurídica | PR→comprador | Cedente é dono; aceite do comprador | Ownership | **R** | ✔ |
| GTA_REGISTERED | Registro/associação de GTA | PR/TR/FR/AD | Documento anexado; número único | GTARecord | P | ✔ |
| SLAUGHTER | Abate | FR | Animal recebido no frigorífico; carência (R18) | `SLAUGHTERED`; encerra ciclo (R32) | **R** | ✖ |
| DEATH | Óbito | PR/VE | Animal ativo; causa | `DEAD`; encerra ciclo (R32) | **R** | ✖ |
| CARCASS_CREATED | Criação de carcaça | FR | Animal `SLAUGHTERED` sem carcaça (R33) | Carcass | **R** | ✔ |
| CUT_LOT_CREATED | Lote de corte | FR | ProcessingLot com carcaças; R34 | CutLot | **R** | ✔ |
| DOCUMENT_ATTACHED | Anexo de documento a sujeito | vários | Documento carregado com hash | Vínculo doc-sujeito | P | ✔ |
| CERTIFIED | Certificação emitida | CE | Dossiê avaliado; sem conflito de interesse | Certificate `ACTIVE` | **R** | ✖ (revoga via REJECTED/evento de revogação) |
| REJECTED | Rejeição/revogação de certificação | CE | Solicitação ou certificado existente; motivo | Certificate `REVOKED`/negado | **R** | ✖ |
| FIELD_NOTICE | Aviso do campo: o que alguém viu (Doc 23) | OP/TE/PR/VE | Fazenda da pessoa; animal e pasto opcionais | Nenhum; entra na lista de avisos | P | ✖ |
| CORRECTED | Correção genérica de evento | autor original ou superior | Evento alvo aceito; janela/permissão Doc 7 | Marca alvo como corrigido; projeções recalculam | P | ✖ (corrige-se a correção com nova CORRECTED) |
| BLOCKCHAIN_ANCHORED | Confirmação de âncora (interno) | SY | Tx confirmada | Event.blockchainTxId | — (é a âncora) | ✖ |
| RECORD_CLOSED | Encerramento formal do registro | SY/AD | Ciclo encerrado + pendências resolvidas | `CLOSED` (R14) | **R** | ✖ |

## 4. Especificações detalhadas dos payloads críticos

Formato: campos obrigatórios **negrito**; demais opcionais. Regras de rejeição
além das comuns (§2).

### 4.1 REGISTER_ANIMAL

Payload: **speciesCode**, **sex**, **birthType**, birthDate (obrigatória se
`BORN_ON_PROPERTY`), breedCode, damId, sireRef, entryOrigin (propriedade/UF de
origem se `PURCHASED`), initialIdentifiers[] (lista de LINK_IDENTIFIER embutidos,
processados atomicamente).
Rejeição: identificador em uso (`ERR-ANI-001`); birthDate futura (`ERR-ANI-003`);
propriedade de outra org sem vínculo.
Resultado: Animal criado, identificadores ativos, `lifecycleStatus=ACTIVE`.
Documentos: nota fiscal/GTA de entrada quando `PURCHASED` (recomendado, não bloqueante).

### 4.2 REIDENTIFICATION

Payload: **oldIdentifierId**, **newIdentifier** {type, rfidCode|visualTagNumber|officialNumber},
**reason** (`LOST/DAMAGED/RECALL/UPGRADE/ERROR`), approvedBy (userId com papel TE/PR —
obrigatório quando ator é OP), photoDocumentId.
Rejeição: novo identificador em uso; motivo ausente; aprovador sem permissão.
Resultado: identificador antigo `active=false` com `unlinkReason` preservado (R5, R6);
novo ativo. Endosso reforçado: evento sensível a fraude.

### 4.3 WEIGHING

Payload: **weightKg** (decimal 6,2), **weightSource** (`SCALE/MANUAL`),
scaleId (obrigatório se `SCALE`), stabilityFlag, notes.
Rejeição: fora de faixa da categoria (`ERR-PES-001`).
Alerta (aceita, marca `flagged`): variação >30% vs. última pesagem válida.
Resultado: projeção WeightRecord; recálculo de GMD.

### 4.4 VACCINATION / TREATMENT

Payload: **productRef** (catálogo), **dosage** {value, unit}, **route**
(`SC/IM/IV/ORAL/POUR_ON`), batchNumber (lote do produto), expiryDate,
prescriptionDocumentId, appliedBy (se aplicação delegada — R17),
protocolCode (campanha/programa), batchId (agrupador de aplicação em lote).
Rejeição: `ERR-SAN-001` (credencial), `ERR-SAN-003` (produto), bloqueio R18 ativo
incompatível.
Resultado: HealthRecord; WithdrawalPeriod criado automaticamente com
`endAt = occurredAt + carência do produto` quando aplicável.

### 4.5 SHIPMENT_DISPATCHED

Sujeito: `SHIPMENT`. Payload: **shipmentId**, **animalIds[]** (ou herdLotId
expandido no aceite), **purpose** (ABATE, VENDA, MANEJO, ENGORDA, REPRODUCAO, LEILAO,
EXPOSICAO, TRANSFERENCIA ou OTHER; outra palavra é `ERR-EVT-DATA`), gtaRecordId (obrigatoriedade parametrizada por
UF/finalidade), carrierOrgId, vehiclePlate, expectedArrival.
Rejeição: animal com quarentena/carência conforme parametrização (`ERR-MOV-001`);
animal fora da propriedade de origem; shipment não-DRAFT.
Resultado: Shipment `DISPATCHED`; para cada animal, `PROPERTY_EXIT` derivado e
estado `IN_TRANSIT`; Custody aberta para transportadora se informada.
Não corrigível: cancela-se com evento de cancelamento antes do recebimento.

### 4.6 SHIPMENT_RECEIVED

Sujeito: `SHIPMENT`. Payload: **shipmentId**, **readAnimalIds[]** (conferência
física por leitura), unexpectedRfids[] (lidos e não esperados), notes.
Processamento: comparação esperado × lido. Completo ⇒ `RECEIVED` + `PROPERTY_ENTRY`
por animal. Divergente ⇒ `RECEIVED_WITH_DISCREPANCY` + ocorrência por animal
faltante/excedente (R16); animais confirmados entram, faltantes permanecem
`IN_TRANSIT` até resolução.
Rejeição: shipment inexistente ou não-DISPATCHED (`ERR-MOV-002`).

### 4.6.1 Destino fora do sistema, cancelamento e avisos (Doc 22)

SHIPMENT_DISPATCHED leva **um** destino: `destinationPropertyId` ou
`destinationPartnerId` (`ERR-MOV-007`), e pode levar `carrierPartnerId`,
`vehicleId`, `driverId` e `routeNote`, todos do cadastro da organização
(`ERR-MOV-008`). Motorista entra só como referência: nome e telefone não vão
para o evento.
Com parceiro de destino, quem registra SHIPMENT_RECEIVED é a origem. O animal
entregue fica `CLOSED` ("Saiu da fazenda"); o que faltou volta por
PROPERTY_ENTRY da origem.
SHIPMENT_CANCELLED: **shipmentId**, **reason**. Só a origem, só em viagem.
SHIPMENT_CHECKPOINT: **shipmentId**, **kind** (`PASSED/STOPPED/RESUMED/PROBLEM/NEAR/LOADED`),
**place**, reason, note, lat e lon juntos. `LOADED` é da origem e leva **loadedCount** e
**expectedCount**. É aviso de quem está na estrada, não
rastreador. `reason` é opcional (celular antigo não manda) e só vale em:
`STOPPED` = `SLEEP/MEAL/FUEL/CATTLE/INSPECTION/BREAKDOWN/REST/OTHER`;
`PROBLEM` = `BREAKDOWN/ANIMAL_DOWN/ROAD_CLOSED/OTHER`.
Desde 23/12/2026 o app e o site só oferecem `STOPPED` e `PROBLEM`; os demais tipos
continuam aceitos e aparecem no histórico.

**DECISÃO — avisos automáticos não são evento.** Passou pela cidade, parou há N
minutos, voltou a andar, ficou sem sinal e está chegando são **derivados na
leitura** do caminho do celular (`GET /v1/tracking/trips/:id`, AGENTS §3.1): não
são gravados, não vão ao livro e aparecem marcados como "automático". As cidades
vêm de uma lista curta em `api/src/tracking/towns.ts` (sede do município,
coordenada pública), para não mandar a posição a serviço de fora.
GTA_REGISTERED: **shipmentId**, **gtaNumber**, **gtaUf**, gtaSeries, issuedOn,
validUntil, animalCount, documentId. Número já usado em outro embarque é
`ERR-GTA-001`; guia nova do mesmo embarque substitui a anterior, que fica no
histórico.

### 4.7 OWNERSHIP_TRANSFERRED

Fluxo bilateral: evento do cedente cria proposta (`PENDING_ACCEPTANCE`); evento de
aceite do adquirente (mesmo tipo, `role: ACCEPTOR`, referência à proposta) efetiva.
Payload: **animalIds[]**, **counterpartyOrgId**, **role** (`GRANTOR/ACCEPTOR`),
proposalEventId (no aceite), saleDocumentId. Preço **nunca** no payload on-chain —
documento comercial off-chain (Doc 11).
Rejeição: cedente não é proprietário (`ERR-CUS-002`); aceite sem proposta;
proposta expirada (janela parametrizada, padrão 30 dias).

### 4.8 SLAUGHTER / DEATH

SLAUGHTER payload: **slaughterDate**, **sifNumber**, sequenceNumber (ordem no
abate), inspectionDocumentId. Pré: animal `RECEIVED` no frigorífico; carência R18.
Quem entregou o animal a um parceiro de fora do sistema também informa o abate
(papel PR, animal `CLOSED` por embarque). Quarentena ou carência na data do
abate recusa com `ERR-FRI-002` (R18).
DEATH payload: **causeCategory** (`DISEASE/ACCIDENT/PREDATION/UNKNOWN/EUTHANASIA`),
causeDetail, vetReportDocumentId, disposalMethod.
Ambos: encerram ciclo (R32); eventos posteriores incompatíveis rejeitados com
`SUBJECT_CLOSED` (R14). Compatíveis pós-encerramento: DOCUMENT_ATTACHED, CORRECTED,
CARCASS_CREATED (só após SLAUGHTER), RECORD_CLOSED.

### 4.9 CARCASS_CREATED / CUT_LOT_CREATED

CARCASS_CREATED: **animalId**, **carcassWeightKg**, typification, sifNumber,
condemnedKg e condemnationReason (opcionais, sempre juntos: o que a inspeção
condenou, em kg de 0 a 900, e o motivo, de 3 a 120 letras).
Rejeição: animal não abatido; carcaça já existente (R33).
CUT_LOT_CREATED (sujeito `CUT_LOT`): **cutName**, **outputWeightKg**,
**packagingDate**, **carcassIds[]**, expiryDate. Rejeição: balanço de massa (R34,
`ERR-POS-001`), carcaça de outra planta (`ERR-POS-002`). Resultado: CutLot com `publicCode` gerado (não sequencial) para QR.

### 4.10 CORRECTED

Payload: **targetEventId**, **reason**, **correctedFields** (subconjunto do payload
original com novos valores) ou **fullReplacementPayload**.
Regras: alvo deve estar `ACCEPTED_BY_API` ou posterior; autor = autor original ou
papel superior autorizado (Doc 7); alvo não pode ser tipo não-corrigível (§3);
cadeia de correções linear (corrigir a correção, não o original duas vezes).
Resultado: original permanece com flag `corrected=true` e link; projeções
recalculadas usando a versão corrigida; ambos ancorados.

### 4.11 DOCUMENT_ATTACHED

Payload: **documentId**, **subjectType**, **subjectId**, **documentClass**, note.
Pré: documento carregado com sha256 conferido. Resultado: vínculo consultável na
linha do tempo do sujeito; hash do documento passa a compor o dossiê verificável.

O `sha256` do payload tem de ser o do arquivo guardado (`ERR-DOC-001`).

### 4.11.0 FIELD_NOTICE

**kind** (`SICK/FOUND_DEAD/MISSING/LOST_TAG/NO_WATER/BROKEN_FENCE/OTHER`),
paddockId (da mesma fazenda), note (até 300 letras). Com animal, o sujeito é o
animal; sem ele, a propriedade. Aceito com o ciclo do animal encerrado.

### 4.11.1 Manejo, reprodução e exame

- CORRECT_REGISTRATION: **correctedFields** {sex, breedCode, birthDate,
  officialAnimalId}, **reason**. Número oficial só entra onde não havia
  (`ERR-ANI-009`) e segue `076` + 12 algarismos (`ERR-IDF-002`).
- EXAM: **examType**, **result** (`PENDING/NEGATIVE/POSITIVE/INCONCLUSIVE`), lab,
  documentId. Resultado que chega depois é outro EXAM com `resultOf`; vale um só
  (`ERR-SAN-005`).
- DIAGNOSIS: **condition**. QUARANTINE e RELEASE: **reason**.
- BREEDING: `sireAnimalId` ou `sireRef`. INSEMINATION: **semenRef**.
  PREGNANCY_CHECK: **result** (`PREGNANT/OPEN/UNCERTAIN`), expectedCalving.
  Registro de reprodução em macho é `ERR-REP-001`.
- TROUGH_READING: **paddockId**, **score** de 0 a 5, de meio em meio, **meaning**, **moment**; `adjustPct`, `offeredKg`, `note` opcionais. Recusa: `ERR-COC-001`.
- PADDOCK_COUNT: **paddockId**, **counted** (inteiro), **result** (`OK`, `MISSING`, `EXTRA`); `expected` é o que o aparelho conhecia, e falta quando ele não sabia.
- PADDOCK_ROUND: **paddockId**, **water**, **trough**, **fence** (`GOOD` ou `BAD`).
- RAIN_READING: **mm**, inteiro de 0 a 500. O dia é o de `occurredAt` no fuso da fazenda.
- SUPPLY_PLACED: **paddockId**, **product** (`SALT`, `FEED`, `OTHER`), **sacks**, inteiro de 1 a 500.
- HEAT_OBSERVED: `sign` opcional (`STANDING` deixa montar, `MOUNTING` monta nas outras, `MUCUS` corrimento claro, `RESTLESS` inquieta). A hora em que se viu é o `occurredAt`. Recusa: `ERR-REP-001` (macho), `ERR-REP-002` (fêmea fora da fazenda). Cobertura registrada depois não altera o cio.
- WEANING: payload vazio, um evento por bezerro; a data é o `occurredAt`. Pasto novo e peso são `PADDOCK_CHANGE` e `WEIGHING` à parte. Recusa: `ERR-MAN-002` (já desmamado), `ERR-MOV-001` (em trânsito).
- DIET_CHANGE: **diet**. BODY_SCORE: **score** de 1 a 5, de meio em meio.
- LINK_IDENTIFIER e cadastro aceitam `secondaryRfidCode` / tipo
  `RFID_SECONDARY`: o segundo chip do brinco de dupla frequência. R3 cobre os dois.

### 4.12 CERTIFIED / REJECTED

CERTIFIED: **scopeType**, **scopeId**, **protocolCode**, **validFrom**,
**validUntil**, dossierDocumentIds[]. Pré: solicitação existente; certificador de
org distinta do detentor do escopo (`ERR-CER-002`). Endosso: OrgCertificadora +
OrgFundacao obrigatórios.
REJECTED: **scopeType/scopeId**, **reasonCode**, reasonDetail, targetCertificateId
(quando revogação). Mesma política de endosso.

## 5. Dados on-chain por evento

Para **todos** os tipos, sobe on-chain apenas o registro-âncora definido no
Documento 11 §2 (identificadores controlados, tipo, datas, org, hash, assinatura,
referência, correção). Nenhum payload completo sobe. Eventos com endosso **R**
diferem apenas na política de endosso, não no conteúdo ancorado.

## 6. Versionamento de schema

- `schemaVersion` por tipo, semver. Mudança compatível (campo opcional novo) =
  minor; incompatível = major com período de dupla aceitação ≥2 versões de app.
- API valida contra o schema da versão declarada; app antigo nunca é rejeitado por
  existir schema mais novo dentro da janela de suporte.
- Registro central de schemas em repositório versionado, publicado com a API
  (`GET /event-schemas/{type}/{version}`).
