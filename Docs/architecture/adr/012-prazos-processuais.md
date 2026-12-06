# ADR 012 — Prazos Processuais: calendário forense, motor determinístico e revisão humana

## Status

Proposto (aguarda revisão jurídica e da equipe). Módulo **desligado por padrão** (`PRAZOS_ENABLED`). Não liberado para
produção: ver "Bloqueios" abaixo e `Docs/domain/regras-prazos.md`.

## Data

2026-11-17

## Contexto

O Orion coleta publicações do DJEN e processos do DataJud, mas `Mission.prazo` era `null` por desenho. É preciso
transformar publicações em **prazos sugeridos** para conferência do advogado, sem produzir vencimentos incorretos nem
reter dados além do que a política de LGPD permite (a política de retenção da coleta segue **proposta**, não aprovada).

## Decisão

1. **Domínio puro** em `packages/domain/src/prazos` (sem banco, rede, framework ou IA): `ForensicCalendar` (eventos com
   norma, fonte e verificação; efeito `SUSPENDS|NONE|UNVERIFIED`; versão por hash), `calculateDeadline` (motor
   determinístico), `identifyDeadlineCandidate` (regras textuais), revisão (`review.ts`) e alertas (`alerts.ts`).
2. **Dúvida explícita.** Datas com efeito não comprovado são calculadas nos dois cenários (abertas × fechadas). Se o
   vencimento difere, o resultado é `REQUIRES_REVIEW` com as duas datas; ano sem calendário é `CALENDAR_GAP`; regra fora do
   escopo (intimação pessoal, citação, Domicílio Judicial, prazo em dobro, horas) é `UNSUPPORTED_RULE`. Nada é "definitivo"
   (`isFinal: false`).
3. **Extração só gera candidatos.** "5 dias" isolado não basta: exige expressão de prazo e verbo de ato, sem contexto
   negativo; o alvo do prazo nunca é verificável pelo teor (`applicability: NOT_VERIFIED`). Sem IA nesta etapa.
4. **Persistência** (`process_deadlines`, `process_deadline_revisions`; migration `20261117120000-prazos`, aditiva): RLS
   forçada, idempotência por `(tenant, publicação, processo, regra)`, trilha de revisões append-only, trigger que impede
   alteração silenciosa da decisão humana, sem DELETE e sem grant ao worker. Nenhuma coluna guarda teor (D-015).
5. **Estados próprios** do módulo (D-012) e **`deadline:confirm` só para o advogado** (D-013). Confirmar exige cálculo sem
   pendência; do contrário o advogado registra o vencimento manualmente (`HUMAN_MANUAL`, justificativa, auditoria) (D-014).
6. **API** `/v1/prazos/*`: sessão, CSRF, capability, tenant só da sessão (qualquer alegação divergente é negada),
   `Idempotency-Key` opcional, auditoria (RNF06). Confirmar, corrigir, descartar e registrar manualmente exigem também `PRAZOS_REVIEW_ENABLED` (D-016). Não recebe teor nem consulta fontes externas. Ingestão de candidatos é uma
   porta de serviço (`DeadlinesService.ingest`), **sem endpoint**, alimentada por fixtures nos testes.

## Consequências

- Duas máquinas de estados de prazo coexistem (legada e do módulo) até decisão de unificação.
- O calendário precisa ser mantido por pessoas: cada republicação do TJDFT vira novo pacote anual com nova versão; prazos
  sugeridos são recalculados e prazos confirmados só ganham indicação de revisão.
- A autorização é por tenant + capability; **não há autorização por processo** no modelo atual (limitação conhecida).

## Bloqueios para produção (não resolvidos)

1. Revisão jurídica das regras e do calendário (efeito dos pontos facultativos; início durante o art. 220; 30/10).
2. Texto consolidado da Res. CNJ 455/2022 (com as Res. 569/2024 e 624/2025) não lido: `atos.cnj.jus.br` retorna HTTP 403.
3. LGPD: base legal/finalidade e retenção do teor e das tabelas novas; ligação com a coleta (ainda desabilitada).
4. Dono do banco capaz de ignorar RLS: com dono NOSUPERUSER/NOBYPASSRLS as funções SECURITY DEFINER **preexistentes** (login, outbox, coleta) devolvem zero linhas em silêncio e a concessão de `deadline:confirm` é pulada com WARNING (D-017). Provisionamento de **novos** tenants não existe no repositório e deve conceder `deadline:confirm` só ao `lawyer` (matriz em `Docs/domain` verificada por teste).
5. Autorização por processo/vínculo do usuário (inexistente): as ações de revisão ficam desligadas por padrão (D-016).
6. Retenção e eliminação das justificativas livres (D-018).
