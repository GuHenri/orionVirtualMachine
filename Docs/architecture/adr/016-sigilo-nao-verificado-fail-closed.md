# ADR 016 — Análise com IA: sigilo não verificado bloqueia (falha fechada)

## Status

Implementado em 2026-11-26 (issue #61). Substitui a D-029 e o trecho correspondente do ADR 013 ("`UNKNOWN` prossegue com o aviso
`SIGILO_NAO_VERIFICADO`"). O restante do ADR 013 continua valendo.

## Contexto

O ADR 013 deixou a análise prosseguir quando o sigilo do processo era desconhecido (`UNKNOWN`), só com um aviso. Na prática, `UNKNOWN`
cobre todo processo que ainda não passou pela consulta ao DataJud (`tracked_processes.sigilo_level` nulo ou processo não cadastrado).
Um processo em segredo de justiça ainda não consultado chegaria ao provedor de IA. A regra RF09 e a política do projeto
(`.claude/rules/02-security-and-privacy.md`) pedem o contrário: na dúvida, restringir.

## Decisão

1. `preflight` (`packages/domain/src/analise/inputs.ts`) devolve `BLOCK_UNVERIFIED` (motivo `SIGILO_NAO_VERIFICADO_RF09`) para `UNKNOWN`,
   antes de olhar as fontes e de qualquer chamada ao provedor. Só `PUBLIC` prossegue.
2. `PUBLIC` continua exigindo evidência no banco (`sigilo_level = 0`, vindo do DataJud). A alegação `PUBLIC` do cliente não basta
   (função `strictest` do `AiAnalysisService`, sem mudança).
3. A API responde `403 SIGILO_NAO_VERIFICADO`, distinto de `SEGREDO_DE_JUSTICA_BLOQUEADO`, para a tela orientar o usuário a consultar o
   processo no DataJud. A negativa é auditada (`ai.analysis.denied_sigilo`, `DENIED`, sem teor).
4. Nada muda no banco: a coluna `process_analyses.confidentiality` continua aceitando `UNKNOWN` para os registros já gravados.

## Consequências

- O fluxo de uso passa a ser: processo descoberto/consultado no DataJud com nível de sigilo 0 → análise liberada.
- Processos sem consulta ao DataJud (fonte indisponível, limite 429, processo novo) ficam sem análise até a consulta concluir. É o custo
  aceito da falha fechada.
- O Decision Workspace (#49) precisa tratar `SIGILO_NAO_VERIFICADO` com uma mensagem própria.
