---
name: plan-execution
description: >-
  Orquestração de execução por complexidade, roteamento de modelos (Claude 5.5/5.2 e Gemini 4/3.8), gestão do time de 6 subagentes e Handoff Portátil.
  USE ao executar planos, delegar subtarefas a subagentes assíncronos, gerenciar Smart Zone ou gerar handoff entre devs/ferramentas.
  NÃO USE para perguntas conceituais rápidas ou edições triviais de 1 linha sem plano.
---

# Plan Execution, Orquestração & Handoff Portátil

Execute planos e **Fatias Verticais (*Tracer Bullets*)** com máxima precisão, economia de cota e proteção de *Prompt Cache*.

## 1. Protocolo Adaptativo por Nível de Complexidade
- **Nível 1 — Rápido (`1–2` arquivos, escopo fechado):** Execute inline na sessão principal (`Sonnet 5.5` / `Gemini 4 Hydrogen`) com TDD; zero spawn desnecessário para aproveitar cache quente.
- **Nível 2 — Feature / Refatoração Padrão (`3–6` arquivos):**
  1. Dispare em paralelo `codebase-explorer` (e `db-postgres-inspector` se tocar schema/RLS) em `Tier 1` (`haiku`/`flash`).
  2. Acione `github-board-manager` para mover o card para `In Progress`.
  3. Implemente em fatias `Red -> Green -> Refactor` e valide ao final com `qa-verifier`.
- **Nível 3 — Arquitetural / Alto Risco (RLS, IA/RAG, Outbox, Prazos CPC):**
  1. Alinhamento via `brainstorming` + `writing-plans` + publicação das fatias no board via `github-board-manager`.
  2. **Portão Pré-Código:** `adversarial-reviewer` (`opus`/`pro`) audita o plano contra contratos reais e invariantes.
  3. **Execução:** Implemente na fronteira pronta (ou em paralelo com worktrees), valide com `qa-verifier`, revise em 2 eixos e registre padrão governado se aplicável (`Docs/governance/patterns/`).

## 2. Calibragem de Effort & Higiene de Cache (*Smart Zone* ≤ 150k)
- **Preserve o Prompt Cache:** Nunca troque o modelo da sessão principal no meio da tarefa; se precisar de análise mais profunda, suba `effort` (`medium` → `high`) ou delegue a um subagente em janela limpa.
- **Reserva Estratégica (`Fable 5.2` / `Argon + /boost`):** Acione somente após a Regra dos 3 Erros no debug ou bugs severos de concorrência.
- **Fronteiras de Fase:** Ao concluir planejamento ou entrega de módulo, escolha entre continuar, limpar conversa (fatos salvos em disco/git), compactar ou gerar **Handoff Portátil**.

## 3. Formato de Handoff Portátil (Entre Devs, PCs ou Claude ↔ Antigravity)
Nunca cole código ou diffs já versionados; use **Context Pointers** e redija segredos (`<REDACTED>`):
```markdown
# Handoff: [Tarefa / Issue #N]
- **Branch / Commit:** `<branch>` (`<hash>`) | **Spec/ADRs:** `caminho.md`
- **Concluído & Verificado:** [2-3 bullets + comandos que passaram]
- **Descobertas Tácitas:** [restrições ainda não escritas na spec]
- **Próximo Passo Imediato:** [o que executar primeiro + skills/subagentes sugeridos]
```
