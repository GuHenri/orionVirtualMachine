---
name: page-hierarchy-design
description: >-
  Receita para organizar páginas do apps/web com hierarquia visual: um foco dominante, severidade por cor semântica e menos caixas/texto.
  USE ao criar ou revisar páginas/painéis (Mission Control, Cockpit, Decision Workspace, Prazos) que estejam poluídos, com muitas boxes ou sem destaque no que é urgente.
  NÃO USE para lógica de backend, migrations ou ajustes de copy sem impacto de layout.
---

# Hierarquia de Página (`apps/web`)

Origem: reorganização da página principal (Mission Control) — 4 boxes com texto demais e o "Urgente" em laranja fraco.
Complementa `cognitive-ui-design` (Progressive Disclosure, 1 CTA dominante).

## 1. Orçamento da página
- **1 foco, 1 CTA dominante.** Só um elemento por tela pode ser sólido/saturado: o item mais crítico.
- **Máx. 3 boxes por tela.** Mais que isso: funda, recolha em `<details>` ou mova para outra rota.
- **Máx. 3 números no resumo.** O resto vira texto muted em linha (sem chip, sem caixa).
- **Texto:** 1 linha por item secundário (`-webkit-line-clamp: 1`); motivos/justificativas só no item em foco.

## 2. Ordem de leitura (de cima para baixo)
1. Título + filtro (compacto).
2. **Foco:** o que exige ação agora (item em destaque + secundários compactos).
3. Trabalho corrente (fila/lista + detalhe).
4. Contexto (calendário, notas de rodapé): discreto ou recolhido.

## 3. Cor de severidade (tokens `--mc-*` em `packages/design-system`)
| Nível | Tokens | Aparência |
| :--- | :--- | :--- |
| Crítico (urgente, vencido) | `--mc-crit`, `--mc-crit-bg`, `--mc-crit-ink` | Tag **sólida** + barra lateral 4px + fundo claro no item em foco |
| Atenção (alta) | `--mc-warn`, `--mc-warn-bg`, `--mc-warn-ink` | Tag suave com borda; sem preenchimento sólido |
| Neutro (média/baixa) | `--mc-tint`, `--mc-soft`, `--mc-mut` | Sem destaque |

Regras: nunca laranja claro sobre fundo bege para urgência; cor nunca é o único sinal (rótulo textual + barra); contraste ≥ 4.5:1; não invente cor por página, reutilize os tokens.

## 4. Checklist de revisão
- [ ] Dá para dizer em 3 s qual é o item mais urgente?
- [ ] Existe um único botão sólido por seção em foco?
- [ ] Algum chip/box pode virar texto em linha?
- [ ] Estados vazios/erro/403 continuam explícitos (nunca lista vazia no lugar de 403)?
- [ ] Textos e `aria-label` que os testes consultam foram preservados?
- [ ] Rodou typecheck, Vitest de `apps/web` e `npm run skills:check`?

## 5. Esqueleto de página de painel (Mission Control, aplicado em `apps/web/components/mission-control`)
1. **Cabeçalho:** eyebrow + título + descrição curta (`PageHeader description`) e data/meta à direita (`actions`). Sem filtros aqui.
2. **Indicadores:** linha de cards (`IndicadoresDoEscritorio`), cada um um link para a tela que resolve o número; cor só quando a contagem é > 0.
3. **Duas colunas 70/30** (`.layout` = `7fr/3fr`, empilha ≤ 1100px): principal = foco + tabela; lateral = detalhe do selecionado + resumo (prazos) + ações rápidas.
4. **Contexto em largura total** abaixo (calendário).
5. **Filtros junto da listagem** (`toolbar` do componente de lista), nunca duplicados no cabeçalho.
6. **Sem rolagem interna:** limite de linhas + "Mostrar todas (N)" em vez de `overflow: auto` com altura fixa.
7. **Padrão de cartão:** classe `.card`/`.cardHead`/`.cardTitle`/`.cardLink` (borda 1px `--mc-line`, sombra `--mc-sh1`).
8. **Dados:** imagem de referência orienta só a organização; nada de dado fictício; atalhos só para rotas existentes; busca compartilhada via hook (`useCarteira`) em vez de fetch duplicado.
