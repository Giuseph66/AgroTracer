# Como escrever uma página do site

- React 18 + TypeScript estrito, react-router-dom 6, TanStack Query 5, lucide-react. Nenhuma dependência nova.
- Leia antes: `src/ui/kit.tsx`, `src/ui/table.tsx`, `src/ui/animal-picker.tsx`, `src/ui/charts.tsx`,
  `src/lib/{api,auth,queries,record,types,format,labels,animals,describe}`, `src/styles.css` e `src/pages/dashboard.tsx` (modelo de tom e estrutura).
- Use as classes de `styles.css` (`card`, `grid-2`, `stats`/`stat`, `filters`, `table-wrap`, `form`, `form-row`, `row`, `stack`, `soft`, `small`, `mono`, `num`). Nada de cor em hex na página: só `var(--…)`.
- Fato de domínio só por `useRecord` (`POST /v1/events/web`). Não existe CRUD de fato. Botão de registro só aparece se `canRecord('TIPO')`; outras ações por `hasRole(...)`/`can(...)`.
- Leitura por `Loaded`, que separa carregando / sem conexão / erro. Vazio real usa `Empty` e diz o que fazer. NUNCA dado de exemplo, número inventado ou texto "em breve".
- Números `numeric` chegam como texto: use `number()`/`kg()`; falta de dado é `—`, nunca 0.
- Copy em pt-BR simples, frase curta, botão = verbo + objeto e o mesmo nome do começo ao fim. Sem jargão (payload, sync, evento, endpoint). Códigos técnicos só em mono e pequenos. Sem travessão no meio de frase, sem rótulo em caixa alta.
- Formulário em `Dialog` com `onSubmit`, erro em `<Notice tone="warn">{messageOf(...)}</Notice>` no topo, sucesso com `useToast`.
- Tem que funcionar em 390 px de largura sem rolagem lateral da página (tabela rola dentro de `table-wrap`).
- Componente exportado com o nome já usado em `src/app.tsx`.
