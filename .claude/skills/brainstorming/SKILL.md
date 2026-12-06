---
name: brainstorming
description: >-
  Explora intenção, requisitos EAP, restrições e alternativas arquiteturais via entrevista em árvore de decisões antes de codar.
  USE para novas features, subsistemas, integrações TJDFT/IA ou quando o usuário pedir alinhamento de design (/grill-me).
  NÃO USE para bugfixes pontuais, edições localizadas de 1-2 arquivos ou tarefas cujo plano já esteja aprovado.
---

# Brainstorming & Grilling em Árvore de Decisões

Transforme ideias em designs sólidos, alinhados à Linguagem Ubíqua (`GLOSSARY.md`), escopo TCC (`EAP`) e ADRs antes de escrever código produtivo.

## 1. Classificação de Profundidade (Anuncie Antes de Agir)
- **Nível 1 — Spike (Protótipo Descartável):** Dúvida pontual de viabilidade (*"o endpoint X responde assim?"*). Descreva a hipótese em 2–3 frases, obtenha OK e isole em branch `prototype/<slug>`.
- **Nível 2 — Bounded (Mudança Local em Fluxo Existente):** Novo filtro, campo ou ajuste em 1–2 módulos existentes. Faça 1–2 perguntas essenciais, apresente o desenho curto (arquivos + costura de teste) e aguarde o "sim".
- **Nível 3 — Architectural (Novo Módulo, Subsistema ou Contrato Cross-Module):** Exige ciclo completo: **Exploração Silenciosa → Grilling em Rodadas → `GLOSSARY.md`/ADRs → Spec/Plano → Revisão Adversarial → Aprovação**.
- *Regra de Escalada:* Na dúvida entre níveis, escolha o mais rigoroso; se surgir complexidade oculta, pare e escale.

## 2. Preparação Silenciosa (Fatos são Trabalho do Agente)
1. Nunca pergunte ao desenvolvedor fatos verificáveis no repositório.
2. Acione `codebase-explorer` (e `db-postgres-inspector` se tocar banco/RLS) para mapear contratos reais, `GLOSSARY.md`, `Docs/architecture/adr/` e `Docs/domain/business-invariants.json`.

## 3. Protocolo de Grilling Loop (`❓ Q1 / ➡️ Recomendação`)
1. Mapeie as decisões em **árvore de dependências**: pergunte em uma rodada apenas as decisões independentes da **Fronteira atual**.
2. Para cada pergunta, apresente opções claras + sua recomendação técnica (permitindo que um *"sim"* aprove a rodada):
   ```markdown
   ❓ **Q1 — [Decisão]**: [Opções e impacto no domínio/EAP]
   ➡️ **Recomendação:** [Escolha recomendada e racional em 1 frase]
   ```
3. Modele inline com `domain-modeling` (atualize `GLOSSARY.md` se surgir termo novo) e avalie os 3 filtros de ADR (`documentation-and-adrs`).
4. Explicite trade-offs reais (*YAGNI vs. Flexibilidade*, *Acoplamento*, *Latência/Segurança*) e proteja o escopo TCC contra *FutureScope* silencioso.

## 4. Hard Gate de Fechamento
Quando a fronteira esvaziar: apresente a síntese (módulos, **Costuras/`Seams`**, código EAP e *Out of Scope*), aguarde aprovação explícita do usuário e só então avance para `writing-plans` (Nível 3) ou `test-driven-development` (Nível 2).
