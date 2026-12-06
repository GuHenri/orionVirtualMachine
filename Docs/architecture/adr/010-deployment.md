# ADR 010 — Deployment

Containers + Compose para Postgres local. CI no GitHub Actions. Sem deploy/push nesta rodada. Staging obrigatório antes de produção futura. Feature flags fail-closed quando existirem.

## Requisito de banco para ambiente hospedado (D-017 / D-036)

- O **dono das migrations e das funções SECURITY DEFINER** deve ser uma role `NOLOGIN` **sem SUPERUSER e com BYPASSRLS** (alternativa medida em `apps/api/test/definer-owner-privileges.test.ts`). Sem BYPASSRLS, `find_login`, `claim_outbox` e `claim_collection_run` devolvem zero linhas em silêncio e as concessões de capability são puladas.
- O migrator (`apps/api/src/database/migrator.ts`) **recusa rodar** com dono sem SUPERUSER nem BYPASSRLS (`MIGRATION_OWNER_WITHOUT_BYPASSRLS`).
- Os papéis de runtime (`juridico_app`, `juridico_worker`) continuam sem BYPASSRLS; o isolamento entre escritórios depende de RLS + `SET LOCAL app.tenant_id`.
- Ao trocar o id de uma migration ainda não publicada, bancos de desenvolvimento precisam de `npm run dev:reset` (o checksum inclui o id).
