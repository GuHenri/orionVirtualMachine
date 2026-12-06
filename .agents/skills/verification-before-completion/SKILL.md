---
name: verification-before-completion
description: >-
  Portão obrigatório de evidência fresca executada (typecheck, Vitest, lint, secret-scan, skills:check) antes de concluir tarefas ou abrir PRs.
  USE antes de afirmar que testes passam, bugs foram corrigidos, builds compilaram ou antes de commitar/abrir PR.
  NÃO USE para perguntas conceituais ou discussões puramente exploratórias sem alteração de arquivo.
---

# Verification Before Completion (Evidência Antes de Asserção)

> **Lei de Ferro:** Nenhuma afirmação de conclusão sem evidência fresca executada **após a última edição** na sessão atual. **SKIP ≠ PASS.**

## 1. Portão de 5 Passos
1. **Identifique** os gates aplicáveis ao escopo alterado no monorepo:
   - Código TS/NestJS/Next: `npm run typecheck`, `npm run lint`, `npm test` (Vitest)
   - Governança / Agentes / Segurança: `npm run skills:check`, `npm run secret-scan`, `npm run secret-scan:test`
   - Docs Proposta / Auditoria: `npm run proposta:check`, `npm run audit:evidence:check`
   - Windows sem Node local: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup-agents.ps1 -Check`
2. **Execute** o comando completo na sessão atual (nunca reutilize resultado antigo).
3. **Leia** todo o output, `exit code 0` e as contagens exatas (`passed`, `failed`, `skipped`).
4. **Confronte** `git status` e `git diff` contra critérios da Spec/Issue/EAP e verifique se `Docs/audits/codex/` não foi violado.
5. **Reporte com Precisão:** Em entregas Nível 2/3 ou após delegação a workers, acione `qa-verifier` (`Tier 1`) e informe claramente se algum gate ficou pendente para o CI por ausência de runtime local.

## 2. Sinais de Alerta (Pare Imediatamente)
- Expressões como *"deve funcionar"*, *"provavelmente corrigido"*, *"parece certo"* sem execução fresca após a última edição.
- Confiar em resumo textual de subagente sem conferir `git diff` e a contagem real dos checks.
