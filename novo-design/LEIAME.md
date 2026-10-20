# Novo design acessível — protótipos HTML

Só visual. **Nenhuma linha do app, da API, dos eventos ou das permissões foi alterada.**

> **Atualização (2026-10-20):** as duas direções viraram estilos do app Flutter —
> Ajustes → "Estilo da tela": Padrão, Cartões grandes (Direção A) e Passo a passo
> (Direção B), gravados por usuário. O que foi implementado e o que ficou de fora
> está em `docs/20-PERFIS-DE-INTERFACE.md` §16. Estes HTMLs seguem como referência.
Objetivo: mostrar como o Soberano/TraceAgro ficaria para usuários leigos, idosos, com
pouca visão, tremor, luva e sol forte.

## Como abrir

Dois cliques em **`index.html`** (funciona offline, sem servidor; fontes e ícones estão na pasta).

- `index.html` — visão geral, decisões que dependem de você e galeria com **todas as telas**
- `principios.html` — regras de acessibilidade, **antes × depois medido no código**, contraste, checklist e roteiro de implementação em Flutter
- `design-system.html` — tokens, temas, tipografia e componentes ao vivo
- `a-cartoes/` — **Direção A** · cartões grandes (76 telas: todas as telas do app + estados vazios, erros, confirmações)
- `b-guiado/` — **Direção B** · passo a passo, uma pergunta por tela (19 telas)

Em cada tela, a **barra preta de testes** troca na hora: cores (claro/escuro/alto contraste),
texto (normal/grande/enorme), **modo luva**, altura (celular/tela inteira) e **medir alvos de toque**
(mostra a largura×altura de cada botão; vermelho < 48px, âmbar < 64px). À direita, as notas
de *o que mudou e por quê*, com a captura do app atual quando existe. Teclado numérico,
escolhas, interruptores e o botão **Ouvir** (voz do navegador) funcionam no protótipo.

## Direções

| | A · Cartões grandes | B · Passo a passo |
|---|---|---|
| Ideia | evolução do app atual (abas, blocos, perfis do Doc 20) | o app conduz; 1 pergunta por tela |
| Navegação | barra inferior com rótulo | sem abas; "Início" + "Voltar/Próximo" fixos |
| Botões | 72–134px | 96–136px |
| Para quem | maioria dos usuários | quem nunca usou app / baixa visão / tremor |

## O que foi decidido (e pode mudar)

1. Fonte do texto: **Atkinson Hyperlegible Next** (feita para baixa visão). Archivo Black fica nos números e no brinco; Spline Sans Mono nos códigos.
2. Paleta mantida (verde-pasto, amarelo-brinco, papel). Textos coloridos escurecidos (≥ 7:1), borda escura no amarelo, âmbar novo para "esperando".
3. Estados de envio em palavras: **Guardado · Enviado · Comprovado** (nada de "pendente de sync", hash, TxID na frente do operador).
4. Telas de campo (ler, pesar) escuras; consulta clara — como pede o AGENTS.md.
5. Confirmações são telas fixas, não toasts.
6. Nada vem pré-preenchido (dose, raça, data) e não há dado fabricado (contador de leitura, "Balança AT-2").

## Sugestões que **não existem** no app hoje (marcadas nas notas)

Botão Ouvir, busca por voz, "Digitar o número do brinco" na leitura, Modo luva, tela "Letra e cores",
dossiê por mensagem, copiar detalhes técnicos, passo "Está certo?" antes de gravar, ler em fila ao vacinar/mover.

## Pendências de backend citadas

- Destino de embarque **por nome** exige contrato de API (Doc 20 · D7). Hoje o app pede UUID.

## Observações

- Nomes, brincos e pesos são **exemplos** (só aqui, nunca no app — AGENTS 2.5.4).
- Para mudar uma tela: edite o fragmento em `_src/<direção>/NN-nome.html` e rode `python3 novo-design/build.py`
  (gera as páginas e a lista `assets/manifest.js`).
- Capturas "como é hoje" vêm de `design-review/` e foram copiadas para `assets/before/`.
- Verificado em Chrome: 95 telas × (normal, texto enorme + luva, texto enorme + alto contraste) sem rolagem horizontal e sem alvo < 56px.
