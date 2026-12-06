---
name: skill-creator
description: >-
  Guia de engenharia para criar, auditar e otimizar Rules, Skills e Subagentes no padrão agnóstico Dual-Provider (.agents e .claude), além de conduzir retrospectivas (/retro).
  USE ao criar ou refatorar skills, rules, subagentes, atualizar AGENTS.md ou executar /retro e /learn em 4 camadas.
  NÃO USE para tarefas de implementação de funcionalidades de negócio do Orion Jurídico.
---

# Skill & Agent Engineering (Padrão Coringa Dual-Provider)

Mantenha o ecossistema de agentes compatível 100% entre **Antigravity / Gemini** e **Claude Code** sem duplicação burra e sem *vendor lock-in*.

## 1. Arquitetura Dual-Provider (`.agents/` Canônico ↔ `.claude/` Sincronizado)
- **Guia Raiz:** `AGENTS.md` (com `CLAUDE.md` e `GEMINI.md` sincronizados).
- **Rules (`.agents/rules/*.md`):** Sempre incluir `trigger: always_on` e `description:`. Manter soma total enxuta (idealmente abaixo de ~2.500 tokens).
- **Skills (`.agents/skills/<nome>/SKILL.md`):** Carregadas sob demanda (*Progressive Disclosure*). Manter corpo principal abaixo de 100 linhas; mover tabelas/receitas longas para `references/`.
- **Subagentes (`.agents/agents/<nome>.md`):** Fonte canônica no formato Antigravity (`model: flash|pro|inherit`, `tools: [read_file, run_command, send_message]`, `commandExecutionPolicy`). O sincronizador transpila automaticamente para `.claude/agents/` (`model: haiku|opus|inherit`, `tools: Read, Grep, Glob[, Bash]`).

## 2. Regras de Escrita (Zero Bloat & Portabilidade)
1. **Corpo Agnóstico:** Descreva ações por intenção (*"leia por fatias"*, *"busque via regex"*), evitando acoplar skills a nomes proprietários de ferramentas de um único fornecedor.
2. **Gatilhos Contrastivos:** Toda `description` de skill declara explicitamente **`USE ...`** e **`NÃO USE ...`** (sem `<` ou `>`, máx. 1024 caracteres).
3. **Sem `disable-model-invocation: true`:** Preserve descoberta automática tanto no Claude Code quanto no Antigravity.

## 3. Sincronização & Validação Obrigatória
Após criar ou editar qualquer arquivo em `.agents/` ou `AGENTS.md`:
- Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup-agents.ps1` e validar com `-Check`.
- Linux/macOS/Node: `npm run skills:sync` e `npm run skills:check`.

## 4. Protocolo `/retro` & `/learn` em 4 Camadas
Ao conduzir uma retrospectiva ou `/learn`, proponha ajustes nesta ordem de prioridade:
1. **Checagem Determinística (Linter/Script/CI)** antes de adicionar texto em prompts;
2. **Linguagem & Navegação** (`GLOSSARY.md` ou ponteiro em `AGENTS.md`);
3. **Refinamento de Subagente ou Skill** (promover subagentes ad-hoc recorrentes para `.agents/agents/`);
4. **Poda de Sedimento:** remover instruções obsoletas ou conflitantes com o código real.
