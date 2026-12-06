---
name: identidade-visual-docs
description: >-
  Identidade visual das páginas de documentação geradas do Orion Jurídico (Docs/data-model/): cores com significado
  fixo (azul API externa, roxo processamento, verde nossa tabela, cinza tracejado não grava, laranja sigilo/inferido,
  índigo domínio), fonte Inter local, cabeçalho com abas, fluxo ao lado dos passos e revisão por screenshot.
  Use when creating or restyling a page or SVG diagram in Docs/data-model/, when changing scripts/data-model/theme.mjs,
  or when someone says a documentation page looks confusing, faded or unbalanced.
---

# Identidade visual das páginas de documentação

As páginas de `Docs/data-model/` são lidas por quem é de fora do time. A cor dirige a leitura, e o texto tem contraste alto. Tudo sai de `scripts/data-model/theme.mjs` (tokens `T`, `CSS_V2`, `kindStyle`, `FLOW_SCRIPT`); `build-docs.mjs` só monta a marcação. Nunca edite o HTML gerado.

A skill `diagram-design` continua valendo para a **geometria** (linhas ortogonais, portas, pontes, `self_check.py`, `verify_geometry.py`). Esta skill substitui as regras de **cor e tipografia** dela nestas páginas: aqui as cores codificam significado, e não há limite de duas cores de destaque.

## Regras

1. **Cor = significado, sempre o mesmo**, nos diagramas, nas legendas, nos selos e nos cartões. A tabela completa está em [references/tokens.md](references/tokens.md).
   - 🔵 `source` API externa · 🟣 `step` processamento · 🟢 `store` nossa tabela · ⚪ `discard` não grava (borda tracejada) · 🟠 `alert` sigilo, lido e não gravado, relação inferida · 🟦 `domain` domínio (agrupador).
   - Uma cor nova só entra com um significado novo, registrado em `T` e em `tokens.md`.
2. **Tipografia:** Inter servida de `Docs/data-model/assets/fonts/` (`@font-face` no `CSS_V2`), texto corrido em 400–500 na cor `--text`. Fonte monoespaçada só para identificadores técnicos (tabela, coluna, campo da API). Nunca use cinza claro em texto corrido.
3. **Casca única** (`pageV2`): barra superior escura com abas *Início · Visão conceitual · Origem dos dados · Domínios ▾ · Liam ERD*, faixa de título colorida com atalhos (`jump`) para as seções da página, conteúdo em cartões brancos com sombra leve.
4. **Legenda em HTML**, numa `legend-bar` "Como ler" acima dos diagramas, e não em letra miúda dentro do SVG.
5. **Fluxo numerado:** diagrama à esquerda (≈ 2/3 da largura, acompanhando a coluna) e passos à direita, na mesma cor do nó. Pipeline em no máximo 3 colunas; passar o mouse num passo destaca o nó. Cada passo diz por qual dado a API é consultada.
6. **Diagrama ER de domínio com posição fixa:** as tabelas de outros domínios ficam sempre na faixa cinza "Outros domínios" no topo (y 44); as do domínio, nas colunas x 40/380/720 a partir de y 160; ligações com a faixa sobem pela borda de cima. Cada coluna leva a marca de **quem vê** (`T.vis`).
7. **Ciclo de vida** na própria página do domínio, no mesmo formato do fluxo numerado: estado verde, espera laranja, final cinza sólido, nunca usado tracejado.
8. **Diagramas densos** (ER, mapeamento campo → coluna) têm largura fixa e ficam centralizados; os de fluxo acompanham a coluna (`max-width` = largura do viewBox).
9. **Sem rede:** nada de CDN ou Google Fonts. A página abre offline pelo `npm run data-model:serve`.

## Fluxo de trabalho

1. Mude tokens e CSS só em `theme.mjs`, e a marcação em `build-docs.mjs` usando `pageV2`, `kindStyle(k)` e as classes da [referência](references/tokens.md).
2. Rode `npm run data-model:diagrams` e `npm run data-model:check`.
   *Concluído quando:* o build imprime `Mapa de dados gerado` e o check imprime `Diagramas OK`.
3. **Olhe a página renderizada.** Verificação verde não garante equilíbrio visual. Com o servidor no ar (`npm run data-model:serve`), tire screenshots em 1440px, 1280px e 390px com o Edge ou Chrome headless:
   ```sh
   msedge --headless=new --hide-scrollbars --window-size=1440,1800 --virtual-time-budget=3000 --screenshot=shot.png http://127.0.0.1:4173/<pagina>.html
   ```
   Para capturar o meio de uma página longa, abra num arquivo temporário um `<iframe>` da página com `margin-top` negativo. O `#ancora` da URL não funciona no headless por causa da rolagem suave. Se o `@font-face` não carregar, a página foi aberta via `file://`; use o servidor.
   *Concluído quando:* nada aparece cortado, sobreposto, com texto apagado ou desalinhado no cabeçalho, e diagrama e texto ao lado têm alturas parecidas.

## Encerramento

Diga o que mudou em cada página, quais larguras foram conferidas por screenshot e o que não foi verificado (por exemplo, interações de mouse que o headless não simula).
