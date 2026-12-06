# Tokens e classes (fonte: `scripts/data-model/theme.mjs`)

## Cores com significado

| Token `T.*` / variável CSS | Cor (`c` · `bg` · `bd`) | Significa | Onde aparece |
|---|---|---|---|
| `source` / `--source` | `#1d4ed8` · `#eff6ff` · `#93c5fd` | API externa | nós de fonte, tabela da API, cartão de fonte |
| `step` / `--step` | `#6d28d9` · `#f5f3ff` · `#c4b5fd` | processamento | nós de processamento, selo "roda no worker/API" |
| `store` / `--store` | `#047857` · `#ecfdf5` · `#6ee7b7` | nossa tabela | nós de banco, tabelas de destino, entidades ER; status PRODUÇÃO |
| `discard` / `--discard` | `#475569` · `#f8fafc` · `#94a3b8` | não grava / outro domínio | borda **tracejada** sempre |
| `alert` / `--alert` | `#c2410c` · `#fff7ed` · `#fdba74` | sigilo, lido e não gravado, relação **inferida** | texto riscado, linha tracejada laranja, selo "Inferido" |
| `domain` / `--domain` | `#4338ca` · `#eef2ff` · `#a5b4fc` | domínio (agrupador de tabelas) | mapa global, relações entre domínios, cartões de domínio |
| `final` / `--final` | `#334155` · `#f1f5f9` · `#94a3b8` | estado final de um ciclo de vida | borda **sólida** (tracejado continua sendo "não grava / nunca usado") |

### Quem vê a coluna (`T.vis`)

| Marca | Cor | Significa |
|---|---|---|
| círculo cheio | `#0e7490` (ciano) | o usuário do escritório vê (conforme o perfil) |
| anel | `#0e7490` | vê só uma máscara (ex.: número do processo, `••` + final da OAB) |
| círculo cheio | `#a21caf` (fúcsia) | só o revisor da plataforma vê |
| anel cortado | `#94a3b8` | nunca sai da API |
| sem marca | — | não rastreado (nunca afirme "não vê" sem evidência) |

Neutros: `ink #0f172a` (títulos), `text #1e293b` (texto corrido), `muted #475569`, `subtle #64748b` (rótulos e linhas), `border #e2e8f0`, `bg #f6f7fb`, fundo de diagrama `CANVAS #fbfcfe`, marca `brand #4338ca`.

Destaque (`focal`): a mesma cor do tipo, com borda de 2px. Não existe uma cor separada para "importante".

## Linhas nos diagramas

| Linha | Estilo |
|---|---|
| dado segue / FK explícita | contínua, `T.wire`, 1.5–2px |
| consulta ou junção (fluxo) | tracejada `5,4`, `T.wire` |
| transição de estado que o banco garante (gatilho ou função `app_private`) | contínua, `T.wire` |
| transição que só o código TypeScript decide | tracejada `5,4`, `T.alert.c` |
| relação inferida (ER) | tracejada `5,4`, `T.alert.c` |

## Tipografia

- Interface: `UI` = Inter (variável, 100–900) → Segoe UI → system-ui.
- Código: `CODE` = ui-monospace → Cascadia Mono → Consolas. O nome tem que conter "monospace": o `self_check.py` usa isso para medir texto.
- Tamanhos no SVG de fluxo: tag 11, título 17, subtítulo 13 (o SVG reduz um pouco ao acompanhar a coluna). ER e mapeamento: 10–11.5 em código, 13–15 nos títulos.

## Classes da casca (`CSS_V2`)

| Classe | Uso |
|---|---|
| `.topbar .tabs .menu` | cabeçalho; `aria-current` marca a aba atual |
| `.hero .eyebrow .lead .jump` | faixa de título e atalhos da página |
| `.section .section-head .section-intro` | seção com título h2 |
| `.legend-bar .lg .sw .ln .dot` | legenda "Como ler" |
| `.panel` | cartão branco que envolve diagrama ou tabela |
| `.flow .flow-body ol.steps` | fluxo numerado (diagrama + passos) |
| `.api-card` | diagrama API → nossas tabelas |
| `.cards .card` (`kindStyle(k)` dá a cor da borda) | grade de cartões navegáveis |
| `.stats .stat` | contadores estruturais (domínios, tabelas, FKs), nunca contagem de registros |
| `.pill` / `.tag` / `.tag.inf` | selos de status, tipo de relação |
| `.note` | observação de rodapé da seção |

`kindStyle(k)` gera `style="--k:…;--k-bg:…;--k-bd:…"` para qualquer tipo acima. Os componentes leem `var(--k)`.
