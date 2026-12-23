# Documento 18 — Estado Atual da Implementação

Data de referência: 2026-12-22. Este documento descreve **o que existe e funciona
hoje**, verificado por testes automatizados e teste visual ponta a ponta. É o
ponto de partida para qualquer agente ou equipe que vá implementar o backlog do
Documento 19. Leia junto com `AGENTS.md` (raiz do repositório), que define o
design system e as convenções obrigatórias.

## 1. Visão geral do que funciona

Fluxo completo verificado em execução real:

```
Tela de pesagem (Flutter web/Android)
  → evento criado na fila local (hash SHA-256 canônico + deviceSequence)
    → POST /v1/sync/batches (NestJS)
      → pipeline: dedup → dispositivo → assinatura → hash → sujeito → regras
        → core.event (Postgres, append-only) + projeções + âncora PENDING
          → anchor-worker (3s) → gateway Fabric (simulado ou real) → CONFIRMED
            → app busca prova e exibe selo "Comprovado" com TxID
```

Resultados de teste na data de referência:

| Suíte | Resultado |
|-------|-----------|
| `api npm test` (canonicalização, gateway, assinatura, fuso da fazenda, segredo de duas etapas) | 33/33 |
| `api npm run test:e2e` (ingestão, autenticação, RBAC, administração e fluxo de campo contra Postgres real) | 206/206 |
| `web npm test` + `npm run typecheck` | 25/25, limpo |
| `app flutter test` (canonical, outbox, sessão, perfis de interface, estilos visuais, Início por perfil, widgets, tarefas guiadas, teclado, treino, entrada por código, tablet, fila com registro travado, produtor que vacina, motorista, troca de fazenda, cliente suspenso, duas etapas, meu perfil, tamanhos de tela) | 959/959 |
| `flutter analyze` | sem erro nem aviso; restam só `info` de API do Flutter marcada para troca |
| App e site no navegador, contra a API de laboratório | código gerado no site → entrada → treino → pesagem → peso no site. App fechado e reaberto **sem sinal**, pesagem, volta do sinal: o registro chega uma vez, com a hora original. Nascimento, morte, vacina, mudar pasto, receber gado, registrar brinco lido e trocar brinco conferidos no banco; 360×640 a 1280×800 e letra bem grande |
| Contas, clientes e suporte no navegador, contra a API de laboratório | plataforma cadastra cliente → dono troca a senha provisória → plataforma entra como suporte, muda um cadastro e sai → dono vê quem entrou e o que mudou. Menu e gaveta de 390×844 a 1920×1080, com letra normal e máxima; Ajustes, Pessoas, Organização, Frota e a visão do motorista em 1366×768 e 390×844 |
| Atalhos do campo no navegador (390×844), contra uma cópia do banco | caminhão conferido em duas vezes, com o app fechado no meio, chega como 2 de 3; aviso de falta d'água aparece como urgente no site e é resolvido lá; peso, vacina de brucelose e número oficial gravados **sem sinal** numa passada sobem quando o sinal volta |
| Site no celular (360 px) e no tablet (768 px), 33 telas e 4 perfis de acesso | nenhuma página nem tabela rola de lado; campos com letra de 16 px ou mais; janelas, menu e perfil também no tema escuro com a letra máxima |
| Site com tudo aberto: cada botão de cada página tocado em 360, 390 e 1366 px, com banco cheio | sino, janelas e menus dentro da tela; antes o sino abria 28 px para fora no celular, porque a conferência anterior só olhava páginas fechadas |

## 2. Componentes

### 2.1 Banco (Postgres 16 + PostGIS)

- Sobe com `docker compose -f compose.dev.yml up -d` (porta **5433**).
- Migrações em `api/db/migrations/`. O container novo aplica todas ao nascer; em
  banco que já existe, `npm run migrate` (em `api/`) aplica só as que faltam:
  - `001_core.sql` — schemas `core` e `read_model`; tabelas Organization,
    AppUser, Property (com `geom` PostGIS SRID 4674), Device, Animal,
    AnimalIdentifier (com UNIQUE parciais das regras R3/R4), Event,
    EventPayload, AuditLog, SyncJob, SyncConflict, BlockchainAnchor; projeções
    `animal_state`, `weight_record`, `health_record`.
  - `002_grants_and_seed.sql` — papel `traceagro_app` **sem UPDATE/DELETE** nas
    tabelas de histórico (defesa da R7); seed de laboratório (ver §4).
  - `003_ingestion_verdict.sql` — tabela `core.ingestion_verdict`: veredicto de
    todo eventId processado, inclusive rejeitados/conflitos, para idempotência
    R23 sobrevivendo a restart.
  - `004_event_anchor_fn.sql` — função `SECURITY DEFINER`
    `core.confirm_event_anchor(uuid, text)`: única mutação permitida em
    `core.event` (transição PENDING_BLOCKCHAIN → CONFIRMED_ON_BLOCKCHAIN).
  - `005_gmd_range.sql` — alarga `gmd_kg_day` para numeric(7,3) (defesa em
    profundidade do bug de GMD, ver §5).
  - `006_field_operations.sql` — catálogo veterinário, piquetes PostGIS,
    projeção de localização e embarques/recebimentos.
  - `007_access_control.sql` — vínculos de papel com vigência e seed OPER,
    PROD e VETE do laboratório.
  - `008_admin_access.sql` — e-mail único, catálogo de códigos permitido e
    vínculo ADMO vigente para administração do laboratório.
  - `011_devices_pairing_web.sql` — número da instalação por celular,
    aparelho do tipo `WEB`, códigos de entrada (só o hash) e apoio à correção.
  - `012_operations.sql` — parceiros, veículos, motoristas, documentos, GTA,
    avisos de viagem, exames, protocolos, reprodução, abate, carcaça, lote de
    carne e segundo chip.
  - `013_clients_support.sql` — clientes, acesso de suporte, fazendas por
    pessoa, motorista ligado a pessoa, duas etapas e chaves de integração.
  - `014_field_shortcuts.sql` — avisos do campo e sua resolução, marca de
    vacina de brucelose no produto, conferência do carregamento na viagem
    (Doc 23).
  - `015_folder_tracking_roles.sql` — pasta do embarque (`DRAFT`), posições da
    viagem, papéis próprios, ajustes da organização, preferências da pessoa e
    projeção da leitura de cocho.
  - `016_folder.sql` — troca de animal da pasta só enquanto ela está em preparo
    e dados da nota lidos do XML.
  - `018_roles.sql` — limite por área do papel próprio na sessão.
  - `021_insights.sql` — índices das contas dos indicadores.
  - `010_user_passwords.sql` — hash scrypt de senha individual por usuário para
    o login local; a senha nunca é armazenada em texto puro.

### 2.2 API (NestJS 11 + Fastify, porta 4009 por padrão — env `PORT`, ver `api/.env.example`)

Estrutura em `api/src/`:

| Caminho | Responsabilidade |
|---------|------------------|
| `main.ts` | Bootstrap, ValidationPipe global (whitelist + forbidNonWhitelisted), versionamento URI `/v1`, CORS e painel Fabric local em `/blockchain/` |
| `database/database.module.ts` | Pool `pg` global (env `PGHOST/PGPORT/...`; padrão localhost:5433, papel `traceagro_app`) |
| `events/event.dto.ts` | Envelope canônico (Doc 5 §1) com class-validator; `eventId` exige **UUIDv7** |
| `events/canonical.ts` | Canonicalização JCS simplificada + SHA-256 (`payloadHash`) |
| `events/events.service.ts` | Pipeline de ingestão (Doc 9 §4.4) — ordem das etapas documentada no código |
| `events/events.repository.ts` | SQL: dedup, estado do animal, R3, inserção transacional, projeções (peso/GMD/sanidade/identificador), consultas timeline/animais, mapa eventType→função de chaincode |
| `events/events.controller.ts` | `POST /v1/events`, `POST /v1/sync/batches`, `GET /v1/sync/conflicts` |
| `catalog/catalog.controller.ts` | `GET /v1/catalog/vet-products` |
| `areas/areas.controller.ts` | Piquetes, geometrias e animais por área |
| `shipments/shipments.controller.ts` | Lista/detalhe de expedições, conferência e GTA |
| `auth/` | Login dev por e-mail + senha individual/OIDC, hash scrypt, validação JWT, sessão obrigatória em toda rota não pública, permissões `module.action` e RBAC centralizado |
| `admin/` | Gestão organizacional de usuários: listar, criar com e-mail/senha, redefinir senha, trocar roles vigentes e ativar/suspender; toda mutação gera AuditLog |
| `auth/access.ts` | Áreas do sistema e a área de cada rota (`ROUTES`) e de cada evento (`EVENT_AREA`). Rota nova sem entrada é recusada para quem tem papel próprio (Doc 7 §7) |
| `shipments/` (pasta) | Rascunho de embarque com etapas, conferência, nota lida do XML e `folder.pdf`, que junta relação dos animais, GTA e nota |
| `tracking/` | Posições da viagem mandadas pelo celular do motorista e viagens abertas para o mapa |
| `trough/` | Leitura de cocho: hoje, histórico e sugestão de trato |
| `settings/`, `me/` | Ajustes da organização e preferências da pessoa |
| `insights/` | Contas da página Indicadores, cada bloco com a própria área |
| `onboarding/` | Primeiros passos: o que já está pronto, lido dos dados reais |
| `reports/reports.controller.ts` | `GET /v1/reports/animals.csv`, `GET /v1/reports/animals/:id.json` e `.pdf` — inventário e dossiê verificável |
| `animals/animals.controller.ts` | `GET /v1/animals?propertyId=`, `GET /v1/animals/:id/timeline` — **não existe CRUD de animal**; escrita é evento |
| `anchor/fabric.gateway.ts` | Porta de saída Fabric. `FABRIC_MODE=simulated` mantém stub; `FABRIC_MODE=real` usa `@hyperledger/fabric-gateway`, TLS, identidade X.509 e `commit status` válido antes de confirmar a âncora. |
| `anchor/anchor.worker.ts` | `@Interval(3000)`: PENDING → SUBMITTED → CONFIRMED; recupera SUBMITTED travado >30s; máx. 24 tentativas; `FOR UPDATE SKIP LOCKED` (multi-réplica seguro) |
| `anchor/anchor.controller.ts` | `GET /v1/anchors` (resumo por status), `GET /v1/anchors/recent`, `GET /v1/anchors/animals` (cobertura por propriedade) e `GET /v1/anchors/:subjectId/proof` |
| `devices/` | `GET /v1/devices/:id/sync-state` → `lastSequence` (retomada de numeração); lista, bloqueio e código de entrada de 8 números; cada instalação do app vira um aparelho próprio |
| `events/web-events.controller.ts` | `POST /v1/events/web`: o site manda o fato, o servidor monta o envelope e usa o mesmo pipeline (Doc 21 §3) |
| `notices/` | `GET /v1/notices` e `POST /v1/notices/:id/resolve`: avisos do campo (evento `FIELD_NOTICE`), em aberto e resolvidos |
| `auth/farm-scope.ts` | Limite por fazenda em documentos, aparelhos, pendências, abate e contagens do painel |
| `events/operation-rules.ts`, `events/operations.repository.ts` | Regras e projeções dos fatos de operação: viagem, GTA, exame, reprodução, abate, documento |
| `registry/` | Parceiros, veículos e motoristas (cadastro, não fato); mutação gera AuditLog |
| `documents/` | Envio, lista e conteúdo de arquivo, até 8 MB, com SHA-256 |
| `gta/`, `health/`, `reproduction/`, `slaughter/` | Leituras das projeções; `health/protocols` também grava o calendário; `GET /v1/public/cut-lots/:code` é a única rota de dados sem sessão |
| `alerts/` | `GET /v1/alerts`: o que precisa de atenção, calculado no servidor |
| `organization/` | Dados da organização, cópia de segurança, permissão e histórico do suporte, chaves de integração |
| `platform/` | `/v1/platform/*`, só ADMP: clientes, suspensão e acesso de suporte (Doc 7 §6) |
| `management/` | Leituras do site: painel, registros, conflitos, propriedades, auditoria |
| `auth/require-role.ts` | Papel exigido por rota; o papel por tipo de evento fica em `EVENT_ROLES` (`events.service.ts`) e vale para todos os canais |

Contratos de resposta da ingestão: sempre veredicto individual por evento
`{eventId, status: ACCEPTED|REJECTED|CONFLICT, code?, detail?, conflictId?, duplicate?}`.
Reenvio de eventId conhecido ⇒ veredicto original + `duplicate: true`.

Regras de negócio ativas no pipeline: R3 (IDENTIFIER_TAKEN), R14
(SUBJECT_CLOSED), R22/R23 (dedup/idempotência), R27 (ordem por deviceSequence),
faixa de peso 15–1500 kg (ERR-PES-001), hash obrigatório (ERR-EVT-HASH),
assinatura presente — ou P-256 estrita quando `EVENT_SIGNATURE_MODE=ecdsa` —
(ERR-EVT-SIGNATURE), animal inexistente
(SUBJECT_UNKNOWN vira conflito, não erro).

Projeções calculadas **pelo servidor** (nunca aceitas do cliente): peso atual,
GMD (somente entre pesagens com ≥1 dia de intervalo), carência
(`withdrawal_until` = maior vigente), vínculo de identificadores.

### 2.3 App (Flutter 3.44, Android + web)

Estrutura em `app/lib/`:

| Caminho | Responsabilidade |
|---------|------------------|
| `core/theme/tokens.dart` | Tokens de design — fonte única, ver AGENTS.md. Cores e medidas vêm da paleta/medidas do estilo visual em uso (`TaPalette`/`TaMetricSet`: Padrão, Cartões grandes, Passo a passo); espaços e raios são fixos |
| `core/theme/theme.dart` | `buildTaTheme(style)`: ThemeData Material 3 por estilo. Padrão = Archivo/Archivo Black/Spline Sans Mono; estilos acessíveis = Atkinson Hyperlegible Next no corpo, texto ≥ 16px, botões de 72/88px (google_fonts) |
| `core/widgets/ear_tag.dart` | Componente-assinatura: brinco desenhado em CustomPainter (3 tamanhos) |
| `core/widgets/common.dart` | SyncBadge (estados Doc 8 §5), SectionLabel, TaCard, ConnectivityPill, formatadores de data |
| `core/sync/canonical.dart` | Canonicalização + SHA-256 em Dart — **gêmea byte a byte** de `api/src/events/canonical.ts` |
| `core/sync/event_envelope.dart` | Envelope Doc 5 §1; eventos novos recebem a identidade autenticada do Outbox; `DevIdentity` permanece só como fixture de teste/dispositivo até B12 |
| `core/sync/outbox.dart` | Fila de eventos: sequência monotônica, estados, restauração local via SharedPreferences, `adoptServerSequence()` e stream de mudanças. `enqueueAll()` grava vários eventos de um manejo de uma vez (todos ou nenhum); os fatos usados por mais de uma tela nascem em `data/field_events.dart`. **Drift/SQLCipher é backlog B11** |
| `core/sync/sync_service.dart` | Push em lote (500), backoff 5s→15min, ping de conectividade, adoção de sequência no boot, repescagem de provas de âncora a cada 8s, clock skew via header Date |
| `core/auth/auth_session.dart` | Login obrigatório, validação `/auth/me`, expiração local do JWT, roles/permissões persistidas e logout |
| `core/services.dart` | `AppServices` + InheritedWidget `Services`; sessão, identidade, sync e `apiBaseUrl` via `--dart-define=TRACEAGRO_API` |
| `core/ui_profile/` | Perfis de interface (Doc 20): `UiProfile`, perfil automático por papel, `UiPreferences` por `actorId` (`traceagro.ui.profile.<actorId>` e `traceagro.ui.style.<actorId>`), `UiProfileScope` acima do `MaterialApp`, `UiProfileConfig`, `UiAction`/`UiAccess` (filtro de ação). `UiStyle` + `UiStyleHost`: estilo visual do app inteiro, troca ao vivo (Doc 20 §16). Só organiza telas — **nunca concede permissão** |
| `features/pass/` | Passada no brete (pesar, vacinar, mudar pasto, número oficial de uma vez) e lista das bezerras sem vacina de brucelose (3 meses até a véspera de completar 8) |
| `features/shortcuts/`, `features/notice/` | Atalhos opcionais do Início, ligados e desligados por pessoa em Ajustes (Doc 23), e o aviso ao patrão em figuras |
| `data/api_client.dart` | Leitura: animais, timeline, catálogo, áreas, embarques, genealogia, inventário CSV e dossiê; conversão wire→domínio |
| `data/herd_repository.dart` | Rebanho/cache local persistido via SharedPreferences e atualizado pela API; `TimelineResult` distingue vazio de inacessível; **zero dados de exemplo** |
| `domain/models.dart` | Animal, TraceEvent, SyncState (Doc 8), LifecycleStatus, EventKind com `wireName` |
| `features/home/` | Início único para os 4 perfis de interface: cartão de envio, grade de blocos montada de `home_actions.dart` (filtrada por permissão ∩ Doc 7, Doc 20 §8), "Hoje na <propriedade>" em Gestão/Técnico. `guided_home_screen.dart`: Início do estilo Passo a passo (até 3 botões gigantes + "Mais coisas") |
| `features/alerts/` | Alertas só com dados reais: carência ativa, registros recusados, embarques esperando recebimento |
| `core/widgets/{guided,animal_finder,number_pad}.dart` | Peças das telas guiadas: pergunta por tela, busca de animal por chip ou número, teclado próprio que sempre cabe na tela |
| `core/voice/` | Botão "Ouvir" pelo motor de voz do aparelho; ler as telas sozinho só para quem ligar |
| `features/auth/` | Entrada por código de 8 números; e-mail e senha como segunda opção. Os dois ficam sobre o brinco amarelo (`login_tag.dart`), que cabe sem rolar em 360×640 |
| `features/profile/` | "Meu perfil", aberto pelo cartão de quem está usando em Ajustes: nome, o que faz, fazenda, telefone e e-mail; muda nome e telefone (`PATCH /v1/auth/me`), troca a senha de quem tem e sai. Mudar precisa de internet. Um 401 de pedido feito com o token anterior à troca de senha não encerra a sessão |
| `features/onboarding/` | Treino do primeiro uso: som, tamanho da letra, digitar um brinco. Não grava nada |
| `features/read/` | Lê o chip pelo leitor ou aceita o número digitado e oferece o que fazer com o animal. Nada simulado |
| `features/weighing/` | UC-02 pesagem: animal → peso digitado (`weightSource: MANUAL`) → conferir → próximo. Variação acima de 30% avisa e não bloqueia. Não há integração com balança |
| `features/animal/` | Ficha: brinco grande, derivados, banner de carência, linha do tempo com SyncBadge por evento |
| `features/animals/` | Lista com filtros por figura (fêmeas, machos, em remédio, quarentena, saíram) e registro de brinco lido sem cadastro (`new_animal_screen.dart`). Cadastro completo e planilha estão no site |
| `features/birth/`, `features/death/`, `features/vaccination/`, `features/identifier/` | Nascimento, morte, vacinação e troca de brinco ou chip, em passos |
| `features/areas/` | Consulta dos pastos e mudança de um, vários ou todos os animais de um pasto (`move_screen.dart`). Desenho de divisa é do site |
| `core/widgets/adaptive.dart` | Duas colunas em tablet ou tela deitada (≥ 720 px) |
| `features/shipment/` | Embarques a caminho, avisos da viagem e conferência da chegada, com quem faltou. `loading_screen.dart` confere quem subiu no caminhão, sem sinal se a lista já foi baixada. Montar embarque e GTA é do site |
| `core/tracking/`, `features/driver/` | Entrada do motorista por código, viagem, dados dele e o celular como rastreador. Fila própria por viagem, fora do `Outbox` |
| `features/trough/` | Leitura de cocho em figuras, com a escala da organização |
| `features/sync/` | Central: card de conexão, conflitos ("precisam de você"), fila de envio com prova |
| `features/settings/` | Som, letra, repetir o treino e sair; em "Mais opções", **Estilo da tela** e **Modo da interface**. A troca pede confirmação, mostra "Trocando a interface…" e abre o Início novo; cada modo leva um estilo (Doc 20 §16.2). Pessoas e acessos são do site |

Testes: `test/canonical_test.dart` (lê `api/test/vectors.json` — paridade),
`test/outbox_test.dart` (sequência, estados, R24, R27), `test/ui_profile_test.dart`
(perfil por papel, preferência por usuário, seletor), `test/ui_style_test.dart`
(estilo por usuário, troca ao vivo, Início guiado, vacinação em passos, layout),
`test/widget_test.dart`, `test/screen_sizes_test.dart` (telas principais de
320×568 a 800×1280, em pé e deitado, nos três estilos: nada estoura e a ação
principal se alcança).

### 2.3.1 Site (React + Vite, entregue pela API em `/`)

Guia de escrita em `web/PAGES.md`. Estrutura em `web/src/`:

| Caminho | Responsabilidade |
|---------|------------------|
| `app.tsx` | Menu por papel, em grupos que abrem e fecham, com cabeçalho e rodapé fixos; no celular, barra de baixo com as quatro páginas principais e o Menu, que abre a gaveta; faixa de suporte. Motorista vê só Viagens e GTA; plataforma vê Clientes, Acessos do suporte, Equipe e Quem mexeu |
| `pages/login.tsx` | Entrada, código de duas etapas, troca obrigatória da senha criada por outra pessoa, cliente suspenso |
| `pages/clients.tsx`, `pages/support.tsx` | Cadastro, suspensão, senha provisória do dono e acesso de suporte com motivo e prazo |
| `pages/login.tsx`, `ui/entrance.tsx`, `ui/farm-map.tsx` | Entrada: o formulário é o brinco da marca, sobre a fazenda vista de cima. Olho na senha, aviso de maiúsculas, etapa própria para o código das duas etapas. Senha nova e acesso suspenso usam o mesmo fundo |
| `pages/profile.tsx` | Meu perfil (`/perfil`, no retrato do topo e no pé do menu): dados, papéis, fazendas, os próprios registros (`GET /v1/events?mine=1`), senha, duas etapas e sair dos outros aparelhos |
| `pages/settings*.tsx` | Ajustes em abas, separados em "Só para você" e "Para toda a organização" (Doc 24 §5). Prazo de aviso se lê com `useTerm` |
| `pages/shipments/` | Embarques em preparo, em viagem e encerrados; pasta com etapas |
| `pages/routes.tsx` | Mapa das viagens com a posição do celular do motorista |
| `pages/insights.tsx`, `pages/trough.tsx`, `pages/roles*.tsx`, `pages/proofs.tsx` | Indicadores, Leitura de cocho, Papéis e acessos, Blockchain |
| `help/` | Boas-vindas, primeiros passos, passeio pelas telas (alvos em `data-guia`) e ajudante que responde com o conteúdo do próprio site |
| `pages/people.tsx` | Pessoas do cliente: papéis, fazendas em que trabalha, telefone, código do celular, texto pronto de WhatsApp |
| `pages/organization.tsx` | Dados do cliente, quem do suporte já entrou, chaves de integração, cópia dos dados |
| `lib/auth.tsx`, `lib/api.ts`, `lib/support.ts` | Sessão, cabeçalho de suporte e o que a tela não oferece durante o suporte |

No site, quem é só operador vê um menu curto: painel, animais, pastos, lotes, cocho, embarques, viagens, avisos e registros (`web/src/lib/areas.ts`). Quem acumula outro papel vê tudo; o aplicativo e o que a API aceita não mudam.
Aviso do campo também se registra pelo site, em Avisos do campo ("Novo aviso"), por operador, produtor, técnico ou veterinário.
Nas boas-vindas e na Ajuda há o passeio pelo sistema inteiro: percorre as telas do menu em sequência; fechar interrompe.

### 2.3.2 Marca (vetores)

As logos novas estão em SVG, iguais em `app/assets/branding/logos/` e
`web/public/logos/`: `soberano.svg` (principal), `soberano-boi.svg` (escudo) e
uma por cadeia (`soberano-bovinos`, `-suinos`, `-aves`, `-peixes`, `-ovinos`,
`-caprinos`, `-bubalinos`, `-abelhas`). Todas as molduras são hexágonos
regulares. O login usa o "S" com o nome (`soberano-simbolo`, `soberano-nome`),
nas cores originais, sobre um sol nascendo na fazenda, com o rebanho em silhueta
e a corrente de hexágonos no chão. O escudo do touro fica no carregamento e no
menu. O ícone do app é o "S" dourado sobre verde com colmeia, e a abertura do
sistema usa o mesmo verde. Os PNG do app são renderizados dos SVG, porque o app
não tem leitor de SVG.

**Abertura do app** (`features/opening/opening_gate.dart`). A marca aparece, uma
luz percorre o hexágono e cada bloco vira uma das seis cadeias (bovinos,
caprinos, ovinos, suínos, aves e peixes). Para quem já está dentro como
motorista, o boiadeiro passa pela marca e faz a rota. Toca uma vez por partida,
um toque pula e, com "reduzir movimento", não toca. Enquanto isso o app lê o que
está guardado no aparelho (em paralelo) e prepara as figuras da entrada.

**Entrada no app.** A marca fica no alto, à esquerda, e o brinco ocupa a altura
que sobra; as saídas ficam no pé, sobre o rebanho. As telas trocam deslizando
para o lado. No código do motorista o caminhão chega, dá ré ao voltar e segue
até o fim da placa quando o código é aceito; depois vem a rota.

**Voz.** O app nasce calado: só fala quando se toca em "Ouvir". Quem quiser a
leitura automática de cada tela liga o "Som" em Ajustes.

**Brinco do site.** O cartão de entrada é um brinco de gado: ombros e, por cima,
a cabeça redonda com o pino preto (`TagHead` em `pages/login.tsx`).

**Fundo do login.** No site, `ui/sunrise.tsx` desenha a cena na placa de vídeo e
segue a posição da marca; `ui/herd.tsx` põe os bichos e a corrente, sempre fora
do brinco amarelo (`ui/stage.ts` mede a página). Máquina lenta perde nitidez e,
no limite, a cena fica parada; também fica parada com "reduzir movimento" ou sem
aceleração de vídeo, e sem WebGL o sol é só CSS. No app, `login_sunrise.dart`
desenha a mesma cena parada, com as cores do tema; o rebanho
(`assets/branding/rebanho.png`) só aparece se couber sem rolar. As silhuetas
são de animais reais, do PhyloPic, todas em domínio público (CC0 ou marca de
domínio público), em `web/src/assets/rebanho/`.

**Pessoas (site).** A lista filtra por papel, situação, fazenda e jeito de entrar
(site, código no celular, com ou sem celular ligado), com os filtros no
endereço. A busca é a do alto da tela.

**Motorista é uma pessoa.** Quem tem o papel Transportador (pronto ou próprio)
tem um cadastro na frota (`core.driver.user_id`): criar a pessoa ou dar o papel
cria o cadastro, ou liga o que for escolhido (`driverId`). Nome e telefone da
pessoa passam para a frota. Desativar de um lado só aparece no outro, sem mudar
acesso sozinho. Motorista sem pessoa continua na frota e aparece em Pessoas como
"sem acesso ao aplicativo". Nada é juntado por nome. Regra em
`api/src/admin/driver-link.ts`; rotas `GET /v1/admin/drivers` e
`POST /v1/admin/users/:id/driver`.

**Quem mexeu.** `GET /v1/audit` junta, por organização, o livro de auditoria, os
registros do campo e do site, as entradas em aparelho e o que foi recusado, com
filtros (tipo, ação, origem, pessoa, período, aparelho, palavra) e páginas no
servidor. Cadastro de parceiro, veículo, motorista, pessoa e aparelho guarda
antes e depois só dos campos permitidos (`api/src/database/changes.ts`);
telefone, e-mail, posição, senha e código nunca. Mudança antiga não tem o valor
anterior nem a origem, e a tela diz isso.

**Aparelhos.** `GET /v1/devices/:id` traz quem usa e já usou, versão do
aplicativo, registros enviados e recusados, entradas e, só para quem administra
(`devices.manage`, nunca o suporte), os endereços de rede. `POST
/v1/devices/status` bloqueia ou libera vários. O endereço é anotado a cada
pedido com sessão de aparelho em `core.device_address` (uma linha por aparelho e
endereço), some 90 dias depois do último uso e nunca vai para log, livro de
auditoria, evento ou blockchain. `X-Forwarded-For` só vale com
`TRUST_PROXY_HOPS`.

**Termo de uso e privacidade.** Página `/privacidade` no site e "Meus dados"
nos Ajustes do app (texto embutido, funciona sem internet, com "Ouvir"). O
aceite é por pessoa e versão (`GET/POST /v1/me/terms`); no app fica no aparelho
e sobe quando há rede, sem travar ninguém. Texto ainda sem revisão de advogado.

### 2.4 Paridade de hash (crítico)

`api/test/vectors.json` é gerado por `api/test/generate-vectors.js` a partir da
implementação TS. Os testes Dart leem o mesmo arquivo. **Qualquer mudança na
canonicalização exige regenerar os vetores e ver as duas suítes passarem** —
divergência de um byte rejeita todo evento do campo com ERR-EVT-HASH.

### Viagens na estrada (23/12/2026)

- **Lista** (`/viagens`): uma ficha por caminhão, de todas as fazendas da pessoa
  (`GET /v1/tracking/trips`), com onde está, há quanto tempo, quanto falta e o
  último aviso; mapa de todos embaixo.
- **Viagem** (`/viagens/:id`, `GET /v1/tracking/trips/:id`): mapa com linha
  percorrida, trecho sem sinal tracejado, origem, destino, paradas com duração e
  motivo, caminhão com direção e idade do sinal, tela toda; linha do tempo que
  distingue aviso de automático; dados, animais e documentos. Atualiza a cada 10 s.
  A organização de destino vê a viagem sem o caminho.
- **Avisos automáticos** derivados na leitura (Doc 05): passou pela cidade,
  parado (10 min num raio de 200 m), voltou a andar, sem sinal, chegando (15 km).
- **Aplicativo do motorista**: Avisar da viagem só com Parei e Deu problema, com
  motivo por figura (`reason`, migração 023); mostra há quanto tempo a posição
  saiu e avisa quando ela está indo por outra viagem. Pede APK novo.
- **Rastreio com o app fechado** (Android): serviço nativo com fila própria (Doc
  21 §2); a tela pede "o tempo todo", aviso e bateria, um de cada vez. Viagem
  nova com outra rastreada: o motorista é perguntado se quer trocar. Testado sem
  aparelho (regras na JVM, envio contra a API de teste, controle em Dart).
- **Buracos e ocorrências** (migração 031): o celular guarda até 50 mil pontos
  sem internet e manda com a hora real; o mapa só traceja onde não há ponto
  nenhum; localização desligada, aparelho desligado, saída da conta e outros
  entram na linha do tempo, e os que continuam valendo viram aviso da fazenda de
  origem. Sair da conta em viagem pede deslizar um controle.
- Estimativas (falta em linha reta, chegada pelo ritmo) são marcadas como tais:
  não há roteirizador de estrada.

### Abate no site (23/12/2026)

Painel do período (cabeças, peso vivo, carcaça, rendimento, arrobas de 15 kg,
condenado, por mês, frigorífico e lote do gado) comparado com o período anterior
do mesmo tamanho, filtros guardados no endereço, tabela com busca e detalhe.
Cada número é o do dia do abate (última pesagem até ali, lote e destino de
então). Rendimento só usa quem tem os dois pesos. Condenação é opcional no
registro da carcaça (Doc 5 §4.9).

### Tempo real (site)

**DECISÃO:** fluxo HTTP (`GET /v1/live`, formato SSE lido por `fetch`), não WebSocket. Só há o sentido
servidor→site, o token vai no cabeçalho como nas outras rotas (nunca no endereço), o guarda de acesso é o mesmo e
não entra dependência nova.

- O aviso nasce em gatilho do Postgres (`core.live`, migração 029, canal `soberano_live`): só sai depois do COMMIT,
  vale para qualquer caminho de gravação e para mais de um processo da API.
- Vai só assunto e id. A API filtra por organização, fazendas e áreas da pessoa (`live.rules.ts`); quem só dirige
  recebe só das próprias viagens. Sessão encerrada, pessoa suspensa ou vínculo alterado: o canal confere de novo na hora
  (e a cada 30 s, para prazos que vencem sozinhos).
- O site reconecta com espera crescente, busca tudo ao voltar, consulta a cada 30 s enquanto o canal está fora e
  solta o canal com a aba escondida há 30 s.
- O aplicativo do celular não usa este canal; continua buscando ao abrir e ao enviar.
- Proxy na frente da API precisa deixar a resposta passar sem juntar (`x-accel-buffering: no` já vai).

### Pendências no site (23/12/2026)

Lista com busca, páginas e filtros (situação, problema, pessoa, aparelho,
período); o detalhe mostra o que foi enviado ao lado do que o sistema tem agora,
a consequência e por onde resolver. `GET /v1/sync/conflicts?status=open|resolved|all`
(sem parâmetro, só abertas), `GET /v1/sync/conflicts/:id` e
`POST /v1/sync/conflicts/resolve-many`, que só encerra junto o mesmo registro
repetido (mesmo problema, tipo, animal e conteúdo), nunca abate, morte ou
embarque. Resolver continua sem aceitar o registro recusado, e agora também
respeita a área que a pessoa não vê. Registro antigo sem pessoa ou hora aparece
como "Não informado". O servidor não abre `DUPLICATE_LOGICAL` nem `STALE_STATE`
do Doc 8 §7; a divergência de embarque é tratada no próprio embarque.
### Avisos (tela e sino)

`/notificacoes` ("Avisos") e o sino leem `GET /v1/alerts/inbox`: as mesmas regras do "Precisa de você", de todas as
fazendas da pessoa. Cada aviso diz quantos, por quê, mostra até cinco exemplos que levam à ficha, pasta ou viagem, e
pode ser visto, feito ou adiado (`POST /v1/alerts/inbox`, `core.alert_state`, por pessoa; o suporte não grava).

- Cada regra devolve uma linha por coisa, com um identificador que muda quando o problema é outro (venceu, voltou).
  Coisa nova torna o aviso novo de novo; o que saiu é esquecido; o mesmo de ontem não se repete.
- O número do sino e do menu é o de avisos novos que pedem ação (lembretes e desligados não contam).
- Aviso do navegador é escolha por computador e só com o site aberto.
- `GET /v1/alerts` não mudou de formato (painel e aplicativo).

### Parceiros no site (23/12/2026)

Cada parceiro tem página (`/parceiros/:id`) com linha do tempo, somas do período,
filtro por tipo e data, e **combinados** com prazo, valor, correção e
encerramento (Doc 25, migração 025). A lista usa a busca do alto.
### Avisos do campo: conversa

`/avisos` filtra por tipo, quem avisou e dia (pessoa e dia no servidor) e pela busca do alto. O aviso aberto
(`GET /v1/notices/:id`) mostra quem mandou, quem já viu, a conversa (`core.notice_reply`, só acrescenta) e, para quem
cuida da fazenda, Ligar e Chamar no WhatsApp com o texto pronto; nada é enviado sozinho. O telefone só vai nessa
rota. Abrir grava o "visto" (`core.notice_view`; suporte não grava). No site, resolver pede o que foi feito.
`GET /v1/notices/mine` entrega a quem avisou a situação, o visto e a conversa. O aviso do campo não tem foto nem
coordenada: mostra pasto, animal e texto.

No aplicativo, a tela "Avisos" mostra a quem avisou que o aviso foi visto,
respondido ou resolvido (`GET /v1/notices/mine`). A lista fica guardada no
aparelho por pessoa e fazenda e abre sem internet; é atualizada ao abrir a tela
e ao buscar o rebanho. Resolvido sai depois de 7 dias. Não há notificação com o
aplicativo fechado (ver `docs/afazeres/7-revisao-do-site.md`).

### Busca e filtros no site (23/12/2026)

- O campo do alto filtra a lista aberta e acha animal, pasto, lote, embarque,
  pessoa, parceiro e tela. As listas extras só são pedidas depois que a pessoa
  começa a escrever, e só das páginas que o acesso dela abre.
- Tela não tem campo de texto próprio para a mesma coisa: usa `usePageSearch`
  ou `DataTable`. Escolhas e datas ficam em `.filters`, guardadas no endereço.
- Histórico sanitário e diário procuram no servidor (`q`, com `pageSize`), cada
  palavra sem ligar para acento (`api/src/database/search.ts`).
- Regras sem React em `web/src/lib/find.ts`, com teste em `web/test/search.test.ts`.

### Papéis e acessos (site, 23/12/2026)

`/papeis` responde em três abas: **Por pessoa** (o que ela anota, só olha e não vê), **Por assunto** (quem mexe em cada
coisa) e **Papéis** (o que cada um faz e quem tem). A regra de acesso não mudou (Doc 7 §7).

- "Tirar algum acesso" dá à pessoa um papel próprio com menos coisas, porque os papéis dela somam. Se já for um papel só
  dela, muda nele mesmo.
- As frases do que cada papel faz vêm de `DEEDS` (`web/src/lib/roles.ts`); `api/test/roles.e2e.test.js` chama a rota de
  cada linha. Ação nova na API ganha linha na tabela.
- Parte fora do plano do cliente aparece como "Não incluído no plano": a lista é `offPlan` em `pages/roles.tsx`, hoje
  vazia.

### Planos, limites e fazenda autorizada (23/12/2026)

Regras em Doc 26. O administrador do sistema cria planos (cada parte em "Usa",
"Só consulta" ou "Não aparece", mais limites de pessoas, celulares, fazendas e
animais) e autoriza fazenda nova ou mudança de identidade de fazenda. O plano
vale por cima dos papéis e só tira. Cliente sem plano segue com tudo liberado.
Registro feito no campo nunca é recusado; o que sai fora do plano é contado em
`core.plan_outside`. No aplicativo o plano só esconde ações que criam registro:
receber, parto, morte e aviso ficam sempre. Migração 028.

### Celular bloqueado e termos (23/12/2026)

- O bloqueio vale para o telefone: o app manda o `ANDROID_ID` (`hardwareId`, canal
  nativo, sem dependência nova) e a migração 033 guarda `hardware_id`,
  `block_note` e `blocked_by`. Bloquear ou liberar alcança as outras instalações
  do mesmo telefone.
- A recusa é `ERR-DEV-001` (com `contact`), inclusive quando o código digitado já
  foi usado. Cada tentativa vira `DEVICE_REFUSED` no livro (uma a cada 10 minutos)
  e acende o aviso `blocked-phone`.
- No site, "li e concordo" fica na entrada. No app, a tela "Antes de começar"
  aparece uma vez por pessoa, depois de entrar (`features/terms/`); quem já
  aceitou em outro aparelho não vê (`GET /v1/me/terms`). O aceite sobe em
  `POST /v1/me/terms`; a API não recusa entrada por falta dele. O texto mora em
  `web/src/lib/terms.ts` e `app/lib/core/terms.dart`; versão `2026-12-23.4`.
- O app só fala quando tocam em "Ouvir". A leitura automática nasce desligada e
  se liga em Ajustes ou na introdução (chave `traceagro.voice.read_screens`).

### Nota fiscal em rascunho (23/12/2026, migração 034)

- Aba `/nota-fiscal` para PROD, TECN e ADMO (AUDI e ADMP leem): lista as notas
  guardadas, ligadas ao embarque, com busca por número, chave, destinatário e data.
- Rascunho salvo (`core.invoice_draft`, rotas `/v1/invoices/*`) com prévia do
  DANFE, preenchido pelo embarque, impressão pelo navegador e resumo em XML, tudo
  marcado "sem validade fiscal".
- O sistema não emite. O rascunho fica fora de `core.document` e nunca conta como
  nota do embarque. Só aceita CNPJ; chave com CPF é recusada.
- Limite conhecido: XML de homologação ou sem protocolo ainda libera a saída; a
  lista marca "XML sem autorização".

### Planilha, exames e documentos (23/12/2026)

- Exames: resultado de várias coletas num só diálogo, um registro por coleta.
- Documentos: a versão nova herda na leitura os vínculos das anteriores
  (`versionsOf`, `api/src/auth/farm-scope.ts`).
- Trazer planilha aceita `.xlsx` e CSV (até 8 MB e 5.000 linhas), escolhe a aba e
  mostra o que entendeu antes de gravar (`web/src/lib/spreadsheet.ts`).
- Dossiê e Blockchain nunca mostram envio simulado como prova.
- A posição mandada num aviso de viagem sai das telas 90 dias após o fim da
  viagem; o registro original e a cópia de segurança não mudam.

### Furos de planos e limites fechados (23/12/2026, migração 040)

- Documento de viagem na estrada entra com plano vencido; "coisa aberta" conta
  falta na chegada e carcaça sem corte (esta, por 90 dias).
- A vaga de celular é marcada na pessoa (`app_user.phone_at`); aparelho
  compartilhado conta cada uma, e quem já entrou não é barrado.
- Registro recusado de área escondida aparece, resumido, para a administração sem
  corte. Dossiê e relatórios seguem plano e papel próprio; a cópia de segurança
  traz os papéis próprios.
- Fazenda desativada recusa registro novo (`PROPERTY_INACTIVE`), menos o que termina
  algo em andamento; pedido de mudança não desativa fazenda.

### Para o produtor (23/12/2026)

- Relatórios: comprovante da brucelose por semestre, com aviso 30 dias antes de
  10/07 e 10/01; o site passou a pedir o lote da vacina.
- Relatórios: prazos do PNIB (2029 para vacinados contra brucelose, 2032 para os
  demais) na lista de quem falta identificar.
- Lotes: data estimada de chegada no peso de venda (`herd.targetWeightKg`), pelo
  ganho medido.
- Folha para o frigorífico (`reports/tables/packer`), por lote ou embarque, com
  idade, carência, quarentena, GTA e documentos.
- Pastos: dias de ocupação e descanso (`GET properties/:id/paddocks/rotation`) e
  UA/ha; gado em viagem não conta no pasto.

### Aplicativo no brete (23/12/2026)

O aplicativo desta seção e da "Pasto e avisos do campo" está no ramo `obra/apk`; a
API e o site já aceitam os registros.

- A pesagem avisa a carência em vermelho, sem bloquear, e diz se o animal
  engordou ou emagreceu contra o último peso.
- A busca de animal também acha pelos 6 últimos algarismos do número oficial; com
  mais de um achado, a pessoa escolhe.
- Atalhos novos: Apartar no brete (peso, sexo ou lote; só grava mudança de pasto
  confirmada), Magro ou gordo (`BODY_SCORE`), Anotar cobertura (`BREEDING`) e
  Prenha ou vazia (`PREGNANCY_CHECK`, só técnico e veterinário).
- A lista da brucelose junta os animais sem brinco numa linha com a quantidade.
- Fica fora: condenação no abate (o app não tem tela de abate).

### Para quem vende o sistema (23/12/2026, migração 036)

- `/v1/platform/*` ganhou implantação, saúde (só contagem), `release`,
  `announcements`, `help-requests` e `clients/:id/billing`. A cobrança é manual:
  avisa antes, não suspende sozinha.
- Cliente: `organization/logo` (sai nos impressos), `announcements`,
  `help-requests` (o acesso de suporte fica ligado ao pedido) e `billing/notice`;
  `GET /devices` diz quem está com o aplicativo antigo (`outdated`).
- O aplicativo informa a versão do `pubspec.yaml`; antes mandava `0.2.0` fixo. Um
  teste trava as duas iguais.

### Pasto e avisos do campo (23/12/2026, migração 037)

- Responder aviso pelo aplicativo funciona sem internet, em fila própria e sem
  duplicar. O autor pode mandar o lugar, só no toque (P3, fora do evento).
- Eventos `PADDOCK_COUNT`, `PADDOCK_ROUND` e `RAIN_READING`, com projeções, página
  "Ronda e chuva" no site e `GET /v1/field/rounds`. A API recusa contagem cujo
  resultado não bate com os números.
- Atalhos novos: Contar o pasto, Ronda do pasto, Anotar chuva, Meu dia e Chamar o
  responsável ([Doc 23](23-ATALHOS-DO-CAMPO.md)).
- O brinco da entrada do site é imagem de um modelo em 3D: `web/art/brinco.py`
  (Blender) gera cabeça e placa em `web/src/assets/`; a placa estica com o formulário.
- Letras da marca vêm dentro do aplicativo; a entrada do motorista cabe em 360×616.

### Revisão do site (23/12/2026, migração 035)

- `REGISTER_ANIMAL` aceita `sellerPartnerId` (opcional, só em comprado, parceiro
  ativo da organização); o histórico do parceiro mostra as compras.
- `POST /v1/registry/drivers/:id/merge` junta motoristas repetidos, sem desfazer: as
  viagens passam para o que fica, e o código antigo segue valendo em evento de
  celular com lista velha.
- Desligar aparelho (`POST /v1/devices/:id/release`,
  `POST /v1/admin/users/:userId/release-phone`) devolve a vaga do plano sem
  suspender a pessoa; ela entra de novo com código.
- "Quem mexeu" guarda antes e depois de fazenda, organização, papel próprio e regra
  do calendário, e a entrada com senha no site (`SITE_ENTERED`). Telefone, e-mail,
  documento, inscrições e posição aparecem só como "mudou".

### Segunda leva (23/12/2026, migrações 041 a 044)

A parte do aplicativo está no ramo `obra/apk`.

- **Cio, desmame e cocho (041):** `HEAT_OBSERVED`, `WEANING` e `SUPPLY_PLACED`. O
  desmame grava só a data, uma vez por animal; pasto e peso usam `PADDOCK_CHANGE` e
  `WEIGHING`. Reprodução lista quem passou da idade (`alerts.weaningMonths`, 8 meses);
  Ronda e chuva mostra o que foi posto no cocho. Desmame errado não se desfaz.
- **Tarefas da equipe (042, `core.task`):** quem cuida cria em "Dia a dia"; o campo
  marca como feito, também sem internet, depois de confirmar. Tarefa é pedido, não
  fato: não é evento nem cria registro. Atrasada vira aviso para quem cria.
- **Foto no aviso (043, `core.notice_photo`):** JPEG até 1,5 MB, uma por aviso, sem
  metadados, fora do evento e em fila própria no aparelho. Vê quem abre o aviso.
- **Comunicado no aplicativo:** cartão no Início; fechar vale no site e no app.
- **Pedidos de ajuda (044):** o menu da plataforma conta, ao vivo, os que esperam
  resposta.
- Motorista, embarque e pasta impressa usam sempre a versão mais nova da guia.
- Trazer planilha aceita Vendedor; só grava com um único parceiro ativo de mesmo nome.
- Pastos sugere o vazio com mais dias de descanso registrado. A regra de brucelose do
  calendário termina ao completar a idade máxima, como a lista do celular. Ronda e
  chuva mostra as outras leituras do dia, sem somar.

## 3. Como rodar

Ver `README.md` (raiz). Resumo: compose (banco 5433) → `api: npm run build &&
cp .env.example .env && npm run dev` → `app: flutter run`. Web de teste:
`flutter build web --release --no-web-resources-cdn` (sem a opção, o app baixa o
motor de desenho do Google ao abrir) + servidor estático em 8347.

## 4. Identidade de laboratório (fixture — substituir no login real)

Semeada na migração 002 e fixa em `app/lib/core/sync/event_envelope.dart`
(`DevIdentity`):

| Entidade | UUID |
|----------|------|
| Org produtora (Fazenda Santa Rita Agropecuária) | `22222222-2222-4222-8222-222222222222` |
| Org fundação | `22222222-2222-4222-8222-000000000001` |
| Usuário João P. | `33333333-3333-4333-8333-333333333333` |
| Usuária Dra. Carla M. (CRMV-GO 8812) | `33333333-3333-4333-8333-000000000002` |
| Propriedade Fazenda Santa Rita | `66666666-6666-4666-8666-666666666666` |
| Dispositivo Field Terminal A1 | `44444444-4444-4444-8444-444444444444` |
| Animais 4127/4088/3950/4201 | `11111111-1111-4111-8111-0000000041XX` |

O login é obrigatório no app e na API: sem token válido, somente configuração e
login são públicos. Organização e ator vêm da sessão; o deviceId continua como
fixture do aparelho até o enrollment de B12. A configuração OIDC/JWKS está
disponível no servidor; PKCE, MFA e PIN offline continuam como evolução de
produção.

## 5. Bugs encontrados e corrigidos (histórico de decisão)

| # | Bug | Causa | Correção | Regressão coberta por |
|---|-----|-------|----------|----------------------|
| 1 | Âncora órfã em SUBMITTED | Worker morria entre submeter e confirmar; busca só pegava PENDING | Repescagem de SUBMITTED com `submitted_at` >30s (idempotente na rede: mesma chave de estado) | e2e "evento aceito é ancorado" |
| 2 | GMD estourava numeric(5,3) | Pesagens no mesmo dia ⇒ denominador fração de dia ⇒ valor absurdo | Regra de domínio: GMD só com ≥1 dia de intervalo (senão mantém anterior); coluna alargada como defesa | e2e "projeção de peso" |
| 3 | ORDER_VIOLATION em série após reabrir o app | Fila em memória zerava a sequência; servidor rejeitava colisões (comportamento correto do servidor) | `GET /v1/devices/:id/sync-state` + `Outbox.adoptServerSequence()` no boot (nunca retrocede) | outbox_test "adota a sequência do servidor" |
| 4 | Histórico fabricado na ficha | Fallback para dados de exemplo quando a API falhava | Mock deletado; `TimelineResult.unreachable`; estados vazios honestos em todas as telas | widget tests + revisão visual |
| 6 | Uma organização embarcava e recebia gado de outra, e alterava embarque alheio | O embarque só conferia se o animal existia; o recebimento movia qualquer animal lido | Embarque exige animal na propriedade de quem envia; excedente na chegada só vira divergência; número de embarque não se repete (`ERR-MOV-006`) | `isolation.e2e.test.js` |
| 7 | Papel não era cobrado na fila do aparelho | A conferência existia só no caminho do site | `EVENT_ROLES` no pipeline, para todos os canais (`ERR-AUTH-403`) | `isolation.e2e.test.js` "a fila do aparelho cobra papel" |
| 8 | Sessão sem aparelho usava o aparelho do seed | Valor padrão no login | Sem aparelho não grava pela fila (`ERR-DEV-001`); app antigo pede para entrar de novo e guarda a fila | `isolation.e2e.test.js` |
| 9 | Dado inválido derrubava a ingestão com 500 e travava a fila | Erro do Postgres subia sem tratamento | Erro permanente de dado vira veredicto `ERR-EVT-DATA` | `isolation.e2e.test.js` "nunca erro 500" |
| 10 | Duas correções simultâneas valiam juntas | Alvo lido sem trava | Correção trava o registro alvo; a segunda recebe `ERR-COR-002` | `isolation.e2e.test.js` "só uma vale" |
| 5 | Leitura abria com "12 lidos agora · Lote Recria 12" | Contador iniciado em 12 e lote escritos no código, mais um selo de envio sem evento por trás (viola AGENTS §2.5.4) | Contador da sessão começa em 0, sem lote nem selo | `widget_test.dart` "leitura começa do zero, sem lote inventado" |

| 11 | Finalidade de embarque em texto livre escapava do bloqueio de abate por carência | A regra R18 comparava com um valor exato e a API aceitava qualquer texto | Lista fechada de finalidades (`ERR-EVT-DATA`) | `isolation.e2e.test.js` |
| 12 | Animal que faltou na chegada ficava em viagem para sempre | Nenhum evento o tirava desse estado | `PROPERTY_ENTRY` pelo site ("Está aqui"), só depois de o embarque fechar | e2e de recebimento com divergência |
| 13 | Animal em carência aparecia como quarentena, e o morto com carência voltava a aparecer na fazenda | O app deduzia quarentena da data de carência | Quarentena vem do campo da API e só vale para animal ativo | `api_client_test.dart` "carência não é quarentena" |
| 14 | Nascimento com peso feito pelo produtor era recusado | A tela pedia um peso que o papel não pode registrar | O passo do peso só aparece para quem pode pesar | `vaccination_birth_test.dart` |
| 15 | O 0 e o apagar ficavam fora da tela, e a lista de resultados empurrava o teclado | Altura fixa das teclas; resultados acima do teclado | Teclado se ajusta à altura e ao tamanho da letra; resultado em espaço reservado | `number_pad_test.dart`, `weighing_test.dart` |
| 16 | Site em branco depois de um build novo com a API no ar | Arquivo novo não registrado na subida caía no `index.html` | `/assets/` lê do disco e responde 404 quando não existe | conferência manual |
| 18 | Celular restaurado de backup repetiria a numeração do antigo e teria registros recusados | Cópia automática do Android ligada por padrão levava fila, sessão e aparelho | `allowBackup=false` e `data_extraction_rules.xml`; celular novo entra com código novo | conferência manual do manifesto |
| 17 | Fazenda em Mato Grosso via hora adiantada e, à noite, o dia seguinte | Fuso de Brasília fixo no site, no painel, nos filtros e no dossiê | O fuso sai da UF da propriedade (`auth/farm-zone.ts`) e chega ao site em `/auth/me` | `farm-zone.test.js`, `web/test/lib.test.ts` |

| 19 | Um registro que o servidor não processa travava a fila inteira do celular | O lote voltava todo para a fila e era reenviado para sempre | Lote recusado com 400, 413, 422 ou 500 é partido até isolar o registro; os outros sobem, e o que depende de um cadastro travado espera junto | `field_rules_test.dart` |
| 20 | Nascimento com mãe respondia 500 e prendia a fila do celular | O vínculo da cria atualizava `core.animal` direto, o que o papel da aplicação não pode | Função `SECURITY DEFINER` estreita só para o vínculo | `operations.e2e.test.js` "nascimento com mãe grava o vínculo" |
| 21 | Senha podia ser tentada sem limite | O login não contava erros | 10 erros por e-mail e endereço em 15 min respondem 429 | `auth.e2e.test.js` |
| 22 | Um registro de um cliente derrubava o relatório de todos | A conta do saldo lia a base inteira e convertia texto do registro em data e id | A conta lê só animais que passaram pela fazenda; data de nascimento e fazenda conferidas na entrada | `isolation.e2e.test.js` "não derruba o relatório do outro" |
| 23 | Gado dado por falta e revendido podia ser tomado por quem o esperava antes; dois embarques simultâneos levavam o mesmo animal | A falta antiga valia para sempre; a conferência era feita antes da transação | Vale só na última viagem e enquanto o animal é de quem embarcou; embarque, chegada e cancelamento travam e conferem de novo | `isolation.e2e.test.js` |
| 24 | O aviso de chip em uso entregava o id do animal de outro cliente, e com ele se abria brinco e situação pela chegada | Mensagem com o id; animal lido a mais entrava completo no embarque | Id só para o dono; o lido a mais de outro cliente sai sem dados; mãe precisa ser da organização | `isolation.e2e.test.js` "o chip em uso não conta" |
| 25 | Quem vendeu seguia lendo o que o dono novo registrava | Um evento antigo dava acesso à ficha inteira | Animal de outro cliente só mostra os registros próprios | `isolation.e2e.test.js` "quem vendeu vê" |
| 26 | Suporte podia gerar credencial de uma pessoa e agir sem a marca | O limite cobria fatos e cópia, não credenciais | `refuseSupport` em senha, e-mail, código e papel ADMO | `platform.e2e.test.js` |
| 27 | `DATA_SECRET=` vazio cifrava com chave vazia | `??` não trata texto vazio | Vazio vale como ausente; curto impede a subida em produção | `totp.test.js` |
| 28 | Planilha ou dossiê recusado respondia 500 | O tipo do arquivo era posto antes da recusa | O tipo vai junto do arquivo | `platform.e2e.test.js` |
| 29 | Encerrar um acesso de suporte alheio ou já fechado respondia que encerrou | A resposta não olhava se alguma linha mudou | `ended` diz o que aconteceu | `platform.e2e.test.js` "um cliente não enxerga" |
| 30 | O aplicativo dizia "A fazenda vê onde você está" sem mandar nenhum ponto | O pedido de posição pela biblioteca do Google Play morria sem erro, e a tela só olhava se o rastreio estava ligado | Pedido direto ao serviço de local do Android; GPS mudo aparece como "Procurando o GPS" e o pedido é refeito quando o app volta à tela | `trip_tracker_test.dart` "GPS mudo não passa por rastreio funcionando" |
| 31 | Sem internet, o aviso de envio aumentava e diminuía sem parar | A cada 8 s a fila ia para "enviando" e voltava, e o cartão mudava de texto e altura | Pergunta se o servidor responde antes de mexer na fila; aviso de uma linha, no pé e de altura fixa | `send_status_test.dart` |
| 32 | O operador podia pôr o app em Gestão ou Técnico | O seletor oferecia todos os modos a todos | Só os modos do papel, e o administrador pode fixar um | `ui_mode_test.dart`, `management.e2e.test.js` |
| 33 | O caminhão aparecia parado em Goiás com o celular mandando posição de Mato Grosso | O filtro de salto impossível só trocava de lugar quando os pontos novos eram mais que os antigos | O caminho é dividido em trechos: três pontos coerentes confirmam o lugar novo; o salto não entra na distância e aparece tracejado | `track.test.js`, `tracking.e2e.test.js` "trecho novo vence o antigo" |
| 34 | A contagem do pasto aceitava "Bateu" com número diferente do cadastro, e a API recusava depois | A pessoa escolhia o resultado à mão | O aparelho compara e mostra "Bateu", "Faltou 2" ou "Sobrou 1" | `field_test.dart` |
| 35 | Contagem, chuva e sacos não mostravam o número digitado | O teclado foi usado sem o visor | `NumberEntry` junta visor e teclado | `field_test.dart` |
| 36 | Em tela de 800 pontos o visor do peso e o "Pronto!" com alerta saíam da tela | Teclado e figura grandes demais para a altura que sobra | O teclado do peso deita; o "certo" encolhe quando há figura | `weighing_test.dart`, `number_pad_test.dart` |
| 37 | Vaca, gota, fêmea e outras figuras saíam tortas para a esquerda | A fonte de figuras dizia margem esquerda zero | Margens corrigidas no arquivo da fonte | `icon_font_test.dart` |
| 38 | Tarja cinza atrás da hora nas telas sem barra de título, e faixa vazia na navegação de baixo | O Android pinta a barra de status quando o app não diz a cor; a navegação somava a margem do topo | Barra de status transparente, com ícones claros ou escuros conforme o fundo | `ui_style_test.dart`, `home_profiles_test.dart` |
| 39 | "Tudo enviado" ocupava lugar fixo no pé de toda tela | Ficava no shell, fora da rolagem | É a última linha da rolagem, com folga para o botão "Ler" | `send_status_test.dart` |
| 40 | Veterinário sem o botão "Ler" | A ação pedia só `field.operate` | Vale também `health.apply`; cadastrar brinco novo continua com quem a API aceita | `home_profiles_test.dart`, `read_test.dart` |
| 41 | Banco criado pela imagem do Postgres não atualizava depois | O initdb roda as migrações sem registrá-las, e `migrate` refazia todas | A imagem registra cada migração aplicada | Conferido com imagem e banco novos |
| 42 | Qualquer site podia chamar a API pelo navegador | CORS sem lista de origens | `CORS_ORIGINS`; em produção, vazio não libera ninguém | `origins.test.js` |
| 43 | A veterinária era saudada como "Dra.." | O primeiro nome era a primeira palavra | Tratamento abreviado leva a palavra seguinte, no app e no site | `first_name_test.dart`, `lib.test.ts` |

**No ar desde 23/12/2026, com dados de demonstração:** API em
`https://api-traceagro.neurelix.com.br` (servidor com Docker e túnel Cloudflare),
site na Vercel (projeto `soberano`, raiz `web/`) e aplicativo 1.2.1 assinado com
chave própria, guardada fora do repositório.

Nenhum bug conhecido em aberto na data de referência. Pontos menores e o que
depende de terceiros estão em `docs/afazeres/`.

## 6. Limitações conhecidas (não são bugs — são backlog)

1. **Persistência provisória da fila** — o `Outbox` restaura pendências via SharedPreferences, mas ainda não tem banco transacional/criptografado. Backlog B11 (Drift+SQLCipher) continua sendo a evolução para o offline de produção.
2. **Assinatura do app em laboratório** — `signature: 'sig-stub-dev'`; a API já
   valida P-256 no modo `EVENT_SIGNATURE_MODE=ecdsa` quando o dispositivo possui
   `public_key`. O enrollment e a assinatura não exportável no Android Keystore
   continuam no backlog B12.
3. **Fabric local de desenvolvimento** — `blockchain/` sobe duas orgs, peers, orderer, CAs, CouchDB e `traceagro-cc` Go no canal `traceagro-main`. O Gateway real foi validado contra essa rede; ainda faltam rede externa de parceiros, governança, CA/segredos de produção e políticas finais da Fase 4.
   O painel unificado `/blockchain/` é ferramenta de laboratório autenticada;
   não substitui um explorador/auditoria de uma rede produtiva.
4. **Sessão em dois modos** — o guard JWT e a sessão de desenvolvimento estão ativos; OIDC/JWKS pode ser habilitado por ambiente. O app ainda precisa do fluxo PKCE nativo e o escopo ABAC amplo continua evolução de produção.
5. **Leitor de chip sem conferência em aparelho** — o app fala com o leitor UHF, mas isso não foi testado num aparelho físico nesta versão (Doc 21 §6). A voz foi conferida num Galaxy S20 FE.
6. **Migração** — `npm run migrate` aplica as que faltam; não há reversão automática. Faça `pg_dump` antes.
7. **Eventos** — os tipos com tela e projeção estão marcados no Doc 05; o que depende de órgão ou parceiro está em `docs/afazeres/`.
   O envio com o aplicativo fechado (Doc 21) é só no Android, e o sistema pode segurá-lo alguns minutos.
8. **Pull incremental não implementado** — app baixa lista completa de animais a cada refresh; cursores do Doc 8 §11 pendentes.
9. **Exportação verificável em primeira versão** — o dossiê JSON/PDF já é gerado
   pela API e exibido na ficha; geração assíncrona, URL temporária, registro
   dedicado de auditoria e compartilhamento nativo ainda são evolução de B9.
