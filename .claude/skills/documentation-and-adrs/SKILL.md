---
name: documentation-and-adrs
description: >-
  Gerencia a memória técnica do projeto (ADRs em Docs/architecture/adr/, decisões em Docs/architecture/decision-log.md, GLOSSARY.md, patterns governados) e registro de débitos no GitHub.
  USE ao registrar decisões arquiteturais (ADRs), consolidar padrões reutilizáveis em Docs/governance/patterns/ ou abrir issues de débito técnico.
  NÃO USE para editar código produtivo ou alterar pacotes de auditoria encerrados em Docs/audits/codex/.
---

# Memória Técnica: ADRs, Patterns Governados & Backlog

Separe estritamente o que **já foi decidido** (versionado no repositório) do que é **trabalho futuro** (GitHub Issues & Project `#125`):
- **Vocabulário do Domínio:** `GLOSSARY.md` na raiz.
- **Decisões Arquiteturais (ADRs):** `Docs/architecture/adr/` (técnicos da fundação) e `Docs/architecture/decision-log.md` (domínio/TCC).
- **Padrões Reutilizáveis Governados:** `Docs/governance/patterns/` (`index.json` + `<slug>.md`).
- **Backlog / Débitos / Ideias:** GitHub Issues (`CAMPUSCEUB/orionJuridico`) e board `CAMPUSCEUB/projects/125`.

## 1. Critério dos 3 Filtros para Criar um ADR
Só crie um ADR quando **todas as 3 condições** forem verdadeiras:
1. **Difícil de reverter:** alto custo para mudar depois (stack, RLS, integrações TJDFT, gateway de IA, outbox).
2. **Surpreendente sem contexto:** outro dev da equipe perguntará *"por que fizemos assim?"*.
3. **Trade-off real:** havia alternativas viáveis e uma foi escolhida por motivos concretos.

## 2. Memória Governada (`Docs/governance/patterns/`)
- **Antes de planejar/implementar features grandes:** consulte `Docs/governance/patterns/index.json` e 1–3 patterns com tags/EAP compatíveis.
- **Após entrega aprovada com padrão genérico:** registre `<slug>.md` (Problema, Solução, Checklist, Anti-padrões) e atualize `index.json`.
- **Proibição LGPD/Segurança:** Nunca armazene PII, nomes reais de partes/processos, chaves, URLs com credenciais ou texto privilegiado em patterns ou relatórios.

## 3. Débitos Técnicos & Proteção Append-Only
- Ao detectar um débito ou melhoria fora do escopo da fatia atual, **não desvie do foco**: delegue ao subagente `github-board-manager` para registrar a Issue estruturada (com código EAP, critérios de aceite e `Blocked by`).
- **Imutabilidade:** Nunca modifique `Docs/audits/codex/` (valide com `npm run audit:evidence:check`). Comentários em código explicam o **porquê** (ex.: artigo do CPC), nunca o **o quê**.
