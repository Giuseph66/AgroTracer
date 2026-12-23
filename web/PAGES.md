# Como escrever uma página do site

- React 18 + TypeScript estrito, react-router-dom 6, TanStack Query 5, lucide-react. Nenhuma dependência nova.
- Leia antes: `src/ui/kit.tsx`, `src/ui/table.tsx`, `src/ui/animal-picker.tsx`, `src/ui/charts.tsx`,
  `src/lib/{api,auth,queries,record,types,format,labels,animals,describe}`, `src/styles.css` e `src/pages/dashboard.tsx` (modelo de tom e estrutura).
- Use as classes de `styles.css` (`card`, `grid-2`, `stats`/`stat`, `filters`, `table-wrap`, `form`, `form-row`, `row`, `stack`, `soft`, `small`, `mono`, `num`). Nada de cor em hex na página: só `var(--…)`.
- Fato de domínio só por `useRecord` (`POST /v1/events/web`). Não existe CRUD de fato. Botão de registro só aparece se `canRecord('TIPO')`; outras ações por `hasRole(...)`/`can(...)`. Página nova diz a `area` dela em `PAGES`: ali dentro `hasRole` já conta só papel que registra naquela área. Para outra área, `sees('AREA')` e `writes('AREA')`.
- Leitura por `Loaded`, que separa carregando / sem conexão / erro. Vazio real usa `Empty` e diz o que fazer. NUNCA dado de exemplo, número inventado ou texto "em breve".
- Números `numeric` chegam como texto: use `number()`/`kg()`; falta de dado é `—`, nunca 0.
- Copy em pt-BR simples, frase curta, botão = verbo + objeto e o mesmo nome do começo ao fim. Sem jargão (payload, sync, evento, endpoint). Códigos técnicos só em mono e pequenos. Sem travessão no meio de frase, sem rótulo em caixa alta.
- Formulário em `Dialog` com `onSubmit`, erro em `<Notice tone="warn">{messageOf(...)}</Notice>` no topo, sucesso com `useToast`.
- Celular: tem que funcionar em 360 px sem rolar de lado, nem dentro da tabela. Até 960 px `DataTable` vira fichas sozinha:
  a primeira coluna é o nome da ficha; `wide` para texto comprido, `minor` para o que só interessa na ficha aberta. Tabela
  escrita à mão precisa de `data-label` em cada `td` e de um `div` em volta do conteúdo.
- Em `Dialog` só o miolo rola; título e botões ficam fixos. Painel que abre sobre a página se confere aberto, em 360 px, com a lista cheia.
- Lista de registros (quem, quando, o quê) usa `table-wrap log`: no celular vira linha curta, sem rótulo em cada campo.
- Alvo de toque com 42 px ou mais e letra de campo com 16 px ou mais no celular (menos que isso o iPhone aproxima a tela).
  O CSS geral já cuida de `btn`, `input` e `select`; não diminua por página.
- Senha sempre por `PasswordInput`, que traz o olho. Pessoa é `Avatar`; `EarTag` é só de bicho.
- Componente exportado com o nome já usado em `src/app.tsx`.
- Busca do alto da tela: toda lista responde a ela. `DataTable` já responde sozinha (coluna cujo texto sai de um componente
  ganha `search`); lista feita à mão usa `usePageSearch` de `src/lib/page-search.tsx`. Não crie outro campo de texto na página
  se ele procuraria a mesma coisa; em `filters` ficam os filtros de escolha e de data.
- Quantidade por página é da `DataTable` (15 a 500, a pessoa escolhe). Só passe `pageSize` quando o tamanho for fixo de verdade.
- Tempo real: o servidor manda só "mudou isto" (assunto e id) e o site busca de novo pela API de sempre. As listas comuns
  já se atualizam sozinhas (`STALE` em `src/lib/live.tsx`): viagens refaz `['shipments']`, `['track']` e `['tracking-live']`.
  Tela com consulta própria liga assim: `useLive('viagem', [['minha-chave']])` ou `useLive('posicao', (id) => …)`.
  Assuntos: `avisos`, `viagem`, `posicao`, `pendencias`, `aparelhos`, `alertas`, `meu`. Não precisa de `refetchInterval`:
  com o canal caído o próprio provedor consulta a cada 30 s. Tabela nova que muda tela ganha gatilho com `core.live`
  (migração 029) e, se for assunto novo, uma linha em `canKnow` (`api/src/live/live.rules.ts`).
