# Política mínima de finalidade, retenção e exclusão — Coleta Processual

**Status: PROPOSTA — aguarda aprovação do responsável (encarregado/jurídico do projeto).**
Até a aprovação, a persistência permanece desligada (`COLLECTION_ENABLED` e `WORKER_COLLECTION` não definidos).
Este documento separa o que é **decisão técnica verificável** do que é **valor a ser aprovado** (marcado "a aprovar").

## 1. Finalidade

Acompanhar, para cada escritório (tenant), os processos do TJDFT em que aparecem comunicações do DJEN vinculadas à OAB
do próprio advogado, e manter o último resultado válido do DataJud (classe, assuntos, órgão, movimentos) para apoiar
triagem e prazos. Não é finalidade: formar base de dados de partes, advogados de terceiros ou teor de decisões.

Base legal e adequação à LGPD: **a confirmar com o encarregado**. Observações para a análise: os dados do DataJud e os
números de processo são públicos, mas o tratamento de dado pessoal acessível publicamente continua vinculado à
finalidade (LGPD art. 7º §3º); os termos de uso do CNJ vedam coletar dado pessoal de terceiros sem consentimento (já
registrado em `coleta-processual-relatorio.md`).

## 2. O que é e o que não é persistido (minimização aplicada no código)

| Dado | Persistido? | Onde / como | Observação |
|---|---|---|---|
| Número do processo e data da última publicação | Sim | `tracked_processes`, `collection_items` | Identificador público; único dado do DJEN que sai do adaptador |
| Partes, advogados de terceiros, teor, links, JSON bruto do DJEN | **Não** | descartados em `discovery.djen.ts` antes de qualquer gravação | Testado: nenhuma dessas chaves chega ao armazenamento |
| JSON bruto do DataJud (`raw`, `_shards`, `hits`) | **Não** | só os campos normalizados são gravados | Evita payload desnecessário |
| Campos normalizados do DataJud (classe, assuntos, órgão, movimentos, complementos, `@timestamp`) | Sim | `tracked_processes.snapshot` | Só de processos não sigilosos |
| Processo sigiloso (`nivelSigilo` ≠ 0 ou ausente) | Só metadados | idem, `restritoPorSigilo = true`, sem movimentos | RF09; falha fechada |
| OAB e UF da consulta | Sim, **temporário** | `collection_runs.query` (JSONB, sob RLS) | Esvaziada ao encerrar a execução (conclusão ou falha) |
| Estado da execução (contagens, status, motivos, durações) | Sim | `collection_runs`, `collection_items` | Sem dado pessoal; números de processo são públicos |
| Quem iniciou, quando e a origem | Sim | `audit_events` (RNF06) | OAB e números de processo **não** entram na auditoria |

Logs: só identificadores internos, status e contagens. Nunca OAB, número de processo, nome ou texto de resposta
(testado). A API nunca devolve a OAB nem o conteúdo do snapshot.

## 3. Retenção

| Dado | Regra | Justificativa | Tipo |
|---|---|---|---|
| `collection_runs.query` (OAB/UF) | Esvaziada **no momento** em que a execução encerra (`COMPLETED*`, `FAILED`) | A OAB só é usada para retomar uma execução pausada; encerrada, nada a utiliza (nova coleta recebe a OAB na requisição). Retenção igual à finalidade | **Decisão técnica, implementada** |
| Execuções em andamento (`QUEUED/RUNNING/PAUSED`) | Nunca excluídas pela rotina | Evita perder trabalho em curso | **Decisão técnica, implementada** |
| `collection_runs` e `collection_items` encerrados | Excluídos após **12 meses** do encerramento | Diagnóstico de confiabilidade e comparação ano a ano do comportamento das fontes; não há outra finalidade | **A aprovar** (valor) |
| `tracked_processes` (número + último resultado) | Excluído quando o DJEN **deixa de listar** o processo para o escritório por **24 meses** (`last_seen_at`) | O vínculo com a OAB some quando o processo deixa de gerar comunicações; processos ativos reaparecem no DJEN. 24 meses cobre longos períodos sem movimentação publicada | **A aprovar** (valor) |
| Eliminação a pedido do titular/escritório ou no encerramento do contrato | Imediata, por tenant | LGPD art. 18, VI | **Mecanismo implementado** |

Os prazos "a aprovar" são propostas com justificativa operacional, **não** derivadas de norma; podem ser alterados sem
mudança de código porque a rotina recebe cada prazo como parâmetro explícito.

## 4. Exclusão

`app_private.purge_collection_data(tenant, execuções_antes_de, consulta_antes_de, rastreados_antes_de)`:
- Sem valores padrão e sem `GRANT`: executada por operação (dono do banco), um tenant por vez, com os quatro parâmetros
  obrigatórios (rejeita `NULL`).
- Nunca apaga execução em andamento; não altera `updated_at` ao esvaziar a consulta (idade preservada).
- Registra `collection.data.purged` em `audit_events` (origem `ops`) com contagens e prazos, sem dados do processo.
- Exclusão total de um tenant: passar prazos no futuro.
- **Não há agendamento automático nesta entrega.** Agendar a rotina é decisão de operação após a aprovação dos prazos.

Fora do alcance desta política: retenção de backups e de `audit_events` (seguem a política de infraestrutura).

## 5. Controle de acesso e isolamento

- RLS forçada por `tenant_id` nas três tabelas; tenant sempre vem da sessão, nunca do corpo da requisição.
- Endpoints exigem sessão, CSRF nos POST, laboratório habilitado, `COLLECTION_ENABLED=true` e a capability
  `matter:manage` (advogado e administrador do escritório); negações são auditadas.
- O worker não tem acesso a tabelas, apenas às funções `SECURITY DEFINER` descritas no ADR 011.
- Sem Tomada de Ciência nem acesso ao PJe (RF06); a coleta não calcula prazo.

## 6. Checklist para habilitar a persistência

1. [ ] Prazos da seção 3 aprovados (ou ajustados) pelo responsável.
2. [ ] Base legal e finalidade confirmadas pelo encarregado; termos de uso do CNJ revisados.
3. [ ] Dono das funções `SECURITY DEFINER` em produção confirmado como capaz de ignorar RLS (como em dev/teste).
4. [ ] Rotina de exclusão agendada pela operação, com os prazos aprovados.
5. [ ] Só então definir `COLLECTION_ENABLED=true` (API) e `WORKER_COLLECTION=1` (worker).
