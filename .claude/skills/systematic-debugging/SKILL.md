---
name: systematic-debugging
description: >-
  Protocolo científico em 6 fases para diagnosticar bugs, falhas de teste, regressões críticas e race conditions antes de propor qualquer correção.
  USE sempre que encontrar bugs, falhas em Vitest/Postgres/build, regressões em commits ou comportamento inesperado.
  NÃO USE para criação de funcionalidades novas ou refatorações planejadas sem defeito ativo.
---

# Systematic Debugging & Regressões Críticas

> **Lei de Ferro:** Jamais proponha correção no chute antes de construir um loop de feedback determinístico que reproduza a falha (**RED**).

## 1. Preparação & Redação (`Redact First`)
- Consulte `GLOSSARY.md` e ADRs da área afetada antes de explorar.
- **Redação:** Substitua qualquer token, senha, chave ou dado pessoal (LGPD) em payloads/traces por `<REDACTED>` antes de exibir ou salvar logs.

## 2. O Loop Científico em 6 Fases
1. **Loop de Feedback Apertado (RED):** Crie **1 comando rápido e determinístico** (teste unitário/integração na **Costura**, fixture do TJDFT/DataJud ou script isolado) que falhe exatamente com o sintoma reportado.
2. **Reproduzir e Minimizar:** Remova campos/passos irrelevantes um a um até sobrar o caso mínimo *load-bearing* (que virará o teste de regressão).
3. **3 a 5 Hipóteses Falsificáveis:** Ranqueie hipóteses no formato *"Se X for a causa, observar/alterar Y produzirá Z"* para evitar viés de ancoragem na 1ª ideia. (Para varrer histórico de commits suspeitos, acione `git-conflict-auditor` ou rastreie a call chain em auth/RLS/outbox/migrations).
4. **Instrumentar com Precisão:** Insira sondas mínimas nas fronteiras usando prefixo `[DEBUG-orion]` e valide uma variável por vez (`Backward Tracing` até a origem do dado inválido).
5. **Correção Única + Teste de Regressão na Costura:** Escreva o teste na costura (**RED**) → corrija na causa raiz (**GREEN**) → re-execute o loop da Fase 1.
6. **Limpeza Obrigatória:** Remova todos os logs `[DEBUG-orion]` e scripts temporários e confirme suíte completa verde.

## 3. Regra Arquitetural dos 3 Erros (Escalada)
Se **3 tentativas** de correção falharem ou cada ajuste quebrar outra camada: **PARE**. O defeito é estrutural (ou exige modelo mais profundo). Acione análise em camada arquitetural (ou escale para `Fable 5.2` / `/boost` em janela limpa com Handoff).

## 4. Técnicas Complementares (Nesta Pasta)
- [`root-cause-tracing.md`](root-cause-tracing.md) | [`defense-in-depth.md`](defense-in-depth.md) | [`condition-based-waiting.md`](condition-based-waiting.md)
