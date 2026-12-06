---
name: code-review-protocol
description: >-
  Protocolo de revisão em Dois Eixos independentes (Standards e Fowler Code Smells vs. Spec e Issue) e gerador estruturado de Pull Request.
  USE antes de mergear branches/PRs, ao concluir implementações de features ou ao redigir descrição de PR.
  NÃO USE durante protótipos descartáveis (spikes) ou antes de os testes e verificações locais rodarem.
---

# Code Review (Dois Eixos) & Pull Request Protocol

Avalie sempre em **dois eixos independentes**: código limpo com regra errada (**Standards Pass, Spec Fail**) ou requisito entregue quebrando arquitetura (**Spec Pass, Standards Fail**). Em PRs grandes, delegue cada eixo em paralelo com contexto limpo.

## 1. Fixar Fontes da Comparação
- **Diff:** `git diff <base>...HEAD` (ex.: `origin/main...HEAD`) e `git log <base>..HEAD --oneline`.
- **Spec:** Issue vinculada, plano em `docs/specs/` ou critérios EAP.
- **Standards:** `.agents/rules/*.md`, `GLOSSARY.md`, `Docs/architecture/MODULE-BOUNDARIES.json`, `Docs/domain/business-invariants.json`.

## 2. Eixo A — Standards, Arquitetura, Segurança & 12 Smells de Fowler
- **Bloqueantes Duros:** vazamento entre módulos fora de portas/eventos; `tenant_id` sem RLS/`SET LOCAL`; ausência de trava na **Tomada de Ciência (`RF06`)** ou publicação automática de `AIArtifact`; *Prompt Injection* sem validação de schema; exposição de **Segredo de Justiça (`RF09`)** ou segredos no diff; alteração em `Docs/audits/codex/`.
- **12 Code Smells (Julgamento de Engenharia):**
  1. *Mysterious Name* → alinhar ao `GLOSSARY.md`.
  2. *Duplicated Code* → unificar em local único.
  3. *Feature Envy* → mover lógica para o dono dos dados.
  4. *Data Clumps* → agrupar parâmetros recorrentes em Value Object.
  5. *Primitive Obsession* → usar tipos/enums de domínio (`TriageStatus`, CNJ, OAB).
  6. *Repeated Switches* → substituir por mapa/polimorfismo.
  7. *Shotgun Surgery* → consolidar em Módulo Profundo (`codebase-design`).
  8. *Divergent Change* → separar domínio CPC de adaptadores externos.
  9. *Speculative Generality* → remover abstrações sem uso real (YAGNI).
  10. *Message Chains* → encapsular navegação longa em método coeso.
  11. *Middle Man* → deletar pass-throughs rasos (*Deletion Test*).
  12. *Refused Bequest* → segregar interface (ISP) ou usar composição.

## 3. Eixo B — Conformidade com Spec / Issue / EAP
1. **Lacunas:** requisitos ou cenários de erro da Issue sem implementação ou sem teste na costura.
2. **Scope Creep:** edições não solicitadas ou expansão silenciosa de *FutureScope*.
3. **Divergência de Regra:** lógica que fere invariantes (ex.: cômputo CPC `D0->D1->D2`).

## 4. Formato do Parecer & Corpo de PR (`Merge Danger`)
- **Parecer:** separe `## Eixo A: Standards & Arquitetura` e `## Eixo B: Spec & Requisitos`, distinguindo **Bloqueantes** de **Sugestões**, mais resumo de 1 linha por eixo.
- **PR Body (`.github/PULL_REQUEST_TEMPLATE.md`):** inclua `Closes #<N>`, **Resumo Visual** (árvore/fluxo/Mermaid), **Evidências Before/After** com comando e saída real, e **Risco de Merge**: Porta (`Two-way door` vs. `One-way door`) + Raio de Explosão (`Baixo|Médio|Alto`).
