# Orion Jurídico / Juriscope — Diretrizes para Agentes de IA

Este repositório define a arquitetura **Dual-Provider** (`Google Antigravity / Gemini` + `Claude Code`) para o desenvolvimento do **Orion Jurídico / Juriscope** (Projeto Integrador CEUB).

---

## 1. Visão Geral & Ponteiros de Contexto Obrigatórios (*Context Pointers*)

- **Domínio:** Legal Tech / Plataforma Jurídica Cognitiva (TJDFT / PJe / DJEN / DataJud).
- **Superfícies Cognitivas (EAP):** *Legal Mission Control* (`1.5.4`), *Client & Matter Cockpit* (`1.5.5`) e *Legal Decision Workspace* (`1.5.6`).
- **Stack Real do Monorepo:** `apps/api` (NestJS + PostgreSQL 16 via `pg` parametrizado, **sem TypeORM**), `apps/web` (Next.js/React), `apps/worker` (Outbox assíncrono), `mobile/android`, e `packages/*` (`domain`, `contracts`, `security`, `design-system`, `observability`, `config`, `testing`).
- **Equipe Distribuída:** Gustavo Henrique (`GuHenri`), Ígor Rocha (`igorr0cha`) e João Gabriel Assunção de Labio (`joaodelabio`).

Antes de propor designs, nomear símbolos ou alterar código, consulte:
- **[`GLOSSARY.md`](./GLOSSARY.md):** Linguagem Ubíqua oficial (`AvailabilityDate` D0 → `PublicationDate` D1 → `DeadlineStartDate` D2 → `FatalDeadline`).
- **[`Docs/domain/business-invariants.json`](./Docs/domain/business-invariants.json) e [`Docs/architecture/MODULE-BOUNDARIES.json`](./Docs/architecture/MODULE-BOUNDARIES.json):** Invariantes de negócio e fronteiras entre módulos.
- **[`Docs/architecture/adr/`](./Docs/architecture/adr/) e [`Docs/architecture/decision-log.md`](./Docs/architecture/decision-log.md):** Registros de Decisão Arquitetural.
- **[`Docs/institutional/reunioes/ATA_REQUISITOS_JURISCOPE.md`](./Docs/institutional/reunioes/ATA_REQUISITOS_JURISCOPE.md):** Requisitos `RF01`–`RF10` e `RNF01`–`RNF07`.
- **GitHub & Board Oficial:** `CAMPUSCEUB/orionJuridico` e [`CAMPUSCEUB/projects/125/views/2`](https://github.com/orgs/CAMPUSCEUB/projects/125/views/2).

---

## 2. Arquitetura Dual-Provider (`.agents/` Canônico ↔ `.claude/` Sincronizado)

Toda customização nasce em `.agents/` com **texto agnóstico de ferramentas** e é sincronizada/transpilada para `.claude/`:

```text
orionJuridico/
├── AGENTS.md                        # Guia raiz único (CLAUDE.md e GEMINI.md apontam para ele)
├── .agents/                         # FONTE CANÔNICA ÚNICA (Nativa no Antigravity / Gemini)
│   ├── rules/                       # 4 Guardrails sempre ativos (trigger: always_on)
│   ├── agents/                      # 6 Subagentes especialistas em contexto isolado
│   └── skills/                      # 16 Skills procedurais sob demanda (USE / NÃO USE)
├── .claude/                         # ESPELHO SINCRONIZADO PARA CLAUDE CODE
│   ├── settings.json                # Allowlist segura (board sync, testes e git read-only)
│   ├── rules/                       # Cópia sincronizada de .agents/rules/
│   ├── skills/                      # Cópia sincronizada de .agents/skills/
│   └── agents/                      # Frontmatter transpilado (.agents/agents -> haiku/opus + Read,Grep,Glob[,Bash])
└── scripts/
    ├── setup-agents.ps1             # Sync/validação Windows (PowerShell 5.1 puro, sem exigir Node)
    ├── setup-agents.sh              # Sync/validação Linux / macOS / WSL
    ├── github/project-sync.{ps1,mjs}# Automação do GitHub Project #125 e Issues
    └── governance/sync-agent-skills.cjs # Gate oficial no CI (npm run skills:sync / skills:check)
```

> **Setup e Manutenção:** Após editar qualquer arquivo em `.agents/` ou clonar em novo PC, rode `./scripts/setup-agents.ps1` (Windows), `./scripts/setup-agents.sh` (Unix) ou `npm run skills:sync` (Node 22).

---

## 3. Rules Sempre Ativas (`.agents/rules/`)

1. **`01-git-workflow.md`:** Proibição de comandos destrutivos, branches CEUB (`feature/<N>-<slug>`), Conventional Commits, imutabilidade append-only de `Docs/audits/codex/` e autonomia do board `#125`.
2. **`02-security-and-privacy.md`:** Zero segredos (`secret-scan`), RLS multi-tenant via `SET LOCAL app.tenant_id` (`EAP 1.5.2`), `audit_events` imutável (`EAP 1.5.8`), trava humana na **Tomada de Ciência (`RF06`)**, **Segredo de Justiça (`RF09`)** e proteção contra *Prompt Injection* (`OWASP LLM01/LLM05`).
3. **`03-engineering-discipline.md`:** Evidência fresca antes de asserção (`SKIP ≠ PASS`), stack real NestJS/`pg`/Next.js, *Deep Modules* e testes nas **Costuras (`Seams`)**.
4. **`04-agent-team-routing.md`:** Proteção da *Smart Zone* (≤ 150k tokens) e *Prompt Cache*, roteamento de modelos/effort e delegação aos 6 subagentes.

---

## 4. Roteamento de Modelos, Effort & Esquadrão de Subagentes

| Tier | Claude Code | Antigravity / Gemini | Effort | Subagentes / Uso Principal |
| :--- | :--- | :--- | :---: | :--- |
| **Tier 1 (Leve)** | `Haiku 5.5` (`haiku`) | `Gemini 3.8 Flash` (`flash`) | `low`/`medium` | `codebase-explorer`, `db-postgres-inspector`, `git-conflict-auditor`, `qa-verifier`, `github-board-manager`. |
| **Tier 2 (Rotina)** | `Sonnet 5.5` (`sonnet`) | `Gemini 4 Hydrogen` | `medium`→`high` | Sessão principal: TDD, APIs NestJS/`pg`, UI `apps/web`, refactors Nível 1–2. Subir `effort` antes de trocar modelo para preservar cache. |
| **Tier 3 (Arquiteto)** | `Opus 5.5` (`opus`) | `Orchestrator (Argon)` (`pro`) | `medium`/`high` | Planejamento Nível 3, modelagem CPC e subagente `adversarial-reviewer` (pré-código / diffs críticos). |
| **Tier 4 (Reserva)** | `Fable 5.2` *(credits)* | `Argon` + `/boost` | `high` | Apenas após atingir a Regra dos 3 Erros no debug ou race conditions críticas de RLS/Outbox. |

### Esquadrão Oficial (`.agents/agents/` ↔ `.claude/agents/`)
- `codebase-explorer` *(Read-Only, Tier 1)*: mapeia arquivos, rotas e contratos retornando ≤ 40 linhas com `arquivo#linha`.
- `db-postgres-inspector` *(Read-Only, Tier 1)*: audita migrations, políticas RLS, outbox e `audit_events`.
- `git-conflict-auditor` *(Read-Only, Tier 1)*: diagnostica diffs extensos e conflitos de merge/rebase entre os 3 devs.
- `qa-verifier` *(Tier 1)*: audita `git diff` vs. Spec/EAP e executa os gates reais de validação.
- `github-board-manager` *(Autônomo, Tier 1)*: gerencia Issues, Sprints e cards em `CAMPUSCEUB/projects/125/views/2` via `scripts/github/project-sync.{ps1,mjs}` sem pedir confirmação a cada card.
- `adversarial-reviewer` *(Read-Only Mecânico, Tier 3)*: caça falhas de contrato, RLS, LGPD, IA e CPC antes de codar ou mergear.

---

## 5. Catálogo das 16 Skills Canônicas (`.agents/skills/`)

| Fase | Skills |
| :--- | :--- |
| **Alinhamento & Domínio** | `brainstorming`, `domain-modeling`, `documentation-and-adrs` |
| **Arquitetura & Contratos** | `codebase-design`, `api-and-interface-design`, `cognitive-ui-design` |
| **Planejamento & Execução** | `writing-plans`, `plan-execution`, `test-driven-development`, `security-and-hardening` |
| **Qualidade & Debug** | `systematic-debugging`, `code-simplification`, `verification-before-completion` |
| **Review, Git & Evolução** | `code-review-protocol`, `git-workflow-standards`, `skill-creator` |
| **Mapa de Dados & Documentação** | `mapa-de-dados`, `identidade-visual-docs`, `diagram-design` (terceiros, ver `skills-lock.json`; não editar) |

---

## 6. Automação do GitHub Project `#125`

- **Windows (PowerShell 5.1):** `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/github/project-sync.ps1 status`
- **Node 22 / CI:** `npm run board:status` | `npm run board:reconcile`
- Para mover cards no board GraphQL ProjectV2 `#125`, o token GitHub (`GH_PROJECT_TOKEN` ou Git Credential Manager) deve incluir o escopo `project` (`read:project` + `write:project`). Sem esse escopo, a REST API continua operando normalmente sobre Issues, Labels EAP e Milestones (`OJ Sprint 1..8`).
