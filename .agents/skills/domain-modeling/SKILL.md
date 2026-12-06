---
name: domain-modeling
description: >-
  Modela e protege a linguagem ubíqua (GLOSSARY.md) e invariantes jurídicas (CPC, TJDFT, PJe, prazos D0-D1-D2) em código, schemas e testes.
  USE ao discutir regras de negócio jurídicas, nomear entidades/tipos de domínio, resolver termos ambíguos ou estressar cenários de borda do CPC.
  NÃO USE para ajustes puros de configuração de build, CI ou estilização CSS sem regras de negócio.
---

# Domain Modeling & Linguagem Ubíqua (CPC / TJDFT)

Refine ativamente o modelo de domínio do **Orion Jurídico / Juriscope**, eliminando ambiguidades conceituais e garantindo aderência estrita a [`GLOSSARY.md`](../../../GLOSSARY.md) e `Docs/domain/business-invariants.json`.

## 1. Disciplina Ativa Durante Design e Revisão
1. **Desafie Contra o `GLOSSARY.md`:** Aponte imediatamente termos ambíguos ou da lista `_Evitar_` (ex.: nunca use *"data do diário"* ou *"data de lançamento"*; distinga `AvailabilityDate` [D0], `PublicationDate` [D1] e `DeadlineStartDate` [D2]).
2. **Separe Conceitos Sobrecarregados:**
   - Andamento do tribunal = `CaseMovement` (PJe/DataJud); esteira do escritório = `TriageStatus` (`NOVO`, `EM_ANALISE`, `PRAZO_CUMPRIDO`, `CIENTE_SEM_MANIFESTACAO`, `ARQUIVADO`).
   - Peça gerada com apoio de IA = `PetitionDraft` (`AIArtifact`), sempre dependente de aprovação humana.
3. **Proteja os Invariantes (`business-invariants.json`):** IA não confirma prazo (`INV-AI-DEADLINE`), não limpa conflito (`INV-AI-CONFLICT`), não publica artefato sem humano (`INV-AI-PUBLISH`), documento protocolado é imutável (`INV-FILED`) e processo encerrado exige reabertura governada (`INV-MATTER-CLOSED`).

## 2. Cenários de Borda Obrigatórios (Estresse o Modelo)
- **Feriados e Suspensões (`RF03`/`RNF07`):** D0 na quinta com sexta sendo feriado forense do TJDFT empurra D1 para segunda e D2 para terça?
- **Tomada de Ciência Antecipada (`RF06`):** Se o advogado confirmar ciência no PJe antes do Diário, a contagem antecipa e dispara trava explícita + registro em `audit_events`?
- **Segredo de Justiça (`RF09`):** Quando a publicação traz apenas iniciais das partes, o vínculo ao `Client & Matter Cockpit` respeita a restrição sem expor dados não habilitados?

## 3. Atualização Inline do `GLOSSARY.md`
Ao cristalizar um termo novo, atualize `GLOSSARY.md` sem detalhes técnicos (sem SQL, libs ou rotas HTTP) usando o formato:
```markdown
**Nome Canônico** (`IdentifierInCode`): Definição concisa em 1-2 frases.
_Evitar_: sinônimo 1, sinônimo 2.
```
