---
name: api-and-interface-design
description: >-
  Guia de design de APIs REST, contratos TypeScript (packages/contracts), NestJS (apps/api), PostgreSQL parametrizado (pg) e idempotência atômica.
  USE ao criar ou alterar endpoints HTTP, DTOs, repositórios NestJS/pg, migrations ou contratos entre apps/api e apps/web.
  NÃO USE para ajustes puramente visuais de UI/CSS em apps/web ou edição de documentação sem contratos.
---

# API, Contratos & Backend Design (NestJS + `pg`)

Projete interfaces estáveis, fáceis de usar certo e impossíveis de usar errado no monorepo **Orion Jurídico / Juriscope**.

## 1. Princípios de Contrato & Stack Real
- **Contract First (`packages/contracts`):** Defina schemas e tipos de entrada/saída antes de implementar controllers em `apps/api` ou BFFs em `apps/web/app/api/bff/`.
- **Lei de Hyrum & One-Version Rule:** Todo comportamento observável vira contrato implícito. Evolua APIs adicionando campos opcionais; nunca vaze stack traces ou linhas SQL.
- **Stack Backend (`apps/api`):** Controllers finos → Casos de Uso explícitos → Domínio (`packages/domain`) → Repositórios com **SQL parametrizado via `pg`** e migrations em `apps/api/src/database/` (**proibido TypeORM**).

## 2. Validação de Borda, Erros & Multi-Tenancy
- **Valide apenas nas bordas:** Entradas HTTP, respostas de tribunais (TJDFT/DJEN/DataJud/PJe) e saídas de LLM (sempre não confiáveis). Código interno confia nos tipos já validados.
- **Tenant pela Sessão (EAP 1.5.2):** Extraia `tenant_id` exclusivamente da sessão autenticada e aplique `SET LOCAL app.tenant_id` na transação (RLS + FORCE RLS). Erro `403` nunca vira lista vazia.
- **Semântica Única de Erro:** `{ "error": { "code", "message", "details?" } }` com status HTTP consistentes (`400`, `401`, `403`, `404`, `409`, `422`, `500`).
- **Paginação & Nomenclatura:** Listas sempre paginadas (`page`, `pageSize`); enums em `UPPER_SNAKE`; booleanos com prefixo `is`/`has`/`can`; URLs no plural sem verbos.

## 3. Idempotência Atômica & Auditoria
1. **Chave da intenção (nunca da tentativa):** Vem do `Idempotency-Key` ou ID imutável do evento — nunca `randomUUID()` ou `Date.now()` no retry.
2. **Claim atômico (zero TOCTOU):** Use constraint `UNIQUE` no PostgreSQL (`idempotency_keys`) em uma operação atômica — nunca `SELECT` seguido de `INSERT`.
3. **Payload Hash & Concorrência:** Chave reutilizada com corpo diferente falha com `422`; concorrência *in-flight* responde explicitamente `409` ou `202`.
4. **Auditoria em Mutações (`EAP 1.5.8`):** Registre em `audit_events` (`actor`, `correlationId`, origem humana vs. IA) sem logar segredos ou íntegra privilegiada.

## 4. Checklist Pré-Entrega
- [ ] Contratos tipados em `packages/contracts` sem vazar infraestrutura no `packages/domain`.
- [ ] 100% das queries parametrizadas via `pg` + RLS respeitado + testes de integração em Postgres descartável.
- [ ] Respostas de APIs externas (TJDFT/LLM) validadas na borda; mutações críticas auditadas e idempotentes.
