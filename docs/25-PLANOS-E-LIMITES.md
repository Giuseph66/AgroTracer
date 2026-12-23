# Documento 22 — Planos e limites

**Estado: desenho, ainda sem código. Aguarda revisão.**

O administrador do sistema (ADMP) define o que cada cliente pode usar e quanto.
Vale por cima dos papéis da fazenda (Doc 7). Cobrança fica fora do sistema.

## 1. Modelo

- **Plano:** nome, recursos ligados, limites de pessoas, celulares, fazendas e
  cabeças. Limite vazio = sem limite.
- **Plano do cliente:** qual plano, exceções (ligar ou desligar recurso, mudar
  limite), validade (`válido até`, inclusive, hora de Brasília) e motivo.
- **Cliente sem plano:** sem teto nenhum. É como todos os clientes ficam depois
  da migração. A organização da plataforma nunca tem plano.

### Migração 028 (só acrescenta)

| Tabela | Colunas principais |
|---|---|
| `core.plan` | `id`, `name` (único entre os não arquivados), `created_by`, `created_at`, `archived_at` |
| `core.plan_version` | `plan_id`, `features text[]`, `max_people`, `max_phones`, `max_farms`, `max_heads`, `created_by`, `valid_from`, `valid_to` |
| `core.organization_plan` | `organization_id`, `plan_id`, `overrides jsonb`, `expires_on date`, `reason`, `created_by`, `valid_from`, `valid_to` |
| `core.property_request` | `organization_id`, dados da fazenda, `requested_by`, `requested_at`, `status` (`PENDING`, `APPROVED`, `DENIED`), `decided_by`, `decided_at`, `decision_note`, `property_id` |

- Mudança = linha nova; a antiga só ganha `valid_to` (modelo da 015).
  `GRANT UPDATE` apenas em `valid_to`, em `archived_at` e nas colunas de decisão
  do pedido. Um índice único garante uma linha aberta por plano e por cliente.
- Auditoria: `PLAN_CREATED`, `PLAN_UPDATED`, `PLAN_ARCHIVED`,
  `CLIENT_PLAN_CHANGED`, `FARM_REQUESTED`, `FARM_APPROVED`, `FARM_DENIED`. O que
  toca um cliente entra nos dois livros, como `PlatformController.log` já faz.
- Editar um plano muda todos os clientes dele. A tela diz quantos antes de
  gravar. Plano em uso não se arquiva.
- O plano guarda os recursos **ligados**. Recurso novo separado de algo que já
  existe precisa ser ligado, na mesma migração, em todos os planos.

## 2. Regra única de decisão

```
o que a pessoa faz = papel ∩ limites do papel próprio ∩ plano do cliente
```

Tudo em `api/src/plans/plan.ts`: lista de recursos, mapa recurso → área, rota e
registro, e leitura do plano vigente.

- O plano vira um **teto por área** num campo próprio, `Grant.cap`. `levelOf` em
  `auth/access.ts` passa a usar o menor entre `limits` e `cap`. Assim o guard,
  `rolesIn`, `areasOf`, `permissions`, `hiddenEvents`, `/events/web`, alertas e
  indicadores obedecem sem regra repetida.
- **Nunca gravar o teto em `limits`:** `isFullAdmin` (API, site e o SQL de
  `findPrincipal`) exige `limits` vazio; o dono perderia a administração.
- Recurso mais fino que área usa `hasFeature(user, 'X')`, conferido no guard
  pelo mapa de rotas.
- **Recurso desligado = "só ver" (`READ`), nunca `NONE`**, para o histórico não
  sumir.

### Exceções ao teto (lista única em `plan.ts`)

Para os itens abaixo, `rolesIn` **ignora o `cap` e continua respeitando
`limits`**. Sem isso, a área em "só ver" barraria o próprio fechamento.

- **Registros:** `SHIPMENT_RECEIVED`, `SHIPMENT_CANCELLED`,
  `SHIPMENT_CHECKPOINT`, `RELEASE`, `CALVING`, `OFFSPRING_LINK`, `CORRECTED` e
  `EXAM` com `resultOf`.
- **Rotas:** `POST shipments/:id/positions` (quem decide se grava é o handler).
- **Permissões:** `shipment.receive` e `shipment.transport`.

`EXAM` depende do conteúdo, não só do tipo: `events/web` confere o `resultOf` do
corpo, `GET events/web/types` deixa `EXAM` fora e a sessão manda
`plan.off[].hasData`. A página Exames mostra "Lançar resultado" em quem tem
coleta esperando (papel permite) e esconde "Novo exame" (área em "só ver").

### Onde se aplica

| Ponto | O que muda |
|---|---|
| `findPrincipal`, `withSupport`, `apiKeyPrincipal` | põem `cap` e `plan.off` na sessão |
| Guard (`inArea`) | recusa de gravação por plano sai como `ERR-PLAN-OFF`, nunca `ERR-AUTH-403` (o app entende como fazenda perdida) |
| Rotas `{ all: AREAS }` (cópia, chaves) | olham só o papel: a cópia sai sempre e a chave sempre pode ser cancelada |
| `/events/web` | recusa antes de gravar, sem guardar veredicto |
| `/sync/batches` e `/events` (celular) | **não olham o plano** (§4) |
| Painel | blocos seguem como hoje; é leitura |
| Indicadores (`/insights` sem `only`) e `reports/tables`, `reports/sheets` | exigem o recurso Relatórios |
| `animals.csv`, dossiê por animal, `organization/backup`, documentos | sempre liberados |
| Alertas | leitura de área "só ver" continua avisando (carência, guia vencendo) |
| `shipment.receive`, `shipment.transport` | permissões ignoram o teto, para fechar viagem |

**Sessão para site e app:** `areas` e `permissions` já saem cortadas; vai junto
`plan: { name, off: [{ key, hasData }], expiresOn }`. `/auth/me` nunca responde
403 por plano (o app faria logout). `hasData` é calculado só nessa rota e só
para recurso desligado: o app a chama a cada verificação de rede.

**Suporte:** dentro da conta vê o plano do cliente e não o fura. Plano se muda em
`/platform`. **Chave de integração:** recebe o mesmo teto; sem o recurso
Integração é recusada, sem ser cancelada.

## 3. Recursos vendáveis

| Recurso | Cobre (o que existe hoje) | Desligado |
|---|---|---|
| Sanidade | área `HEALTH`: `health`, `catalog`; vacina, exame, diagnóstico, tratamento, carência, quarentena | só ver |
| Reprodução | área `REPRODUCTION`: `reproduction`; cobertura, inseminação, toque, cria | só ver |
| Cocho | área `TROUGH`: `trough`; `TROUGH_READING`, `DIET_CHANGE` | só ver |
| Embarques | área `SHIPMENTS`: `shipments`, `gta`, `registry/vehicles`, `registry/drivers`; embarque e GTA | só ver |
| Abate | área `SLAUGHTER`: `slaughter`; abate, carcaça, cortes | só ver |
| Rastreio do caminhão (pede Embarques) | `shipments/:id/positions`, `tracking/live`, `driver/me` (liga/desliga) | posições respondem `saved: 0`; mapa ao vivo vazio; caminhos antigos seguem em `shipments/:id/track` |
| Chip (RFID, ver pergunta abaixo) | chip em `REGISTER_ANIMAL`, `LINK_IDENTIFIER`, `REIDENTIFICATION` | site não grava chip novo; app esconde o leitor no cadastro. Achar animal por chip já ligado continua |
| Blockchain | página `/provas`: `anchors`, `anchors/recent`, `anchors/animals`, `anchors/subjects/*` | página some. **A ancoragem continua** e `anchors/:id/proof` também |
| Relatórios e indicadores | `reports/tables`, `reports/sheets`, `/insights` inteiro | telas somem |
| Integração | `POST organization/api-keys`, leitura por chave | não cria chave; chaves existentes param |
| Papéis próprios | `POST`/`PATCH admin/roles` | não cria nem edita. Os existentes **continuam valendo** (tirá-los daria mais acesso) |

**Pergunta ao dono do sistema:** "ter chip" foi lido como o chip RFID do brinco.
Se for o chip do rastreador do caminhão, a linha Chip sai e isso é o Rastreio.

Importar planilha sem o recurso Chip: a tela avisa antes de começar e ignora a
coluna do chip (uma recusa no meio pararia a importação).

**Nunca se desliga:** entrar e sair, própria senha e duas etapas; animais, pastos,
pesagem, morte, entrada e saída; avisos e pendências; documentos; pessoas (tirar e
suspender) e bloquear celular; ver histórico, baixar cópia, planilha de animais e
dossiê; "Quem mexeu"; abrir ou fechar o suporte; receber o que vem do celular;
QR público de lote já impresso.

**Sempre dá para fechar o que está aberto**, mesmo com o recurso desligado:
`SHIPMENT_RECEIVED`, `SHIPMENT_CANCELLED`, `SHIPMENT_CHECKPOINT`, `RELEASE`,
`CALVING` e `OFFSPRING_LINK` (nascimento é entrada de animal), resultado de exame
já coletado (`EXAM` com `resultOf`) e `CORRECTED`.

## 4. Casos difíceis

| Caso | Decisão |
|---|---|
| Registro feito sem internet, enviado depois do desligamento | Aceito sempre, se passar nas regras normais. O veredicto é gravado por `eventId`: recusar por plano seria recusar para sempre. A ficha do cliente mostra "registros fora do plano" (calculado pelas datas das versões) |
| Animal além do limite de cabeças | **Cabeças só avisa, nunca barra.** Parto, entrada e recebimento são fatos; a planilha não pode parar no meio |
| Pessoa nova no limite | Barra criar e reativar (`AdminService.create`, também usado em `registry/drivers/:id/access`, e `update`): `ERR-PLAN-PEOPLE` |
| Celular no limite | O limite conta **pessoas diferentes com celular ativo**, não instalações: reinstalar não tranca o peão. Barra só quem ainda não tem celular (`deviceFor`, por código ou senha; `PATCH devices` para ativo). Aparelho conhecido sempre entra e o código não é gasto. A entrada por senha chama `deviceFor` direto no pool e passa a abrir transação para a trava |
| Fazenda no limite | Barra pedir, aprovar e reativar (`PATCH active: true`). O admin pode dar exceção |
| Dois no último lugar | Na mesma transação: `FOR NO KEY UPDATE` na organização (como `lockOrganization`), contar, gravar. Não segura a gravação de eventos |
| Rebaixar com gente acima do limite | Ninguém é desligado sozinho. Não entra gente nova até baixar. A tela mostra "34 de 30" |
| Plano vencido | Recursos vendáveis viram "só ver"; não entra pessoa, celular nem fazenda nova. O resto segue e o celular envia. Aviso 15 dias antes. Suspender continua sendo ato manual |
| Viagem em andamento | Vale até a chegada: fechar sempre pode; rastreio desligado não corta viagem que já saiu antes do desligamento |
| Cliente atual sem plano | Nada muda, menos fazenda nova (§5) |
| Rascunho de embarque com Embarques desligado | Fica visível; não sai pelo site |

**Consequência assumida:** o celular não é barreira do plano. Um app antigo, ou
um celular que ainda não recebeu a mudança, continua gravando recurso desligado,
sem prazo. O controle ali é esconder a ação e mostrar ao administrador os
"registros fora do plano". Em troca, nenhum registro de campo se perde.

## 5. Fazenda nova

**Só o administrador do sistema cria.** Vale para todos os clientes, com ou sem
plano; as fazendas que já existem não mudam.

1. Cliente (PROD ou ADMO sem fazendas marcadas) pede em Propriedades:
   `POST properties/requests`. Um pedido aberto por nome.
2. O ADMP aprova ou recusa (com motivo) na ficha do cliente. Aprovar cria a linha
   em `core.property`, na mesma transação, travando o pedido.
3. Pedido pendente **nunca** vira linha em `core.property`: `findPrincipal`,
   `withSupport` e `recordingProperties` não filtram `active` e a usariam.
4. `POST /v1/properties` direto passa a valer só em sessão de suporte.

- **Cliente novo:** o formulário "Cadastrar cliente" ganha plano (ou "sem plano")
  e a primeira fazenda, criada junto. Sem ela, o cliente entra e só pode pedir.
- **Testes:** platform, roles, shortcuts, insights, onboarding, organization e
  management criam fazenda por `POST /properties`. Ganham um ajudante único em
  `api/test/helpers` (pede e aprova). O passo "fazenda" dos primeiros passos
  passa a mostrar "pedido enviado".

## 6. Telas

Frases curtas, sem botão morto, sem preço.

**Administrador**
- **Clientes:** `DataTable` com plano, pessoas `12/30`, celulares, fazendas,
  cabeças, validade; avisos "Acima do limite", "Vence em 5 dias", "Pediu fazenda".
- **Ficha do cliente:** plano (trocar, exceções, validade, motivo), uso com
  barra, recursos ligados, pedidos de fazenda, histórico.
- **Planos** (`/planos`): lista com número de clientes; criar e editar com caixas
  de marcar e quatro números.

**Cliente**
- Organização → **Seu plano:** o que tem, uso de cada limite, validade.
- Recurso desligado sem dados: some do menu. Pelo endereço: "Seu plano não inclui
  isto. Fale com quem cuida do sistema."
- Recurso desligado com dados: a página abre com "Seu plano não inclui mais o
  cocho. Você ainda vê o que já anotou." Sem botões de registrar.
- Limite: "Você já usa as 30 pessoas do plano. Suspenda alguém ou peça mais."

**App:** `followPrincipal` hoje só acompanha `uiMode`; passa a acompanhar `areas`,
`permissions` e `plan`. Só três ações declaram `area`; declarar nas demais de
recurso vendável (menos o parto) e esconder o leitor de chip no cadastro. App antigo continua
registrando e a API aceita.

## 7. Testes

- **Unidade:** teto não mexe em `isFullAdmin`; sem plano a sessão é idêntica à de
  hoje; todo recurso aponta para rota e registro que existem (como
  `areas.test.js`); rota nova de recurso sem mapa derruba o teste.
- **E2E `plans.e2e.test.js`:** cada recurso desligado (lê, não grava); lote do
  celular aceito; com Embarques desligado, receber pelo site, cancelar e mandar
  posição de viagem que já saiu; cópia com tudo desligado; limites, com dois
  pedidos simultâneos; vencido; editar plano reflete na sessão; pedido de fazenda.
- **Isolamento:** plano de A não muda B; cliente não lê planos, ficha nem pedidos
  de outro; cliente não aprova o próprio pedido; suporte e chave obedecem ao teto.
- **Site e app:** espelho do teto em `web/test/areas.test.ts`; `followPrincipal`
  e ações escondidas no Flutter.

## 8. Ordem de entrega

1. Migração 028, `plan.ts`, `Grant.cap` e testes (sem plano, nada muda).
2. API e telas do administrador: planos e plano do cliente.
3. Aplicação dos recursos na API e mensagens no site do cliente.
4. Limites de pessoas, celulares e fazendas; aviso de cabeças.
5. Pedido de fazenda, cadastro de cliente e ajuste dos testes.
6. App: seguir o plano sem precisar entrar de novo.

`tracking/*` é de outro agente: o ponto do rastreio (parte 3) precisa ser
combinado. O efetivo é `plano E tracking.enabled`.
