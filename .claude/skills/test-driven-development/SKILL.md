---
name: test-driven-development
description: >-
  Ciclo enxuto Red-Green-Refactor em Fatias Verticais nas Costuras (Seams) públicas com Vitest e PostgreSQL descartável.
  USE ao implementar novas funcionalidades, corrigir bugs test-first, validar regras do CPC ou escrever testes unitários e de integração.
  NÃO USE para perguntas conceituais, exploração read-only ou edição exclusiva de documentação.
---

# Test-Driven Development (TDD) — Fatias Verticais & Costuras

Execute o loop **Red → Green → Refactor** uma **Fatia Vertical** por vez nas **Costuras (`Seams`)** públicas acordadas, usando nomes canônicos de `GLOSSARY.md`.

## 1. Costuras (`Seams`) e Regras de Mocking
- Teste comportamento observável na interface pública do módulo, nunca detalhes privados.
- **Onde usar Fake/`InMemory`:** Apenas em fronteiras externas fora do nosso controle (Web Services TJDFT/DJEN/DataJud/PJe, Gateway de IA Claude/Gemini, relógio do sistema para alertas 48h/3 dias).
- **Onde NUNCA mockar:** Regras puras do CPC (`packages/domain`), máquinas de estado de `TriageStatus`, invariantes (`business-invariants.json`) e queries SQL/RLS (use PostgreSQL 16 descartável via `embedded-postgres` / Testcontainers).

## 2. Os 3 Antipadrões Proibidos
1. **Acoplado à Implementação:** Quebra ao refatorar estrutura interna ou lê estado privado por canal lateral.
2. **Tautológico:** Recalcula o resultado esperado usando a mesma fórmula da produção. No cálculo de prazos CPC, use **literais verificáveis de calendário forense** (ex.: `D0 2026-10-29` + feriado `2026-11-02` → `D1`, `D2` e `FatalDeadline` literais).
3. **Fatiamento Horizontal:** Escrever 15 testes em lote antes de qualquer implementação. Trabalhe **1 teste falhando → 1 código mínimo passando → próximo teste**.

## 3. O Loop Sagrado
1. **`[RED]`** Escreva 1 teste na costura para o próximo comportamento; rode o runner e confirme falha pelo motivo esperado.
2. **`[GREEN]`** Escreva o código mínimo para passar (YAGNI); rode testes + typecheck.
3. **`[REFACTOR]`** Aplique `code-simplification` mantendo 100% dos testes verdes.

Para aprofundamento em asserções e detecção de testes frágeis, consulte [writing-good-tests.md](writing-good-tests.md).
