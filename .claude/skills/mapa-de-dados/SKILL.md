---
name: mapa-de-dados
description: >-
  Engenharia reversa e documentação visual do modelo de dados do Orion Jurídico (Docs/data-model/):
  domínios, tabelas, FKs explícitas vs. relações inferidas, Liam ERD e a origem dos dados vindos de APIs
  externas (DJEN, DataJud, TJDFT) campo a campo até a coluna. Use when a migration changes the schema,
  when an external API client or ingestion flow is added or changed, when someone asks "de onde vem esse
  dado?" or "onde isso é gravado?", or when `npm run data-model` fails.
---

# Mapa de Dados

Mantém a central `Docs/data-model/` fiel ao sistema **como ele existe hoje**. O banco e o código são a fonte de verdade; esta skill só documenta, nunca propõe entidades, colunas ou mudanças de arquitetura.

Peças envolvidas:

| Peça | Papel |
|---|---|
| `scripts/data-model/dump-schema.ts` | Gera `Docs/data-model/schema.sql` num PostgreSQL embutido **descartável** (migrations aplicadas lá, nunca no banco de dev). |
| `@liam-hq/cli` (fixado em `package.json`) | Gera o ERD técnico interativo `Docs/data-model/erd/` a partir do `schema.sql`. |
| `scripts/data-model/model.mjs` | **Único arquivo curado à mão**: domínios, nomes de negócio, relações inferidas, fontes externas e mapeamentos campo → coluna, cada item com evidência. |
| `scripts/data-model/build-docs.mjs` | Valida `model.mjs` contra `schema.sql` e o código, e gera as páginas HTML/SVG. Falha e não grava nada quando há divergência. |
| Skill `identidade-visual-docs` | Cores, tipografia, casca das páginas e revisão por screenshot (`scripts/data-model/theme.mjs`). |
| Skill `diagram-design` | Geometria dos diagramas e verificações (`self_check.py`, `verify_geometry.py`). |

## Guardrails

- **Evidência antes de asserção.** Uma FK só entra se existir no `schema.sql`. Relação inferida, mapeamento de API ou campo descartado só entra com `evidence: { file, pattern }` apontando um trecho que existe no código; o build confere a cada execução.
- **Explícito vs. inferido sempre separado.** Linha contínua/`fk(...)` para FK do banco; linha tracejada/`inferred(...)` para o que só o código garante.
- **Sem dados.** Leia apenas o schema e o código-fonte. Não consulte tabelas, contagens de registros, respostas reais de API nem logs com dados pessoais.
- **Nada sensível na documentação.** Nunca copie OAB, nomes, teor de publicações, tokens ou exemplos reais de resposta para `model.mjs` ou para as páginas; descreva campos pelo nome técnico.
- **Linguagem ubíqua.** Nomes de negócio seguem o `GLOSSARY.md`; identificadores técnicos (tabela, coluna, campo da API) ficam exatamente como no banco/fonte.

## Fluxo A — o schema mudou (migration nova)

1. Rode `npm run data-model`.
   *Concluído quando:* as três etapas terminam e o build imprime `Mapa de dados gerado: …`.
2. Se o build falhar, trate cada linha da lista de divergências editando só `scripts/data-model/model.mjs` (formato em [references/modelo-curado.md](references/modelo-curado.md)):
   - tabela nova → escolha o domínio pelo módulo que a escreve, acrescente em `tables`, `entities` e no layout do domínio;
   - FK nova/removida → `fk("tabela(colunas)->alvo", "N : 1", "significado")` no domínio da tabela de origem;
   - coluna citada que sumiu → ajuste `fields` da entidade e qualquer `mappings[].to` que a use;
   - evidência sumida → releia o código; atualize `evidence` ou remova a entrada se o comportamento deixou de existir.
   *Concluído quando:* `npm run data-model:diagrams` passa sem divergências.
3. Rode `npm run data-model:check`: ele aplica o `self_check.py` e o `verify_geometry.py` da skill `diagram-design` em **cada SVG isolado**. Rodar o `verify_geometry.py` direto numa página com vários diagramas gera falsos positivos, porque ele trata a página como uma tela só.
   *Concluído quando:* o comando imprime `Diagramas OK`. Corrija os achados mudando o layout em `model.mjs` (vão entre colunas, rótulos, portas) e nunca editando o HTML gerado.
4. Abra com `npm run data-model:serve` e confira o diagrama do domínio afetado (renderize e olhe; corrija sobreposições mudando o layout em `model.mjs`).

## Fluxo B — uma integração externa mudou (origem dos dados)

1. Identifique o fluxo: cliente HTTP em `apps/api/src/modules/legal-integrations/*.client.ts` (ou outro adaptador) e quem o chama (`grep` pelo nome da classe em `apps/*/src`).
2. Rastreie cada campo da resposta até a persistência seguindo [references/rastrear-origem.md](references/rastrear-origem.md): normalização → caso de uso/porta → SQL ou função `app_private.*` → coluna.
   *Concluído quando:* todo campo usado tem destino (`mappings[].to = "tabela.coluna"`) ou motivo de descarte (`discarded`), cada um com evidência.
3. Registre no `model.mjs`: em `sources`, o status da fonte e os `fields` que a API devolve (a "tabela da API"); em `flows`, os passos numerados escritos para quem é de fora do time (dizendo por qual dado cada API é consultada), o pipeline com o número de cada nó, um `map` por coluna de destino (passo + transformação curta) e os campos lidos e não gravados.
4. Rode `npm run data-model:diagrams` e `npm run data-model:check`, e olhe os diagramas `API → fluxo` renderizados: linhas que saem de uma linha da API que não é a sua, ou selos amontoados, são defeitos mesmo com as verificações verdes.
   *Concluído quando:* em `origem-dos-dados.html` cada fluxo tem pipeline numerado com lista de passos, cada API com `fields` tem um diagrama por fluxo ligando campos a colunas, e as colunas de destino aparecem marcadas nas páginas de domínio.
5. Se mudou uma regra de decisão (classificação de resposta, sigilo, substituição de resultado, status do prazo), atualize à mão `Docs/data-model/regras-de-tratamento.md`. Ele não é gerado pelo build. Mantenha os números de passo iguais aos do fluxo e use só exemplos fictícios, de preferência os dos testes.
   *Concluído quando:* cada regra do documento confere com o código e com os testes listados na tabela do início dele.

## Fluxo C — pergunta pontual ("de onde vem X?", "onde Y é gravado?")

1. Procure a coluna/campo em `scripts/data-model/model.mjs` (`mappings`, `discarded`, `entities`).
2. Se estiver lá, responda citando a evidência e confira que o trecho ainda existe no arquivo indicado.
3. Se não estiver, rastreie com o Fluxo B e ofereça registrar o resultado no `model.mjs` para a próxima pessoa.

## Encerramento

Antes de dizer que terminou: build sem divergências, `npm run data-model:check` em `Diagramas OK`, e um resumo para o desenvolvedor com o que mudou no modelo, relações ou mapeamentos novos e qualquer ponto em que o código não permitiu concluir (marque como dúvida, nunca como fato).
