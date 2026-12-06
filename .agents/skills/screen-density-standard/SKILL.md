---
name: screen-density-standard
description: >-
  Padrão de tela do Orion Jurídico extraído do Mission Control aprovado: cabeçalho compacto, indicadores, grade 60/40, cores semânticas, orçamento de informação e "tudo na primeira dobra" (1366×768, zoom 100%).
  USE ao criar, revisar ou enxugar qualquer página do apps/web (Decisões, Prazos, Laboratório, Cockpit, Decision Workspace) com excesso de informação, cards duplicados, texto explicativo, botões inúteis ou sem ênfase no que importa.
  NÃO USE para backend, migrations, contratos de API ou mudanças de copy sem impacto de layout.
---

# Padrão de Tela (referência: `apps/web/components/mission-control`)

Complementa `page-hierarchy-design` (hierarquia/severidade) e `cognitive-ui-design`. Em conflito de **estrutura e densidade**, esta skill vale. Preserve funcionalidades, dados e regras de negócio: o escopo é apresentação.

## 1. Teste de inclusão: o que fica na tela
Cada elemento precisa responder **sim** a uma pergunta: *ajuda o advogado a decidir ou executar algo agora?* Caso contrário, remova. Remova sempre:
| Remover | Exemplo real removido |
| :--- | :--- |
| Informação **duplicada** em outro bloco | Card "Próximos prazos" repetia as Prioridades; prazos seguem no menu e nos indicadores |
| Texto explicativo/rodapé institucional fixo | "Missões derivadas de publicações… A IA sugere; a decisão é humana" |
| Botão desabilitado / "em breve" | "Abrir cockpit do assunto" |
| Detalhe essencial atrás de "Mais detalhes" | Facts e cobertura DataJud/Jurisprudência ficam sempre visíveis |
| Atalho que repete item de menu | Mantenha só ações sem outro caminho óbvio |
| Lista longa por padrão | 5 linhas + "Mostrar todas" |
| Cabeçalho com eyebrow/descrição | Só título + data/meta |

Guardrails que **não** se removem: avisos de LGPD/sigilo, alerta de prazo, estados de erro/403/vazio explícitos, origem humana vs. IA em artefatos.

## 2. Esqueleto (de cima para baixo)
1. **Cabeçalho compacto:** `h1` à esquerda, data/meta à direita (`PageHeader`). ~28px.
2. **Indicadores:** até **5** cards iguais na mesma linha (`repeat(5, minmax(0,1fr))`), ~56–64px; cada um é link para a tela que resolve o número; cor só quando a contagem > 0.
3. **Grade 60/40** (`minmax(0,3fr) minmax(0,2fr)`, gap 12px; vira 1 coluna ≤ 1100px):
   - Esquerda: o que exige ação (Prioridades) e a fila recente.
   - Direita: detalhe do item selecionado (botão principal **no fim** do card, largura total) e ações rápidas abaixo.
4. **Contexto em largura total no fim** (calendário/linha do tempo).
5. **Sem rodapé de texto.** Sem rolagem interna (`overflow:auto` com altura fixa).

## 3. Orçamento de informação
- **Máx. 5 indicadores · 2 colunas · 1 CTA sólido por card em foco · 3 cards na coluna direita.**
- Lista/fila: **5 linhas** visíveis; colunas só com dado que muda a decisão.
- Linha de lista = **uma linha horizontal** (~40–48px): status | identificador + 1 linha secundária truncada (`title` com texto completo) | data/prazo | ação. Nunca empilhar esses campos na vertical em desktop (`display:flex`, itens `flex:none` exceto o texto).
- Texto secundário: 1 linha, `text-overflow: ellipsis`. Justificativas longas só no item em foco ou no tooltip.
- Novas informações entram **trocando** outra, não somando.

## 4. Cores (tokens `--mc-*` de `packages/design-system`; nunca hex novo por página)
| Papel | Token | Uso |
| :--- | :--- | :--- |
| Fundo da página | `--mc-bg` | Neutro |
| Cartão | `--mc-surface` + borda 1px `--mc-line` | Branco, **sem sombra** pesada, raio 10px |
| Crítico (urgente/vencido) | `--mc-crit`, `-bg`, `-ink` | Único elemento sólido saturado: tag + barra lateral 3px |
| Atenção | `--mc-warn`, `-bg`, `-ink` | Tag suave com borda |
| Neutro / secundário | `--mc-mut`, `--mc-soft`, `--mc-tint` | Sem destaque |
| Ação principal | `--mc-pri` | Um botão sólido por card |
Cor nunca é o único sinal (rótulo + barra); contraste ≥ 4.5:1.

## 5. Tipografia e espaçamento
- Títulos de card **16px**; texto **12–14px**; números de indicador 20px; título da página 22px.
- Card: padding **8–14px**, border 1px; gaps verticais **8px** (6px se altura ≤ 740px); calendário/linhas compactos.
- Compactar **alturas e gaps**, nunca fontes, para caber na tela.

## 6. Critério de aceite: cabe na tela
- 100% de zoom, **sem rolagem vertical em 1366×768** e, quando possível, 1280×720 (`@media (min-width:1101px) and (max-height:740px)` para o último passo de compactação).
- Sem overflow horizontal nas 6 resoluções: 1280×720, 1366×768, 1440×900, 1920×1080, 2560×1440, 3440×1440. Limite `max-width` do conteúdo (~1760px) para telas grandes.
- Validar com o subagente `ui-visual-validator` (`node scripts/visual/capture.mjs --path <rota> --fixtures <nome> --out <dir>`; no Windows, rode via PowerShell: o Git Bash converte `/rota` em caminho). Página nova sem fixture: crie `scripts/visual/fixtures/<nome>.mjs` com dados 100% fictícios.

## 7. Roteiro para enxugar uma página existente
1. Liste todos os elementos; marque cada um com o teste da §1 (decide/executa? duplicado? inútil?).
2. Apague os inúteis e funda os duplicados; recolha só o que for realmente secundário **e** não essencial.
3. Mapeie o que sobrou no esqueleto da §2; defina o 1 foco e o 1 CTA.
4. Aplique cores da §4 e linhas da §3; alinhe tipografia da §5.
5. Atualize os testes que consultavam texto/botão removido (não afrouxe as asserções de segurança/erro).
6. Rode typecheck, Vitest de `apps/web`, validação visual nas 6 resoluções e `npm run skills:check`.

## 8. Checklist
- [ ] Cada elemento passa no teste de inclusão?
- [ ] Algum bloco repete dado de outro?
- [ ] Existe rodapé de texto, botão desabilitado ou "Mais detalhes" para dado essencial?
- [ ] Um único foco e um único botão sólido por card?
- [ ] Linhas da lista horizontais, 5 visíveis, com "Mostrar todas"?
- [ ] Só tokens `--mc-*`; sem sombras pesadas?
- [ ] Cabe em 1366×768 sem rolar, sem overflow nas 6 resoluções?
- [ ] 403/erro/vazio continuam explícitos?
