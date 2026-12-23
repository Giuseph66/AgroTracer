# AGENTS.md — TraceAgro

Guia obrigatório para qualquer agente ou pessoa que escreva código neste
repositório. Leia antes de tocar em qualquer arquivo. Ordem de leitura:
este arquivo → `docs/18-IMPLEMENTACAO-ATUAL.md` (o que existe) →
`docs/19-BACKLOG-IMPLEMENTACAO.md` e `docs/afazeres/` (o que fazer) → documento de especificação
citado pelo item que você for implementar (`docs/00-INDICE.md` é o índice).

## 1. O que é o produto

Rastreabilidade bovina orientada a eventos, **offline-first no campo**, com
prova de integridade ancorada em blockchain permissionada. O usuário típico do
app está num curral, com luva, poeira e sol, sem internet, e **mal sabe ler**.
Tudo decorre disso.

São três partes (Doc 21 diz o que é de cada uma):

- `app/` — Flutter, para quem mexe com o gado: figura, número, voz, poucas ações.
- `web/` — React, para quem cuida da fazenda no computador. O complexo vive aqui.
- `api/` — NestJS, a única que decide. Entrega também o site em `/`.

---

## 2. Design system (obrigatório em toda tela)

### 2.1 Identidade

O conceito visual é o **brinco de gado**: placa amarela estampada, número preto,
furo de fixação. Ambiente: verde-pasto profundo e papel quente. O app deve
parecer equipamento de campo, não dashboard corporativo.

### 2.2 Tokens (fonte única: `app/lib/core/theme/tokens.dart`)

Nunca use hex solto em tela; sempre `TaColors.*`, `TaSpace.*`, `TaRadius.*`,
`TaMetrics.*`. Cores e medidas vêm do **estilo visual** em uso (Padrão, Cartões
grandes, Passo a passo — Doc 20 §16): cor nova = campo novo em `TaPalette`
preenchido nas três paletas, nunca uma cor fixa que só funciona no tema claro.
Cor de marca como texto sobre cartão é `pastureInk`, não `pasture`. A tabela
abaixo é a paleta Padrão.

| Token | Valor | Uso |
|-------|-------|-----|
| `pasture` | `#1A2E1D` | Headers, telas imersivas de campo (leitura, pesagem), nav inferior |
| `pastureDeep` | `#122015` | Variação escura |
| `paper` | `#FAF7F0` | Superfícies de cartão |
| `paperDim` | `#F0EBDF` | Fundo de página |
| `tagYellow` | `#F2B90D` | **Assinatura**: ação primária, brinco, destaques. Uma voz — não pintar tudo de amarelo |
| `tagYellowDeep` | `#C79104` | Bordas/pressed do amarelo |
| `stamp` | `#17190F` | Texto sobre amarelo ("tinta estampada") |
| `clay` / `clayBg` | `#B4552D` / `#F6E3D9` | Alerta, carência, conflito, divergência |
| `sage` / `sageBg` | `#5F7A4E` / `#E4EADB` | Ok, sincronizado, comprovado |
| `sky` / `skyBg` | `#3E6B8C` / `#DFE9F0` | Informação, envio em curso |
| `ink` / `inkSoft` | `#1E211B` / `#5C6154` | Texto sobre claro |
| `paperInk` / `paperInkSoft` | `#F4F1E6` / `#B9C2B0` | Texto sobre pasture |
| `line` | `#DDD6C6` | Divisores |

Espaço: 4/8/16/24/32/48 (`TaSpace.xs..xxl`). Raios: 10/16/24 (`TaRadius`).

### 2.3 Tipografia (via google_fonts, configurada em `theme.dart`)

- **Archivo Black** — display/números grandes (peso na balança, número do brinco, contadores). É a voz "estampada" da marca.
- **Archivo** — corpo e títulos (w700 para títulos).
- **Spline Sans Mono** — códigos RFID, SISBOV, hashes, TxID, horários técnicos. Todo identificador técnico é mono, sempre.
- Eyebrow de seção: caixa alta, 12px, letterSpacing 1.2 (`SectionLabel`).

### 2.4 Componentes canônicos (reusar, não recriar)

| Componente | Arquivo | Regra |
|------------|---------|-------|
| `EarTag` | `core/widgets/ear_tag.dart` | Identidade do animal em destaque (ficha, leitura). Miniatura = quadrado amarelo com número (lista) |
| `SyncBadge` | `core/widgets/common.dart` | **Todo evento exibido carrega seu estado de sincronização.** Estados e cores já mapeados (Doc 8 §5) — não inventar variantes |
| `TaCard` | `common.dart` | Cartão padrão: paper, raio 24, borda `line`, sem sombra |
| `ConnectivityPill` | `common.dart` | Estado de rede no header. Offline **não é erro** — é modo de operação, tom neutro |
| `SectionLabel` | `common.dart` | Título de seção |

### 2.5 Princípios de UX de campo (não negociáveis)

1. **Alvos de luva**: ação primária ≥56px de altura; o gesto mais frequente da tela ganha o maior alvo (ex.: círculo de 200px na leitura/pesagem).
2. **Telas imersivas de campo** (leitura, pesagem): fundo `pasture`, foco único, zero navegação concorrente. Telas de consulta/gestão: fundo `paperDim` com cartões.
3. **Estado de sync sempre visível**: o operador precisa saber o que subiu, o que espera e o que precisa dele, sem procurar.
4. **Nunca dado fabricado**: tela sem dados distingue explicitamente *carregando* / *busca sem resultado* / *sem rede (não sei)* / *realmente vazio*. Proibido preencher com exemplo (ver bug 4 no Doc 18 §5 — já aconteceu, não repetir).
5. **Fluxo de brete é fila**: confirmar uma operação prepara imediatamente a próxima (padrão da tela de pesagem: confirma → volta a "passar animal" → fita da sessão registra o anterior).
6. **Variação suspeita alerta, não bloqueia** (peso ±30%): o animal está na balança e a fila não espera; marca para revisão.
7. **Copy em pt-BR, voz de trabalho**: frases curtas, verbo no botão dizendo o que acontece ("Confirmar e liberar", "Registrar com brinco bruto"). Erros dizem o que houve e o que fazer, sem pedir desculpa. Nada de jargão de sistema na tela (nunca "payload", "sync job"); códigos técnicos (`IDENTIFIER_TAKEN`) aparecem pequenos e em mono, como referência.
8. **Acessível sob sol**: manter contrastes altos dos tokens; não introduzir cinza-sobre-cinza.

### 2.6 Perfis de interface (Doc 20)

- O app tem perfis de apresentação — Gestão, Campo, Operador, Técnico — lidos
  com `UiProfileScope.profileOf(context)` (`core/ui_profile/`). Eles decidem
  **como** mostrar; permissões da sessão decidem **o que** mostrar. **Perfil
  nunca concede ação**: toda ação passa pelo filtro de permissão real antes de
  ser desenhada, e a API continua vinculante.
- Em conflito entre o catálogo de permissões da API e a matriz do Doc 7, a tela
  segue o mais restritivo (Doc 20 §8, decisão D5).
- Preferência gravada por usuário (`traceagro.ui.profile.<actorId>`), nunca só
  por aparelho; a troca em Ajustes pede
  confirmação e abre o Início novo (`switchInterface`), sem logout nem reinício.
- Não criar telas inteiras por perfil: variar por configuração e reaproveitar
  o mesmo construtor de evento (Doc 20 §9).
- Seleção de modo: `core/widgets/ui_profile_selector.dart` — reusar.
- **Toda ação nova do Início nasce como `UiAction`** em
  `features/home/home_actions.dart`, com `UiAccess` (permissões **e** papéis
  do Doc 7, mais `legacyRoles` explícitos — nunca copiar `roles`). Teste de
  matriz papel × perfil em `test/home_profiles_test.dart` deve ser atualizado
  junto.
- **Estilo visual** (`UiStyle`, Doc 20 §16) é por usuário e vale para o app
  inteiro; lê-se com `UiProfileScope.styleOf(context)`. Tela nova funciona nos
  três estilos; no Passo a passo, formulário de várias perguntas usa
  `GuidedSteps` com o mesmo construtor de evento, e confirmação é
  `GuidedDoneScreen`, não SnackBar.
- **Proibida rolagem horizontal para função principal.** Grades usam
  `EqualHeightGrid` (altura acompanha o texto ampliado) e blocos usam
  `ProfileActionTile` (ícone + palavra, `Semantics` com toque).
- Estado de envio em palavras de trabalho: `SendStatusBar`, última linha da rolagem de cada tela, nunca fixa ("Tudo enviado",
  "esperando internet", "precisa da sua atenção"). Vocabulário técnico
  (hash, eventId, TxID, sequência) só em Gestão/Técnico ou atrás de
  "Detalhes técnicos".
- Rótulo de botão é verbo + objeto ("Registrar nascimento", "Tentar enviar"),
  nunca "Continuar"/"Processar".

### 2.7 Telas de campo para quem mal lê (Doc 21 §4)

- **Passo a passo é o estilo inicial.** Tela nova nasce nele; os outros dois
  continuam funcionando.
- Toda tela guiada sabe falar: `GuidedSteps`/`GuidedPage`/`GuidedDoneScreen` já
  trazem "Ouvir"; tela avulsa usa `AutoSpeak`, que só fala para quem ligou a
  leitura em Ajustes. Sem isso, som só no toque em "Ouvir". No passo de conferir,
  `speech` diz o que vai ser gravado, com o brinco dígito a dígito.
- Número entra por `NumberPad`, animal por `AnimalFinder`, escolha por
  `GuidedPicture`. Não abrir o teclado do sistema em tarefa de campo.
- Figura do curral vem de `TaIcons`; não usar ícone abstrato de sistema.
- Nada pré-preenchido: a pessoa confirma o que ela disse.
- Se a tela exige ler parágrafo ou comparar números, ela é do site.

### 2.8 Site (`web/`)

- Guia de escrita de página em `web/PAGES.md`. Peças em `web/src/ui/`; cores são
  as mesmas da §2.2, em variáveis no `styles.css`.
- Fato só se grava por `useRecord` (`POST /v1/events/web`); recusa da API aparece
  em português, com o que fazer.
- Todo estado distingue carregando, erro, vazio e filtro sem resultado.

---

## 3. Convenções de engenharia (não negociáveis)

### 3.1 Eventos são a verdade

- Todo fato de domínio é um **evento imutável** do catálogo (Doc 5), criado no dispositivo com UUIDv7, hash canônico e `deviceSequence`.
- **Não existe endpoint de CRUD para fatos** (animal, pesagem, vacinação...). Escrita = evento pelo pipeline. Leitura = projeções.
- Projeções (`read_model.*`) são recalculadas **pelo servidor** e regeráveis por replay. O cliente nunca informa "peso atual" ou "status".
- Correção = novo evento com `correctionOf`. Nada se apaga (R7/R8).
- `core.event` e `core.audit_log` são append-only por **grants** — se precisar de uma transição de estado legítima, crie função `SECURITY DEFINER` estreita (exemplo: migração 004), nunca conceda UPDATE amplo.

### 3.2 Paridade do hash canônico (crítico)

`app/lib/core/sync/canonical.dart` (Dart) e `api/src/events/canonical.ts` (TS)
devem produzir **bytes idênticos**. Vetores compartilhados:
`api/test/vectors.json`, gerados por `api/test/generate-vectors.js`.
Mudou canonicalização ⇒ regenerar vetores ⇒ `npm test` E `flutter test` verdes.
Divergência de um byte rejeita todo evento do campo (ERR-EVT-HASH).

### 3.3 Idempotência e ordem

- Dedup por `eventId` e `(deviceId, deviceSequence)`; reenvio devolve o veredicto original com `duplicate: true` (R22/R23).
- Lote processado em ordem de `deviceSequence` (R27); dependências entre eventos do mesmo lote se resolvem por essa ordem.
- Sequência do dispositivo nunca retrocede; ao abrir, o app adota `GET /v1/devices/:id/sync-state` (bug 3 do Doc 18 §5).

### 3.4 Regras de domínio no servidor

Validação local no app é UX; **a decisão vinculante é sempre da API**. Regras
numeradas (R1–R42) estão no Doc 6 — cite o número no código quando implementar
uma (`// R3: um RFID ativo nunca...`). Novos códigos de erro seguem
`ERR-<MÓDULO>-<NNN>` (catálogo no Doc 3) ou conflictTypes do Doc 8 §7.

### 3.5 Identificadores nunca se misturam

`animalId` (UUIDv7 interno) ≠ `officialAnimalId` (SISBOV) ≠ `rfidCode` ≠
`visualTagNumber` ≠ `payloadHash` ≠ `blockchainTxId`. Campos separados sempre,
em banco, API, app e tela (Regra Fundamental, Doc 0/4).

### 3.6 Dados sensíveis

CPF, nomes de pessoa, coordenadas precisas, documentos, preços: **nunca**
on-chain (R21, lista proibitiva no Doc 11 §3), nunca em tela pública, nunca em
log. Coordenadas de propriedade são P3.

### 3.7 Vários clientes no mesmo banco (Doc 7 §6)

- Toda consulta filtra por `user.organizationId` ou por fazenda já conferida, e
  respeita `user.propertyIds` (nulo = todas). Rota nova entra em
  `api/test/isolation.e2e.test.js` ou `platform.e2e.test.js`.
- Leitura de rebanho começa com `requireRole(user, FARM_STAFF)`; motorista só
  passa por rota que filtra a viagem dele (`onlyDrives`).
- Em suporte (`user.support`) o `actorId` é o administrador da plataforma. Ação
  que o suporte não pode fazer usa `refuseSupport`; mudança grava por `audit()`,
  que põe a marca.
- `/v1/platform/*` devolve contagem de cliente, nunca o conteúdo.
- Papel próprio só tira (Doc 7 §7). Rota nova ganha entrada em `ROUTES` e evento
  novo em `EVENT_AREA` (`api/src/auth/access.ts`); página nova declara `area` no
  menu. Prazo de aviso no site vem de `useTerm`, nunca de número no código.

### 3.8 Qualidade mínima por entrega

- `flutter analyze` limpo; `flutter test` verde; `npm test` verde; se tocou ingestão/regras: `npm run test:e2e` verde (exige compose + API no ar).
- Bug encontrado ⇒ teste de regressão junto da correção (padrão do Doc 18 §5).
- Interface do `Outbox` e contratos da API são estáveis: mudar exige atualizar Doc 18 e os testes dos dois lados.
- Commits/PRs em inglês convencional; código comentado apenas onde há regra de domínio ou restrição não óbvia (citar R-número/Doc).

### 3.9 Stack fixada

Flutter/Dart (app) · React+Vite (site, Doc 21 §2) · NestJS+Fastify+TypeScript (API) · PostgreSQL+PostGIS ·
Drift+SQLCipher (local, backlog B11) · Hyperledger Fabric (Fase 4; gateway
simulado até lá — não introduzir outra chain). Não adicionar framework/ORM
novo sem registrar DECISÃO em doc.

---

## 4. Como rodar e testar

```bash
docker compose -f compose.dev.yml up -d          # Postgres 5433 (schema+seed)
cd api && cp .env.example .env && npm install && npm run dev   # API em :4009
cd web && npm install && npm run dev              # site em :5173 (proxy para :4009)
cd app && flutter run                             # ou -d chrome --web-port 8347
# API alternativa (aparelho físico na rede da fazenda):
flutter run --dart-define=TRACEAGRO_API=http://<ip>:4009
```

**4009 é a porta combinada** entre `api/src/main.ts`, `app/lib/core/services.dart`
e `config/dev.json`. O endereço da API é gravado no app **em tempo de
compilação** (`String.fromEnvironment`) — nenhum `.env` lido depois disso muda
para onde o binário aponta. Se mudar a porta de um lado, mude nos três lugares
ou o app vai procurar a API no lugar errado (já aconteceu — foi o motivo desta
nota existir).

Para a API servir o site sozinha: `cd web && npm run build` e reinicie a API.

Testes: `api: npm test | npm run test:e2e | npm run vectors` ·
`web: npm run typecheck | npm test` ·
`app: flutter analyze && flutter test`.
Migrações novas: arquivo numerado em `api/db/migrations/`; em banco que já existe,
`npm run migrate` em `api/` aplica as que faltam (faça `pg_dump` antes).

Identidade de laboratório (org/usuário/dispositivo/animais seed): Doc 18 §4.
Será substituída pelo login (backlog B1).

## 5. Versionamento — obrigatório ao concluir qualquer implementação

Repositório: `https://github.com/Giuseph66/AgroTracer` (branch `main`).

**Toda implementação concluída termina com commit e push.** Não deixe trabalho
pronto fora do controle de versão: sem push, o histórico do projeto fica
incompleto e a próxima pessoa/agente não sabe o que já existe.

### 5.1 Autoria: sempre do dono do repositório

O autor de todo commit é **Giuseph Giangareli**
(`giusephgangareli@gmail.com`), que dirige o trabalho e responde pelo código.

- **Nunca** use conta, credencial, e-mail ou identidade própria de assistente.
- **Nunca** adicione trailer `Co-Authored-By` de assistente, nem cite ferramenta de IA na mensagem, no corpo do commit ou na descrição de PR.
- **Nunca** use API/integração de terceiros para criar o commit. Use exclusivamente **comandos `git` no terminal (Bash)**, para que o registro na linha do tempo do GitHub seja do usuário, com a credencial dele já configurada na máquina.

A identidade já está no `git config` global da máquina; não sobrescreva.
Confira antes de commitar:

```bash
git config user.name    # Giuseph_Giangareli
git config user.email   # giusephgangareli@gmail.com
```

### 5.2 Como commitar

Commits **separados por assunto** — um commit que mistura schema, API e telas é
impossível de revisar ou reverter. Conventional Commits, em inglês, imperativo:

```bash
git add <arquivos do assunto>
git commit -m "feat(api): add vaccination batch projection"
git push origin main
```

Prefixos: `feat`, `fix`, `docs`, `test`, `chore`, `refactor`, `perf`.
Escopos usados: `api`, `app`, `web`, `db`, `docs`, `infra`.

O corpo do commit (quando houver) explica **por que**, não o que — o diff já
mostra o que mudou. Bug corrigido: descreva causa e efeito, como no
`docs/18-IMPLEMENTACAO-ATUAL.md` §5.

### 5.3 Antes do push, sempre

1. `flutter analyze` limpo e `flutter test` verde.
2. `npm run build` e `npm test` verdes na API e no site; se tocou ingestão/regras, `npm run test:e2e` também.
3. **Nunca commitar código que não compila.** Se encontrar a árvore quebrada por trabalho de outro, conserte ou pare e relate — não empacote o defeito.
4. Conferir `git status` e o diff staged: nenhum segredo, nenhum `node_modules/`, `build/`, `.dart_tool/`, `.env` ou material de Fabric (o `.gitignore` cobre, mas confira).
5. Atualizar `docs/18-IMPLEMENTACAO-ATUAL.md` quando o estado do sistema mudar, marcar o item concluído em `docs/19-BACKLOG-IMPLEMENTACAO.md` e na lista viva `docs/afazeres/`.

### 5.4 Segredos

Credenciais reais nunca entram no repositório (Doc 13). As senhas presentes em
`compose.dev.yml` e no seed SQL são de laboratório local, valem só na máquina do
desenvolvedor e não devem ser reaproveitadas em nenhum outro ambiente —
homologação e produção usam Vault/KMS conforme Doc 13 §4.2.

## 6. Armadilhas conhecidas

- `eventId` é UUID**v7** — v4 falha na validação do DTO.
- Porta do Postgres é **5433** (não 5432).
- Duas pesagens no mesmo dia **não** geram GMD (regra de domínio, não bug).
- Animal `IN_TRANSIT`/encerrado rejeita eventos incompatíveis (R14) — é comportamento esperado nos testes de embarque.
- Playwright contra Flutter web: renderização em canvas ⇒ sem DOM; interações por coordenada ou semantics.
