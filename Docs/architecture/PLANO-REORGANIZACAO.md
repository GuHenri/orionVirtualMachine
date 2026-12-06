# Plano de limpeza e reorganização do repositório

- **Data da varredura:** 2026-12-05, `main` em `d85932c`
- **Status:** executado em parte em 2026-12-05 (ver "Execução"). As seções 1 a 7 descrevem o retrato anterior à execução.

## Execução (2026-12-05)

| Item | Situação |
| :-- | :-- |
| Fase 1 | feito: 5 worktrees e 14 branches locais removidas; builds apagados. Dados locais das worktrees e `tmp-validacao/` movidos para `../worktrees/_preservado/` |
| Fase 2 (P1, P2, P3, P11) | feito |
| P9 (`database/migrations/`) | feito, sem alterar SQL nem IDs |
| Fase 3 (mover documentação) | não feito: `entregas/`, `sprints/` e `Docs/` podem estar citados em entregas já enviadas |
| Fase 4 (`docker/`) | não feito: ganho só estético, e muda a montagem do `docker-compose` dos colegas |
| P10 (`components/shell/`) | não feito: a casca depende do CSS e dos tipos do Mission Control; separar pode mudar o visual |
| P7 (`packages/collection`) e P8 (módulos NestJS) | não feito: redesenho de fronteiras e de injeção de dependência; cada um pede Issue própria |

Portões após a execução: `skills:check`, `proposta:check`, `audit:evidence:check`, `typecheck`, `lint`, `test` (1.037 aprovados, mesma contagem de antes), `build`, `secret-scan` e `secret-scan:test` passaram. A imagem de demonstração não foi construída (Docker parado).

**Defeito anterior encontrado:** `npm run data-model:diagrams` já falha em `d85932c` (3 evidências de código não encontradas; no checkout Windows com CRLF, 68 divergências). Os caminhos das migrations em `Docs/data-model/` foram atualizados à mão.

## 1. Retrato atual

- 1.445 arquivos versionados. Nenhum arquivo não rastreado fora do `.gitignore` (medido antes de criar este plano). Nenhum diretório vazio fora de dependências e builds.
- `.agents/` e `.claude/` somam 783 arquivos (54% do total, 12,2 MB). É espelho intencional, validado por `skills:check`.
- Única modificação local: `apps/web/next-env.d.ts`, alterado pelo servidor de desenvolvimento.

### Ignorados no disco

| Caminho | Tamanho | O que é | Ação proposta |
| :-- | --: | :-- | :-- |
| `../worktrees/` (5, fora do repo) | 2,5 GB | branches já contidas em `origin/main` | remover |
| `node_modules/` | 568 MB | dependências | manter |
| `apps/web/.next` e `.next-dev` | 215 MB | build e cache | apagar quando quiser; regeneram |
| `.dev-data/` | 66 MB | banco e segredos do `npm run dev` | manter (zerar só com `npm run dev:reset`) |
| `evidencias/` | 12,7 MB | dados reais de partes e advogados (LGPD) | decisão do responsável: reter fora do repo ou eliminar |
| `design-reference/*.zip` | 2,6 MB | exportação que, segundo o `.gitignore`, carrega cópia do repo com dados reais | eliminar ou mover para fora, após decisão |
| `apps/api/tmp-validacao/` | 0,1 MB | 22 scripts descartáveis | revisar e apagar |
| `mobile/android/{.gradle,build,app/build}` | < 1 MB | build Gradle | apagar quando quiser |
| `.env.local`, `.claude/settings.local.json` | - | configuração local | manter |

`apps/api/tmp-validacao/` só é ignorado por `.git/info/exclude`, que existe apenas nesta máquina.

### Git

- 14 branches locais além da `main`, todas contidas em `origin/main`. As remotas listadas por `git branch -r --merged origin/main` também.
- 3 worktrees sujos (`decision-support-auth`, `integracao-monitoramento`, `preview-analise-gemini`), cada um só com `next-env.d.ts`.
- 3 stashes. `stash@{0}` toca 19 arquivos; comparar antes de descartar, pois não foi confirmado que todo o conteúdo entrou na `main`.

## 2. Problemas encontrados

| # | Problema | Evidência |
| :-- | :-- | :-- |
| P1 | `apps/web/next-env.d.ts` versionado muda a cada `dev` | sujo na raiz e em 3 worktrees |
| P2 | `apps/web/locales/{pt,en}.json` sem uso | nenhuma referência em `apps/` ou `packages/`; sem alteração desde 2026-08-26 |
| P3 | Regra apontava para `docs/decisoes/`, que não existe (corrigido: `Docs/architecture/decision-log.md`) | `.claude/rules/03-engineering-discipline.md` (corrigir na fonte, `.agents/`) |
| P4 | Documentação espalhada | `Docs/`, `sprints/`, `entregas/`; redirecionamentos e `institutional/decisoes/` removidos (decisões ficam em `architecture/adr/` e `decision-log.md`) |
| P5 | Relatórios pontuais antigos misturados com governança viva | `Docs/governance/generated/` e `*-delivery-report.md`, `Docs/reports/*.docx`; nenhum código os lê |
| P6 | Build gerado versionado | `Docs/data-model/erd/` (JS de 2,3 MB; PNG e favicon duplicados) |
| P7 | `worker` importa código interno da `api` | `apps/worker/src/collection.ts` e `outbox.ts`; contraria a separação entre apps |
| P8 | API sem módulos NestJS por funcionalidade | só `app.module.ts` e `skeletons.module.ts`; este ainda lista `search` e `notifications`, já implementados |
| P9 | 14 migrations, índice e migrator soltos junto de pool, CLI e provisionamento | `apps/api/src/database/` |
| P10 | Casca global da web dentro de uma funcionalidade | `AppShell`, `Sidebar`, `icons` em `components/mission-control/` |
| P11 | `.gitignore` com entradas herdadas e lacunas | `frontend/.env.e2e.local` sem pasta; falta `tmp-validacao/`; `design-reference/` só ignora `.zip` |

## 3. O que já segue o padrão e deve ficar

- Monorepo npm workspaces com `apps/*` e `packages/*`.
- Next.js App Router (`app/`, `components/`, `lib/`).
- Android no layout Gradle padrão (`mobile/android/app/src/main/java`).
- Testes unitários ao lado do código e integração em `test/`.
- Arquivos de raiz exigidos por ferramentas: `render.yaml`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `skills-lock.json`.
- `.agents/` e `.claude/`: não deduplicar à mão.
- `Docs/audits/codex/`: imutável. Por isso o plano **não** renomeia `Docs/` para `docs/`.
- `landing/`: publicada como Static Site no Render; mover exige mudar a configuração no painel.

## 4. Estrutura alvo

```text
apps/
  api/src/
    main.ts  app.module.ts
    common/http/                 (hoje src/http)
    database/
      migrations/                (SQL; IDs e conteúdo inalterados)
      migrator.ts  pool.ts  cli.ts  provision-*.ts
    modules/<funcionalidade>/    <nome>.module.ts, controller, service, schemas
  web/
    app/  lib/
    components/shell/            AppShell, Sidebar, icons, tema
    components/<funcionalidade>/
  worker/
packages/
  collection/                    novo: coleta e clientes DJEN/DataJud usados por api e worker
  config contracts design-system domain observability security testing
mobile/android/
landing/
deploy/
  postgres/init-roles.sh         (hoje docker/postgres)
scripts/{dev,data-model,dashboard,governance,github,visual}/
Docs/
  README.md                      índice
  architecture/  (inclui ARQUITETURA.md e adr/)
  domain/  data-model/
  testes/        (TESTES.md, relatórios, qase/)
  dashboard/     (DASHBOARD.md, dados/)
  prints/
  academico/     (institutional/, marketing/, entregas/, sprints/)
  governance/    (patterns/, historico/)
  audits/        intocado
```

## 5. Fases

Cada fase de 2 em diante é uma Issue e um PR próprios.

### Fase 1: limpeza local (sem commit)

1. Em cada worktree sujo, `git -C <worktree> restore apps/web/next-env.d.ts` (exige autorização, pela regra de Git); depois `git worktree remove <worktree>`.
2. `git branch -d <branch>` nas branches mescladas. Se `-d` recusar (pode ocorrer em `preview/analise-gemini`), parar e conferir; `-D` é proibido.
3. Apagar `tmp-validacao/`, `.next`, `.next-dev` e builds do Android.
4. Revisar os stashes um a um.
5. Branches remotas: combinar com Ígor e João Gabriel antes de apagar.

Ganho: cerca de 2,7 GB.

### Fase 2: higiene (risco baixo)

- P1: tirar `next-env.d.ts` do índice, ignorar, e garantir a geração antes do typecheck (`next typegen`; confirmar suporte na versão instalada).
- P2: remover `apps/web/locales/`.
- P3: corrigir o caminho em `.agents/` e rodar `npm run skills:sync`.
- P11: ajustar `.gitignore` (`tmp-validacao/`, `design-reference/`, remover `frontend/...`).

### Fase 3: documentação (risco médio: links)

- Mover conforme a estrutura alvo, com `git mv`.
- Remover os redirecionamentos de `institutional/`; avaliar `COPIAR-PARA-NUVEM.md` (roteiro pontual, sem referências).
- Atualizar `README.md`, `AGENTS.md`, `.dockerignore`, `.gitattributes`, `extract-proposta-docx.cjs` e `ROADMAP.md`.
- Manter no lugar `Docs/domain/` e `Docs/architecture/MODULE-BOUNDARIES.json` (citados por código, testes e regras).
- P6: decidir entre manter o ERD versionado (abre sem build) ou ignorar `erd/assets/` e gerar com `npm run data-model:erd`.
- Conferir se os `.docx` de `institutional/` (em especial o termo de anuência) podem ficar no repositório.

### Fase 4: raiz

- `docker/postgres/` para `deploy/postgres/`; atualizar `docker-compose.yml` e `deploy/`.
- Avaliar se `scripts/setup-agents.ps1` e `.sh` ainda são necessários além de `sync-agent-skills.cjs`. O `.ps1` é o validador para máquinas sem Node.

### Fase 5: código (um PR por item, nesta ordem)

1. P10: criar `components/shell/` (12 arquivos da web importam esses itens).
2. P9: criar `database/migrations/`, sem mudar IDs nem SQL; testar em banco novo e em banco existente.
3. P7: criar `packages/collection` e mover o que o worker importa; atualizar `MODULE-BOUNDARIES.json`.
4. P8: um `*.module.ts` por funcionalidade e remover de `skeletons.module.ts` o que já existe. Os testes `*.architecture.test.ts` leem `app.module.ts` e caminhos de módulos: precisam ser ajustados sem perder a garantia que verificam.

## 6. Portão de cada PR

`npm run typecheck`, `lint`, `test`, `build`, `secret-scan`, `skills:check`, `proposta:check`, `audit:evidence:check`; nas fases 3 a 5, também o workflow `demo-smoke` (constrói a imagem).

Linha de base em 2026-12-05: `secret-scan`, `skills:check`, `proposta:check` e `audit:evidence:check` passaram. `typecheck`, `lint`, `test` e `build` **não** foram executados nesta varredura.

## 7. Limites da varredura

- Arquivos sem uso: verificados apenas por importação em TS/JS e por referências a pastas. Dependências npm, classes CSS e exports não usados não foram analisados.
- Conteúdo de `.env.local`, `evidencias/`, do zip e dos `.docx` não foi aberto.
