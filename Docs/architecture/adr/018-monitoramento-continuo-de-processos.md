# ADR 018 — Monitoramento contínuo de processos (DJEN 15 min, DataJud 6 h) e uso da cifra da OAB sem sessão

## Status

Implementado em 2026-12-01 (aditivo, desligado por padrão). **Amplia a finalidade da cifra da OAB** definida nos ADRs 014 a 017
(antes: só o revisor e a descoberta pedida pelo titular, com ele presente). Não altera DJEN, DataJud, `ingest` de prazos nem a busca por OAB.

## Contexto

A busca automática do cadastro roda uma vez (ADR 015/017) e depois só repete se terminar com falha. O produto precisa acompanhar os
processos 24 h por dia, avisar o advogado de publicação nova e funcionar mesmo com o site desligado em parte do tempo.

## Decisão

1. **Opt-in explícito.** O titular liga o monitoramento no Mission Control (`POST /v1/prazos/monitoramento/ativar`); sem isso nada roda.
   Desligar é imediato. Ligar e desligar são auditados (`process_monitoring.enabled` / `.disabled`).
   **Ativação automática (D-048, 2026-12-02):** com `PROCESS_MONITORING_AUTO_ENABLE=true` (desligado por padrão), a conta com
   inscrição ativa e `representation:manage` é ligada na primeira vez que consulta o estado (abrir o Mission Control), sem clique,
   auditado com `automatico: true`. Só vale para escritório sem linha em `process_monitoring`: pausa e parada por inscrição são
   respeitadas. Nesse modo **não há opt-in explícito**; não ligar em ambiente compartilhado ou produção sem a decisão jurídica pendente.
2. **Intervalos configuráveis**, com piso e teto: DJEN a cada 15 min (`MONITOR_DJEN_INTERVAL_MIN`), DataJud a cada 6 h
   (`MONITOR_DATAJUD_INTERVAL_MIN`), conferência do relógio a cada 60 s (`MONITOR_TICK_SECONDS`).
3. **Relógio no banco.** `process_monitoring` guarda a última tentativa de cada fonte e a última varredura completa. Ao subir a API, ao
   abrir o Mission Control ou a cada conferência, o sistema compara esses horários com o atual; o que venceu roda na hora. A janela do
   DJEN parte da última varredura completa (menos 2 dias de sobreposição), então cobre todo o período em que o sistema ficou desligado.
4. **Linha de base.** A primeira varredura (sem varredura anterior) ingere e registra o que já existe, mas **não avisa**: os avisos nascem
   já lidos. Só publicação nova depois disso gera aviso.
5. **Gatilho DJEN → DataJud.** Publicação nova grava o aviso e marca o processo com prioridade na mesma transação. O ciclo do DataJud,
   disparado em seguida sem ser aguardado, atende os processos com prioridade antes do prazo de 6 h. O aviso nunca espera o DataJud.
6. **Sem duplicação e sem consultas simultâneas.** Cada consulta é reservada por `UPDATE` condicional (vale entre instâncias, com prazo de
   reserva); neste processo há uma rodada por fonte por vez e as consultas ao DataJud são espaçadas (`AUTOMATION_DATAJUD_INTERVAL_MS`).
   `ingest` já é idempotente por publicação e o aviso tem chave única (escritório, usuário, publicação). Limite de taxa (429) ou falha
   do DataJud não marca o processo como consultado e põe a fonte em espera (`MONITOR_DATAJUD_BACKOFF_MIN`).
7. **Hospedagem na API, não no worker.** O agendador reaproveita os provedores da API (clientes, `ingest`, cifra, chaveiro) e mantém a
   cifra e o chaveiro só neste processo. O worker continua sem grant em tabela e sem o chaveiro.
8. **Cifra da OAB.** É aberta em memória a cada rodada, apenas para contas com monitoramento ligado e inscrição ativa (e-mail confirmado,
   claim `PENDING_IDENTITY_VERIFICATION` ou `VERIFIED`). Nunca é gravada em claro, devolvida ou registrada. Inscrição rejeitada ou revogada
   **desliga o monitoramento sozinho** (`process_monitoring.stopped`).
9. **Aviso só no sistema** (decisão do produto): tabela `process_notifications` e painel no Mission Control. Sem e-mail por ora. O aviso
   traz número do processo e data da publicação, nunca o teor.
10. **RLS.** Migration aditiva `20261201130000-monitoramento-processos` (3 tabelas, sem DELETE, sem grant ao worker, sem função
    `SECURITY DEFINER` nova). Para listar os escritórios ligados sem sessão, `process_monitoring` aceita **leitura** com
    `app.system_scope = 'process_monitoring'`; escrita e as outras duas tabelas continuam isoladas por `app.tenant_id`.

11. **Central de notificações (D-049, 2026-12-02).** Publicação nova (fora da linha de base) também gera `publication.new` no outbox, na mesma transação do aviso. Um ciclo próprio, sem consulta externa, emite `deadline.due_soon`, `deadline.due_today` e `deadline.overdue` dos escritórios monitorados. Migration aditiva `20261202120000-notificacoes-publicacao`.

## Consequências

- **Muda a finalidade de uso da cifra** (ADR 014 a 017): passa a ser usada sem o titular presente. Mitigações: opt-in, desligamento imediato,
  auditoria de ligar/desligar/parar e de cada rodada que detecta publicação, log de abertura sem dado, parada automática se a inscrição cair.
- **Pendente (jurídico):** base legal e Política de Privacidade para a consulta contínua em nome do titular.
- O monitoramento só roda enquanto a API estiver de pé. Ao voltar, a primeira conferência recupera o atraso. Para 24 h reais em produção,
  a API precisa ficar ativa (ou o laço migrar para o worker com o chaveiro, decisão futura).
- O ritmo de 15 min no DJEN e os limites do DataJud **não foram medidos** em produção; os intervalos são ajustáveis por ambiente.
- Escolher o usuário que recebe o aviso: quem ligou por último o monitoramento do escritório.
- Fora do escopo: alterar prazos já ingeridos quando o sigilo muda no DataJud (ficam marcados para conferência humana, como antes);
  e-mail ou push.
