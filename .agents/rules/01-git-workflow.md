---
trigger: always_on
description: Guardrails obrigatórios de Git, branches CEUB, Conventional Commits, proteção append-only de auditorias e autonomia do GitHub Project #125.
---

# Regras de Git, Versionamento e Governança

## 1. Comandos Destrutivos Proibidos
É **terminantemente proibido** executar sem autorização explícita do desenvolvedor:
- `git push --force` / `git push -f`
- `git reset --hard`
- `git clean -fd`
- `git checkout -- .` / `git restore .`
- `git branch -D`

## 2. Padrão de Branches e Commits (CEUB)
- Vincule alterações a uma Issue do GitHub (`CAMPUSCEUB/orionJuridico` / `CAMPUSCEUB/projects/125`):
  - `feature/<issue>-<slug>` | `fix/<issue>-<slug>` | `docs/<issue>-<slug>` | `chore/<issue>-<slug>` | `release/sprint-XX`
- **Conventional Commits:** `feat(<escopo>):`, `fix(<escopo>):`, `docs(<escopo>):`, `refactor(<escopo>):`, `test(<escopo>):`, `chore(<escopo>):`.
- **Auditoria Imutável:** Nunca altere arquivos encerrados em `Docs/audits/codex/` (append-only; o manifesto SHA-256 em `audit:evidence:check` deve permanecer verde).

## 3. Autonomia do Board vs. Código
- **Código e Git remoto:** Nunca execute `git commit`, `git push` ou abertura de PR automaticamente sem pedido explícito.
- **Gestão do Board (`CAMPUSCEUB/projects/125`):** O subagente `github-board-manager` (via `scripts/github/project-sync.ps1` ou `.mjs`) tem autonomia para criar issues de fatias aprovadas, atribuir labels/sprints e mover cards (`Todo` → `In Progress` → `In Review` → `Done`) sem interromper o fluxo pedindo confirmação a cada card.

## 4. Equipe Distribuída e Worktrees
- Sincronize com `origin/main` (`git fetch origin && git rebase origin/main`) antes de abrir PRs.
- Divida o trabalho entre Gustavo, Ígor e João Gabriel em **Fatias Verticais (*Tracer Bullets*)**; use `git worktree` em `../worktrees/<branch>` para paralelismo isolado.
