# Banco

PostgreSQL 16 (imagem `pgvector/pgvector:pg16`). Extensões `pgcrypto` e `vector`.

Roles: `juridico` (owner/migração), `juridico_app` (runtime RLS), `juridico_worker` (sem grants em tabelas; só executa funções `SECURITY DEFINER` de `app_private`; ver D-009).

Tabelas Sprint 0: tenants, users, access_profiles, profile_capabilities, memberships, audit_events, idempotency_keys, outbox_events, schema_migrations.

Testes: Testcontainers, destroy no `afterAll`.

## Coleta Processual (migration `20261116120000-collection`)

Tabelas: `collection_runs`, `collection_items`, `tracked_processes` (todas com `tenant_id` e FORCE RLS).
O worker (`juridico_worker`) não tem grants em tabelas: opera só por funções `SECURITY DEFINER` em `app_private`
(`claim_collection_run/item`, `record_collection_discovery/outcome`, `collection_item_context`, `pause/release/fail_collection_run`,
`release_collection_item`). A rotina de retenção `purge_collection_data` não tem grant (execução por operação).
`juridico_app` lê as três tabelas, cria execuções e altera apenas colunas de controle. Decisão: ADR 011.
Retenção e exclusão: `POLITICA-RETENCAO-COLETA.md`.
