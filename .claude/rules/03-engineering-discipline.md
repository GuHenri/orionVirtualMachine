---
trigger: always_on
description: Disciplina de engenharia, stack real do monorepo, evidência antes de asserção, linguagem ubíqua e Clean Architecture com Deep Modules.
---

# Disciplina de Engenharia, Arquitetura e Linguagem Ubíqua

## 1. Evidência Antes de Asserção (The Iron Law)
- Jamais declare tarefa, correção ou entrega concluída sem executar os comandos reais de verificação disponíveis no ambiente após a última edição (`npm run typecheck`, `npm test`, `npm run lint`, `npm run secret-scan`, `npm run skills:check` — ou, em máquinas sem Node local, os validadores PowerShell equivalentes declarando explicitamente o escopo executado).
- **SKIP ≠ PASS:** Nunca trate teste pulado como evidência de aprovação.

## 2. Stack Real do Monorepo e Limites (EAP / ADR)
- **Monorepo TypeScript/Node 22:**
  - `apps/api`: NestJS + `pg` com SQL parametrizado e migrations próprias em `apps/api/src/database/` (sem TypeORM).
  - `apps/web`: Next.js / React (*Legal Mission Control*, *Client & Matter Cockpit*, *Legal Decision Workspace*).
  - `apps/worker`: Processamento assíncrono e Outbox.
  - `packages/*`: `domain`, `contracts`, `security`, `design-system`, `observability`, `config`, `testing`.
  - **Banco de Testes:** PostgreSQL 16 (`pgvector`) descartável via Testcontainers ou `embedded-postgres` (`scripts/dev/embedded-db.ts`); nunca use banco compartilhado/produção.
- Respeite `Docs/architecture/MODULE-BOUNDARIES.json`: módulos não importam repositórios de outros módulos diretamente; comunique via portas ou eventos.

## 3. Linguagem Ubíqua, ADRs e Deep Modules
- Use os termos canônicos de [`GLOSSARY.md`](../../GLOSSARY.md) (`AvailabilityDate` D0, `PublicationDate` D1, `DeadlineStartDate` D2, `FatalDeadline`, `ForensicBusinessDay`, `TriageStatus`) e invariantes de `Docs/domain/business-invariants.json`.
- Consulte ADRs em `Docs/architecture/adr/` e as decisões em `Docs/architecture/decision-log.md` antes de mudar contratos estruturais.
- Projete **Módulos Profundos (*Deep Modules*)** com interfaces pequenas nas **Costuras (*Seams*)** públicas; só introduza interfaces/abstrações quando houver pelo menos 2 adaptadores reais (produção + `InMemory`/teste).
