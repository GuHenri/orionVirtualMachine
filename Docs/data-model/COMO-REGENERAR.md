# Como regenerar o Mapa de Dados

A central em `Docs/data-model/` documenta o modelo de dados **como ele existe hoje**. Regenere sempre que uma migration nova entrar (`apps/api/src/database/*-migration.ts`) ou quando um cliente de API externa ou um fluxo de ingestão mudar (`apps/api/src/modules/legal-integrations/`, `deadlines-automation/`, `platform/auth/oab-registry.ts`).

Agentes (Claude Code, Gemini) seguem a skill **`mapa-de-dados`**, que descreve o método completo.

## Uso rápido

```bash
npm run data-model        # schema.sql → Liam ERD → diagramas e origem dos dados
npm run data-model:check  # verificações da diagram-design em cada SVG (requer Python 3)
npm run data-model:serve  # abre em http://127.0.0.1:4173/
```

O Liam ERD não abre via `file://`, por isso a central precisa do servidor local. As demais páginas também abrem direto no navegador.

## O que cada etapa faz

| Script | Faz | Gera |
|---|---|---|
| `data-model:schema` | Sobe um PostgreSQL embutido **descartável** (pasta temporária, porta livre, senha aleatória não gravada), aplica as migrations, roda `pg_dump --schema-only` e apaga tudo. Não toca no banco de dev (`.dev-data/`), no Docker nem no Postgres local. | `schema.sql` (só estrutura, sem dados) |
| `data-model:erd` | `@liam-hq/cli` (versão fixada) lê o `schema.sql`. | `erd/` (diagrama técnico interativo) |
| `data-model:diagrams` | `scripts/data-model/build-docs.mjs` confere o modelo curado contra o `schema.sql` e contra o código (evidências) e gera as páginas. | `index.html`, `conceitual.html`, `origem-dos-dados.html`, `dominios/*.html` |
| `data-model:check` | Aplica `self_check.py` e `verify_geometry.py` da skill `diagram-design` em cada SVG isolado. | nada (só verifica) |

Requisitos: Node 22, dependências instaladas (`npm install`) e `pg_dump` 16 ou mais novo (no PATH, em `PG_DUMP` ou numa instalação padrão do PostgreSQL no Windows). A etapa do Liam baixa o pacote do npm na primeira vez.

## Quando a etapa de diagramas falha

`data-model:diagrams` **falha de propósito** quando o schema mudou e a documentação curada ficou para trás. Ela lista cada divergência e não grava nada. Exemplos:

- `Tabela nova sem domínio: X`: adicione a tabela a um domínio em `scripts/data-model/model.mjs` (`tables`, `entities` e, se fizer sentido, o layout em `entities` do domínio).
- `FK nova não documentada: a(col)->b`: adicione um `fk(...)` às `relationships` do domínio da tabela de origem, com cardinalidade e significado.
- `FK documentada não existe mais`: remova ou ajuste a entrada.
- `Coluna X citada no diagrama não existe mais`: atualize a lista `fields` da entidade.
- `Fluxo X: coluna de destino tabela.coluna não existe`: uma coluna alimentada por API mudou de nome ou saiu; atualize `flows[].mappings`.
- `Evidência não encontrada`: o código que sustentava um relacionamento **inferido**, um mapeamento de API ou um descarte mudou. Confirme se ele ainda existe e atualize `evidence` ou remova a entrada.

O `schema.sql`, o Liam ERD e as tabelas de relacionamento vêm do banco real. O que é curado à mão fica só em `model.mjs`: domínio, nome de negócio, significado, layout e relacionamentos inferidos. Use os termos do `GLOSSARY.md`.

## Regras desta documentação

- Documenta o sistema atual. Não propõe entidades nem mudanças.
- **FK explícita** só entra se existir no `schema.sql`. **Inferido** só entra com um arquivo de evidência no código, conferido a cada geração.
- Não consulta dados, contagens de registros nem métricas. Os números da página inicial são estruturais (tabelas, FKs).
- O `schema.sql` contém só estrutura. Não coloque dumps com dados nesta pasta.
