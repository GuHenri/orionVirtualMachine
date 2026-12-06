---
trigger: always_on
description: Roteamento inteligente de modelos (Claude 5.5/5.2 e Gemini 4/3.8), calibragem de effort e delegação econômica para o esquadrão de 6 subagentes.
---

# Roteamento de Modelos, Effort e Esquadrão de Subagentes

## 1. Proteção de Contexto (*Smart Zone* ≤ 150k tokens) e Prompt Cache
- Mantenha a sessão principal focada em raciocínio e edição; descarregue leituras massivas, logs, buscas e sincronização de board para subagentes em **contexto isolado (*Forked Context*)**.
- **Nunca troque o modelo da sessão principal no meio da tarefa:** isso invalida o prefixo de *Prompt Cache*. Quando uma etapa pedir mais profundidade, eleve o *effort* ou delegue um subagente dedicado.

## 2. Matriz de Roteamento Dual-Provider

| Tier | Claude Code | Antigravity / Gemini | Effort Padrão | Uso Canônico |
| :--- | :--- | :--- | :---: | :--- |
| **Tier 1 (Leve)** | `Haiku 5.5` (`haiku`) | `Gemini 3.8 Flash` (`flash`) | `low` / `medium` | Subagentes *read-only*, QA runner e sync do GitHub Project `#125`. |
| **Tier 2 (Rotina)** | `Sonnet 5.5` (`sonnet`) | `Gemini 4 Hydrogen` | `medium` (→ `high` se denso) | **80% do desenvolvimento:** TDD, endpoints NestJS, UI React, migrations e refactors Nível 1–2. |
| **Tier 3 (Arquiteto)** | `Opus 5.5` (`opus`) | `Orchestrator (Argon)` / `pro` | `medium` / `high` | Planejamento Nível 3, modelagem de domínio e subagente `adversarial-reviewer`. |
| **Tier 4 (Reserva)** | `Fable 5.2` *(usage credits)* | `Argon` + `/boost` | `high` (evitar `max`) | **< 2% dos casos:** apenas após atingir a Regra dos 3 Erros no debug ou race conditions severas. |

## 3. Esquadrão Oficial de Subagentes (`.agents/agents/` ↔ `.claude/agents/`)
- **`codebase-explorer`** *(Tier 1, Read-Only)*: mapeia arquivos, rotas e assinaturas devolvendo no máx. 40 linhas com `arquivo#linha`.
- **`db-postgres-inspector`** *(Tier 1, Read-Only)*: audita migrations SQL, políticas RLS, `audit_events` e outbox sem carregar arquivos inteiros.
- **`git-conflict-auditor`** *(Tier 1, Read-Only)*: analisa diffs grandes, `git log/blame` e conflitos multi-dev entre branches.
- **`qa-verifier`** *(Tier 1, Validação)*: audita `git diff` vs. Spec/EAP e executa os gates de verificação reais.
- **`github-board-manager`** *(Tier 1, Autônomo)*: cria issues e move cards no `CAMPUSCEUB/projects/125` via `project-sync`.
- **`adversarial-reviewer`** *(Tier 3, Read-Only Mecânico)*: audita planos Nível 3 e diffs críticos de RLS/LGPD/CPC antes da codificação ou merge.
