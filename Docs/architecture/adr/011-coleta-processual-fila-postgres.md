# ADR 011 — Coleta Processual assíncrona com fila em PostgreSQL

## Status

Proposto (aguarda revisão da equipe). Persistência desligada por padrão até a política de retenção ser aprovada
(ver `Docs/architecture/POLITICA-RETENCAO-COLETA.md`).

## Data

2026-11-16

## Contexto

A consulta ao DataJud por processo é lenta e instável (27–178 s por consulta; partições rejeitadas, 429 e timeouts
intermitentes — `coleta-processual-relatorio.md`). A coleta anterior era síncrona, um número por vez, sem persistência:
dos 78 processos descobertos pelo DJEN, só os 10 de uma amostra tinham detalhe, e o limite de 150 s do BFF derrubava
consultas longas. É preciso uma coleta automatizada, persistente e retomável, que não presuma que todos os processos
existam no DataJud.

## Decisão

1. **A fila é o próprio banco.** Três tabelas aditivas com `tenant_id` + `FORCE RLS` (padrão do ADR 002):
   `collection_runs` (execução e checkpoint), `collection_items` (um processo por execução) e `tracked_processes`
   (último resultado válido por processo). Itens são reivindicados com `FOR UPDATE SKIP LOCKED` em transação curta; a
   chamada de rede acontece **fora** de qualquer transação. Coerente com o ADR 004 (sem broker).
2. **O worker não tem privilégio em tabelas.** Só executa funções `SECURITY DEFINER` em `app_private`
   (`claim_collection_run/item`, `record_collection_discovery/outcome`, etc.). Cada função deriva o tenant da linha
   reivindicada (nunca de parâmetro) e confere o dono do lease. A API (`juridico_app`) lê as tabelas sob RLS, cria
   execuções e altera só colunas de controle (status, pausa, tentativas).
3. **O outbox não é reaproveitado como fila de itens.** `processOnce` mantém uma transação aberta durante o handler e o
   lease padrão é de 30 s; uma consulta ao DataJud chega a 178 s e o teto é 8 tentativas. O outbox segue como está.
4. **Processamento estritamente sequencial** (1 requisição em voo), com intervalo mínimo configurável, disjuntor
   (pausa persistida da execução), backoff por item e checkpoint de descoberta por página.
5. **Resultado conclusivo nunca é degradado.** Regra em TypeScript (`decideSnapshot`) e trava final no banco
   (`record_collection_outcome`): parcial, vazio, falha ou fonte mais antiga não substituem um conclusivo com dados.
   Ausência só é registrada quando a fonte respondeu sem falha e sem partição rejeitada.
6. **Sigilo (RF09).** Registro com `nivelSigilo` diferente de 0 — inclusive ausente (falha fechada) — guarda só
   metadados públicos, sem movimentos.
7. **Código compartilhado.** O worker importa os clientes e a política da API; para o typecheck do worker foi
   necessário alargar o `rootDir` do `tsconfig` (o worker tem `noEmit`) e declarar `zod` como dependência. Não houve
   extração para pacote.

## Alternativas consideradas

- **Reusar `outbox_events`/`claim_outbox`:** descartado (item 3).
- **Broker (Redis/BullMQ/pg-boss):** contraria o ADR 004 e a decisão D-006; custo operacional sem necessidade no volume atual.
- **Conceder SELECT/INSERT/UPDATE ao worker nas novas tabelas:** descartado por privilégio mínimo; as funções definer
  foram verificadas como suficientes (E0).
- **Cache global compartilhado entre tenants:** economizaria requisições, mas quebra o isolamento por `tenant_id` e
  mistura "quais processos o escritório acompanha" (dado do tenant) com dado público. Mantido por tenant.
- **Lote (`terms`) no DataJud:** pior que consultas individuais nas medições do relatório.
- **Aumentar o timeout do BFF:** não resolve (cadeia de reconsultas pode passar de 190 s) e mantém a requisição presa.

## Consequências

- Endpoints novos e aditivos (`/v1/lab/coleta*`) respondem em milissegundos; o BFF e o front atuais não mudam.
- Duração real: 78 consultas em série levam de dezenas de minutos a horas, conforme a carga do CNJ (medido: 27–178 s
  por consulta). É um fluxo assíncrono por natureza.
- **Dependência herdada do outbox:** as funções definer ignoram o RLS porque o dono delas é superuser/`BYPASSRLS`
  (verificado em dev/teste). O dono em produção não foi verificado; deve ser confirmado antes de habilitar.
- **D-007 esclarecida por D-009:** o worker (outbox e coleta) conecta como `juridico_worker`, sem grants em tabelas e só via funções `SECURITY DEFINER`; `loadWorkerEnv` rejeita a credencial owner. O texto de D-007 ("conexão owner") permanece no histórico, mas está defasado.
- O limite de requisições do DataJud é desconhecido e **não deve ser sondado com carga**; os intervalos são
  conservadores e configuráveis (`DATAJUD_MIN_INTERVAL_MS`, disjuntor). Nada foi consultado ao vivo nesta entrega.
- Interruptores desligados por padrão: `COLLECTION_ENABLED` (API) e `WORKER_COLLECTION` (worker).
- O adaptador em memória duplica as regras das funções SQL; a suíte de contrato roda nos dois adaptadores para evitar divergência.

- **Orçamento de tempo e `Retry-After` (2026-11-17):** cada processo tem um orçamento total de tempo (`DATAJUD_TOTAL_BUDGET_MS`, 180 s) que limita requisições, esperas e reconsultas; o cliente lê `Retry-After` e o agendador não consulta a fonte, nem reagenda o item, antes do pedido. Sem mudança de esquema.

## Links relacionados

- ADR 002 (multi-tenancy), ADR 004 (outbox), ADR 008 (migrations)
- `Docs/architecture/coleta-processual-relatorio.md`
- `Docs/architecture/POLITICA-RETENCAO-COLETA.md`
- Migration `20261116120000-collection` (`apps/api/src/database/migrations/collection-migration.ts`)
