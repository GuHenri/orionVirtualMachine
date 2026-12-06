---
name: git-workflow-standards
description: >-
  Padroniza higiene Git CEUB, Conventional Commits (en/pt), trabalho distribuído multi-dev, git worktrees e sync autônomo com o GitHub Project #125.
  USE ao criar branches, preparar commits, gerenciar worktrees, auditar conflitos de merge ou abrir PRs.
  NÃO USE para edição pura de código sem operação de controle de versão ou gestão de board.
---

# Git Workflow Standards, Commits & Board Sync

Guia de controle de versão para trabalho distribuído (**Gustavo, Ígor e João Gabriel**) no **Orion Jurídico / Juriscope**.

## 1. Proibições & Controle de Ações
- **Comandos destrutivos proibidos sem autorização explícita:** `git push --force`, `git reset --hard`, `git clean -fd`, `git checkout -- .`, `git restore .`, `git branch -D`.
- **Commit e Push:** Apenas sugira a mensagem ao concluir uma implementação; nunca execute `git commit` ou `git push` sem pedido explícito do desenvolvedor.
- **Pacotes Imutáveis:** Nunca altere `Docs/audits/codex/` nem contorne hooks com `--no-verify`.

## 2. Convenção de Branches & Conventional Commits
- **Branches CEUB:** `feature/<issue>-<slug>`, `fix/<issue>-<slug>`, `docs/<issue>-<slug>`, `chore/<issue>-<slug>`, `prototype/<slug>`, `release/sprint-XX`.
- **Conventional Commits:** `<type>(<scope>): <descrição imperativa em minúsculo até ~72 chars>`
  - Types: `feat`, `fix`, `docs`, `refactor`, `test`, `ci`, `build`, `chore`, `perf`, `style`, `revert`.
  - Scopes comuns: `api`, `web`, `worker`, `contracts`, `domain`, `security`, `db`, `skills`, `governance`, `tcc`.
  - Use inglês no título (padrão do histórico recente) e `Refs: #<issue>` ou `Closes #<issue>` no footer.
- **Worktrees:** Use `git worktree add -b <branch> ../worktrees/<slug> origin/main` apenas quando houver paralelismo de agentes editando arquivos ou servidor local ocupado.

## 3. Fluxo Multi-Dev e Sync Autônomo com Project #125
1. Antes de iniciar: sincronize (`git fetch origin && git rebase origin/main`) e acione `github-board-manager` para mover a issue para **`In Progress`** e atribuir ao responsável.
2. Conflitos ou diffs grandes: delegue leitura ao subagente `git-conflict-auditor` (`Tier 1`).
3. Ao concluir/abrir PR: valide com `verification-before-completion` e acione `github-board-manager` para mover o card para **`In Review`** (ou **`Done`** após merge).
4. **Setup Multi-OS:** Ao clonar no Windows ou criar/editar arquivos em `.agents/`, rode `./scripts/setup-agents.ps1` (Windows) ou `./scripts/setup-agents.sh` (Linux/macOS).
