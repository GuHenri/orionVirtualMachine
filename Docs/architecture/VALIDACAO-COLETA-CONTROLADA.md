# Relatório de validação — Coleta Processual (controlada, 2026-11-16)

Complementa a seção H de `coleta-processual-relatorio.md`. Este documento separa **o que foi medido em fontes reais**, **o que foi provado por testes determinísticos (sintéticos)** e **o que ainda não está comprovado**.
Nenhuma coleta dos 78 processos foi executada. Nada foi alterado em produção, autenticação, frontend ou Android.


## 0000. Preparação da retomada: falha intermitente, estabilidade e concorrência (2026-11-17; sem chamadas externas)
**1. Falha intermitente de `apps/worker/test/outbox.test.ts` (1 ocorrência em 3 execuções da suíte).**
- *Mecanismo reproduzido (determinístico)*: `stop()` do Postgres descartável removia o diretório com `rmSync` sem proteção. No Windows, um arquivo/diretório do cluster ainda segurado por outro processo (antivírus, indexador, processo filho saindo) faz a remoção lançar `EBUSY`/`EPERM`; o erro saía do `afterAll`, o arquivo falhava com **todos os testes passando** e o diretório ficava órfão. Reproduzido com um processo externo segurando o cluster: `stop()` lançava `EBUSY` (72 ms) e deixava o diretório.
- *Não provado*: que esse foi o gatilho exato da ocorrência original. O resíduo observado (diretório com `postmaster.pid` e PID morto) é consistente com a remoção ter falhado, mas não exclusivo dela. Estresse de partida/parada (24 instâncias em paralelo, 8 threads de CPU, conexões abertas) e 12 execuções do pacote do worker **não** reproduziram a falha; portanto a causa raiz é a mais forte hipótese reproduzida, não uma confirmação da ocorrência original.
- *Hipóteses descartadas com medição*: colisão de porta entre processos (o Windows entrega portas efêmeras crescentes; 0 repetições); corrida de partida no mesmo processo (0 falhas em 24 instâncias).
- *Corrigido em `packages/testing`*: remoção com repetição que **nunca lança** (`removeScratchDir`); espera do `postmaster` encerrar antes de remover; varredura de diretórios abandonados (`sweepStaleScratchDirs`: só os antigos e sem postmaster vivo; nunca um banco em uso ou recém-criado); `waitForOwner` de ~8 s para ~30 s; gravação atômica do stub `vector` (o `.control` marcava "pronto" antes do `.sql`: corrida latente com partidas simultâneas); no worker, `fileParallelism: false` (dois bancos simultâneos no mesmo pacote) e encerramento dos pools nos testes. Testes: 4 em `scratch-lifecycle.test.ts` (com e sem diretório travado) e o experimento de reprodução agora retorna sem erro. Resultado: 4 execuções completas da suíte, 4 verdes, 0 órfãos.

**2. Processos grandes (fixtures de 1.000, 5.000 e 20.000 movimentos; 20 consultas por tamanho; 3 repetições; heap após GC)**
| Movimentos | JSON | Snapshot no banco | RSS pico do Node (3 repetições) | Heap por item (min–máx) | Tempo por consulta (média / p95) | RSS do Postgres |
|---|---|---|---|---|---|---|
| 1.000 | 0,3 MB | ~0 MB | 114 / 109 / 106 MB | 26,4–26,8 MB | 5 ms / 19–30 ms | 137 MB |
| 5.000 | 1,3 MB | 0,1 MB | 121 / 115 / 113 MB | 29,4–29,5 MB | 17–18 ms / 19–26 ms | 141 MB |
| 20.000 | 5,3 MB | 0,2 MB | 161 / 155 / 152 MB | 39,4 MB | 66–72 ms / 69–94 ms | 148 MB |
Estável: heap constante item a item, sem crescimento; repetições concordam em poucos MB. O RSS do 1º tamanho inclui o aquecimento do processo.

**3. Interrupção real e retomada no mesmo PostgreSQL** (`collection-process-kill.test.ts`, processo worker real com SIGKILL no meio de uma consulta, role `juridico_worker`, fontes simuladas): os 2 snapshots concluídos permanecem **idênticos (md5)**; a retomada por outro processo não repete a descoberta, termina a execução e consulta cada processo **uma vez, exceto o interrompido (duas)**: a consulta em voo na hora da queda é inevitavelmente refeita. Também verificado com o banco parado e religado (`collection-persistent-resume.test.ts`).

**4. Orçamento, `Retry-After`, concorrência**
- Orçamento total por processo e `Retry-After`: testados (seção 000) e mutante do orçamento detectado.
- **Concorrência: lacuna encontrada e tratada.** O teto de 1 requisição era *por processo worker*; dois orquestradores no mesmo banco chegaram a **2 requisições em voo** (teste determinístico). Corrigido sem migration e sem novo privilégio (alterar `claim_collection_item` mudaria um contrato existente): o worker de coleta agora precisa do **lock consultivo de sessão** `pg_try_advisory_lock`; só o líder consulta, os demais ficam em standby e assumem se o líder cair (o banco libera o lock com a sessão). Testes: 1 líder, 0 consultas no standby, máximo 1 em voo, troca de líder ao parar e também ao derrubar a sessão à força (`pg_terminate_backend`), sem sobreposição; mutante (lock sempre concedido) detectado. **O intervalo mínimo entre consultas (30 s) continua sendo por processo**; com um único líder isso vale globalmente.

**5. Métricas anonimizadas preservadas por processo**: `appendEvidence` grava e força a disco cada consulta (métricas + cobertura de campos, sem número de processo, OAB ou valores) antes de o orquestrador registrar no banco; o leitor ignora linha truncada; o resumo (conclusivos com dados/vazios, parciais, incompletas, falhas por código, cobertura de campos) é **reconstruído só do arquivo**. Verificado com SIGKILL: 2 evidências sobrevivem à queda, nenhum número de processo no arquivo. O script de campanha usa o mesmo módulo e grava `resumoDeEvidencias` a cada lote.

**Riscos restantes (a coleta dos 78 NÃO está declarada pronta)**
1. Estabilidade operacional contra o DataJud real **não demonstrada**: o limite é desconhecido, o novo tratamento de `Retry-After` nunca foi exercitado contra um 429 real e as consultas reais seguem lentas (40–260 s).
2. Cobertura real de campos observada em 1 snapshot apenas.
3. Falha intermitente original: causa mais provável corrigida, **não confirmada**; 4 execuções limpas não provam ausência.
4. A trava de líder é por banco: dois ambientes/bancos distintos apontando para a mesma chave do DataJud não são coordenados.
5. A consulta em voo na hora de uma queda é refeita (duplicada por definição).
6. Memória da máquina: o script já se recusa abaixo de 1 GB livres; a causa do encerramento anterior continua não comprovada.
7. Dono das funções `SECURITY DEFINER` em produção não verificado; retenção não aprovada.

## 000. Investigação da falha de memória e correções (2026-11-17; sem chamadas externas)
**Causa da interrupção da coleta anterior: não comprovada no código; o indício aponta para a máquina.** O aviso do sistema diz que a máquina estava com memória crítica, "sem relação com o comando". Medido depois: RAM total 15,9 GB, **1,9 GB livres**; Chrome (41 processos) ~6,0 GB, um jogo ~3,4 GB, Discord ~1,6 GB. A coleta, medida isoladamente, usa pouco (abaixo). Não é possível provar a causa exata porque o processo foi encerrado e o banco perdido; afirmar que o problema "foi resolvido" seria infundado.

**Medições (benchmark local sem rede, fixtures sintéticas de 1.000, 5.000 e 20.000 movimentos; 12 consultas cada; heap medido após GC; Postgres embutido descartável)**
| Movimentos | JSON da resposta | RSS pico do Node antes → depois | Crescimento do heap após 12 consultas | RSS do Postgres (árvore) | ms por consulta (cliente+política) |
|---|---|---|---|---|---|
| 1.000 | 0,3 MB | 93,5 → 86,5 MB | +0,5 → +0,5 MB | 136 → 137 MB | 10 → 8 |
| 5.000 | 1,3 MB | 110,0 → 104,3 MB | 0 → 0 | 139 → 139 MB | 23 → 22 |
| 20.000 | 5,3 MB | 158,8 → 152,2 MB | 0 → 0 | 145 → 146 MB | 98 → 110 |
Postgres descartável parado: 95 MB (84 MB com `JURIDICO_TEST_PG_LOW_MEMORY=1`; sob carga 124 MB em vez de 136 MB).
Leitura honesta: (1) **não há vazamento**: o heap volta ao mesmo patamar a cada item; (2) o consumo é pequeno e linear no tamanho do processo; um processo real de 831 movimentos pesa ~0,25 MB de JSON; (3) as melhorias de memória implementadas (descartar o texto bruto de respostas bem-sucedidas) reduzem o pico do Node em cerca de 4 a 7%, **dentro da margem de ruído**; não são a causa nem a cura. O snapshot normalizado no banco pesa ~0,2 MB comprimido para 20.000 movimentos. A coleta inteira (Node com `tsx` + Postgres descartável) ocupa da ordem de 250 a 350 MB; não explica uma máquina com 1,9 GB livres, mas contribui para a pressão quando há pouco espaço.

**Medidas de proteção implementadas** (não de "correção" de uma causa provada): o script de campanha recusa iniciar com menos de 1 GB livres no sistema e interrompe entre lotes se cair abaixo de 512 MB; o log de cada item passa a registrar `rssMb` e `heapMb`; opção `JURIDICO_TEST_PG_LOW_MEMORY=1` para o Postgres descartável.

**Timeout de 259,7 s (causa provável)**: cada requisição tem limite de 60 s e o cliente faz até 3 consultas (1 + 2 reconsultas) com esperas de ~4 s e ~8 s: 3 x 60 + 12 = ~192 s só com timeouts (a campanha anterior mediu 193,8 s). Os 259,7 s exigem ainda ao menos uma nova tentativa HTTP de rede/502/503 (+60 s) dentro de uma consulta. O pior caso teórico era ~380 s. **Não há registro por requisição dessa consulta**, então a decomposição exata não é comprovada. Correção: **orçamento total de tempo por processo** (`DATAJUD_TOTAL_BUDGET_MS`, padrão 180 s, que mantém todas as consultas bem-sucedidas já medidas, de 26 a 152 s). O orçamento encurta o tempo limite de cada requisição para o que resta, não inicia reconsulta que não caberia (15 s mínimos) e marca `orcamento.esgotado`. O timeout individual (60 s) não foi aumentado. Teste: pior caso com fonte que nunca responde termina em ≤ orçamento.

**Retry-After (implementado no cliente, com limites conservadores)**: lido em 429 e 503 (segundos ou data HTTP). Dentro da consulta só se espera até `DATAJUD_MAX_RETRY_AFTER_WAIT_MS` (30 s) e nunca além do orçamento; acima disso a consulta termina e devolve `retryAfterMs`. O orquestrador então: segura toda nova requisição à fonte pelo tempo pedido (até 24 h), agenda o item para não antes disso e pausa a execução por no mínimo esse tempo. Sem `Retry-After`, o comportamento anterior permanece. Defeitos encontrados pelos próprios testes e corrigidos: regex de segundos sem barra invertida e `"-5"` interpretado como data.

**Retomada por número CNJ normalizado**: o produto já deduplica por `tracked_processes (tenant, process_number)` e `collection_items (run, process_number)`; o descarte por **posição** (os 5 primeiros do DJEN) existia só no script de medição e foi removido. Testes (`collection-hardening.test.ts`) comprovam: lista reordenada, formatada como `NNNNNNN-DD.AAAA.8.07.OOOO`, com duplicatas e processos novos no topo não repete consulta de processo já consultado (nem de ausente); incompleto sem dados é reconsultado. Mutante no SQL (forçar reconsulta) é detectado.

**Preservação de resultados e evidências**: *Banco* — cada item é gravado em transação própria; o conclusivo e o estado da execução sobrevivem à parada do banco (teste com Postgres descartável **persistente**, `startPersistentScratchPostgres`, retomando a mesma execução sem repetir descoberta nem consultas). *Evidências de teste* — o script grava e força a disco, a cada consulta, `evidencias.jsonl` (métricas + cobertura de campos, sem valores) e atualiza `final.json` de forma atômica a cada lote. O banco persistente é só para validação local e não existe em produção.

**Métricas separadas** (por consulta, no log e na evidência): `httpRequests` (requisições HTTP), `reconsultas` (internas), `attempts` (tentativas do item), `budgetExhausted`, `retryAfterMs`, `rssMb`, `heapMb`; por lote: conclusivas com dados, conclusivas sem resultado, parciais, incompletas, orçamento esgotado, tempo (mediana, p90, máx.), memória do Node e do Postgres e memória livre do sistema.

**Segurança**: sem migration nova; RLS, `SECURITY DEFINER`, grants do worker e isolamento por tenant inalterados (testes de esquema, contrato e RLS continuam passando). `DATAJUD_TOTAL_BUDGET_MS` tem padrão de 180 s também no laboratório (o BFF já limita em 150 s). Nenhuma chamada ao DJEN/DataJud foi feita nesta etapa.

**Falha intermitente observada**: em 1 de 3 execuções da suíte completa, `apps/worker/test/outbox.test.ts` falhou sem teste individual reprovado (provável tempo de partida de vários Postgres descartáveis em paralelo com pouca memória livre); não reproduziu em duas repetições. Causa não confirmada.

**O que ainda impede executar com segurança os processos restantes**: (a) máquina com memória livre suficiente (o script já se recusa abaixo de 1 GB); (b) autorização explícita do usuário; (c) o limite do DataJud segue desconhecido e os 429 reais ainda não foram observados com o novo tratamento de `Retry-After`; (d) campos reais só foram observados em 1 snapshot; (e) os 11 processos já consultados não têm número guardado, então serão consultados de novo uma vez (o novo ledger persistente evita isso daqui em diante); (f) dono das funções `SECURITY DEFINER` em produção não verificado; (g) retenção não aprovada; (h) falha intermitente do worker na suíte, não explicada.

## 00. Coleta gradual (autorizada em 2026-11-17): INTERROMPIDA no lote 1
Execução em banco local descartável, 1 requisição por vez, 30 s entre consultas, 15 min de espera inicial, `Retry-After` e 429 respeitados por interceptação do `fetch` (o código do produto não lê `Retry-After`; não foi alterado). **O processo foi encerrado pelo sistema por falta de memória da máquina**, não por falha da fonte nem por regra da campanha. Não foi reiniciado. O banco descartável foi perdido junto, então **não há cobertura de campos desta rodada**, só os eventos anonimizados do log.

**Resultados REAIS (6 consultas, todas no lote 1)**
| Medida | Valor |
|---|---|
| Descoberta (DJEN) | 4 requisições (4 páginas de 100; 367 comunicações); os 5 primeiros processos pela ordem do DJEN foram excluídos por já terem sido consultados (a identificação pela ordem **não foi confirmada**) |
| Consultas ao DataJud | 6, uma por processo distinto, 1 tentativa por item |
| Reconsultas internas | 4 (1, 0, 2, 0, 1, 0); portanto ao menos 10 requisições |
| Conclusivas com dados | 2 (registros retornados: 1 e 2; movimentos do 1º registro: 831 e 388) |
| Conclusivas sem resultado | 3 (não encontradas na consulta pública nesta execução) |
| Incompletas | 1 (TIMEOUT após 2 reconsultas, 259,7 s); nenhum 429 observado nas respostas finais |
| Parciais | 0 |
| Tempo por consulta (s) | 143,3; 49,2; 259,7 (timeout); 26,8; 151,5; 56,1 |
| Cobertura de campos | não registrada (banco perdido) |

Cobertura acumulada **real** dos campos continua sendo a da seção 0 (1 snapshot). Os 78 **não** foram consultados: no total, ao menos 11 processos distintos foram consultados em todas as rodadas reais (5 + 6, supondo que a exclusão pela ordem do DJEN tenha funcionado), e 3 retornaram dados.

Limitações novas: processos com centenas de movimentos (831, 388) tornam o snapshot grande; consultas de até 260 s; a campanha completa (73 processos restantes) levaria cerca de 2 a 3 h e exige uma máquina com memória livre.

## 0. Rodada real adicional (2026-11-17, UTC; autorizada pelo usuário; fonte real, banco descartável)
Pré-voo completo antes de qualquer consulta: banco em 127.0.0.1; worker sem privilégio em tabelas e com `42501` em `SELECT` direto e na rotina de exclusão; 11 funções `SECURITY DEFINER` com `search_path` fixo, das quais 9 executáveis pelo worker. Condições: 1 requisição por vez, 30 s entre consultas, 10 min de espera inicial (a última consulta real anterior tinha ~45 min), parada automática em 2 respostas 429, sem SIGKILL, sem repetir consultas.

**Resultados REAIS**
| Medida | Valor |
|---|---|
| Descoberta (DJEN) | 1 requisição (página de 100 comunicações), 22 processos distintos, 5 mantidos; fonte informa 367 comunicações |
| Consultas ao DataJud | 5 |
| Reconsultas internas | 5 (1, 1, 2, 1 e 0) |
| Requisições ao DataJud | ao menos 10 (as tentativas HTTP internas do cliente não são registradas) |
| Erros 429 / timeouts / parciais | 0 / 0 / 0 (nenhuma resposta final com falha) |
| Conclusivas com dados | 1 (18 movimentos, `nivelSigilo` 0) |
| Conclusivas sem resultado | 4 (não encontrados na consulta pública nesta execução) |
| Tempo por consulta | 43,4; 51,0; 69,7; 90,2; 121,8 s (total da rodada: 8,3 min) |
| Itens finais | 1 `CONCLUSIVE_DATA`, 4 `CONCLUSIVE_NOT_FOUND`; execução `COMPLETED`; OAB esvaziada ao encerrar; 1 tentativa por item |

**Campos efetivamente preenchidos no snapshot real** (1 processo; só nomes e contagens foram guardados, nenhum valor):
- Nível do processo, todos preenchidos: `id`, `numeroProcesso`, `tribunal`, `grau`, `sistema`, `formato`, `classe` e `classeCodigo` (TPU), `assuntos` e `assuntosDetalhe` (1 assunto, com código e nome), `orgaoJulgador`, `orgaoJulgadorCodigo`, `orgaoJulgadorCodigoMunicipioIBGE`, `dataAjuizamento`, `dataHoraUltimaAtualizacao`, `nivelSigilo`, `timestamp` (`@timestamp`). `camposAusentes` vazio.
- Movimentos (18): `data`, `codigo` e `descricao` em 18/18; `orgaoJulgador` por movimento em 18/18 (com `codigo` e `nome`); `complementosTabelados` em 10/18 movimentos (11 complementos, todos com `codigo`, `descricao`, `nome` e `valor`).
- Limite: é **um** processo. Não prova que todos os processos tenham o mesmo preenchimento; 4 dos 5 não têm snapshot.

**Preservação após falha posterior (injeção local, 0 requisições externas)**: segunda execução com descoberta local e falha `UNAVAILABLE` injetada nos 5 itens; os 5 ficaram `INCOMPLETE` e o snapshot real conclusivo permaneceu **idêntico (md5 do JSON)**, com a role `juridico_worker` e as funções reais. Amostra: 1 snapshot comparado.

**Queda no meio da chamada**: testada só com fonte simulada (`collection-preservation.test.ts`: chamada em andamento, conexões caem, lease expira, outro worker retoma, conclusivo idêntico). Não foi provocada em chamada real, por instrução.

Observações: a rodada anterior (seção 1) teve 429 e esta não; com 30 s entre consultas e mais de 55 min de silêncio anterior não houve limitação. Isso é uma observação, não uma explicação; o limite do DataJud continua desconhecido. O tempo por consulta (43–122 s) segue alto, e 4 das 5 consultas precisaram de reconsulta interna.

## 1. Resultados REAIS da primeira rodada (DJEN e DataJud públicos; banco local descartável)
Escopo: no máximo 5 processos; 1 consulta por vez; 10 s entre consultas ao DataJud; retenção automática desligada; worker como `juridico_worker`.

| Medida | Valor | Observação |
|---|---|---|
| Descoberta no DJEN | 22 processos distintos em 1 página de 100 comunicações; fonte informa 367 no total | 5 mantidos por limite do teste; os outros 17 descartados em memória |
| Consultas ao DataJud (execução final) | 6 | 1 no primeiro worker, 5 no segundo |
| Reconsultas internas (execução final) | 5 | cada uma é uma requisição HTTP extra; tentativas HTTP internas do cliente não foram registradas |
| Resultado conclusivo com dados | 1 | 18 movimentos, `nivelSigilo` 0 |
| Resultado conclusivo vazio | 4 | a fonte respondeu sem falha e sem partição rejeitada, com 0 resultados |
| Resposta incompleta | 1 | HTTP 429 após 2 reconsultas; o item foi reagendado e concluiu depois |
| Parcial | 0 | |
| Tempo por consulta | 40 a 147 s | 125,1 (com dados); 64,5; 41,5; 40,0; 69,5; 147,5 (a que recebeu 429) |
| Itens finais | 1 `CONCLUSIVE_DATA`, 4 `CONCLUSIVE_NOT_FOUND`, 0 falhos | execução `COMPLETED`; OAB esvaziada ao encerrar |
| Interrupção | SIGKILL aos 74 s | ocorreu **durante a espera entre consultas, antes da requisição HTTP**; novo processo retomou após expirar o lease (60 s), sem repetir a descoberta |
| Tentativas anteriores (defeitos do script de medição) | +4 consultas aos mesmos processos | 2 vazias conclusivas, 1 TIMEOUT e 1 429; total geral: 10 consultas, 9 reconsultas, ao menos 19 requisições |

Leitura correta dos 4 resultados vazios: **não foram encontrados na consulta pública naquela execução**. Isso não permite concluir que os processos não existem.

## 2. Garantias provadas por teste determinístico (fixtures SINTÉTICAS, PostgreSQL descartável, role `juridico_worker`, funções `SECURITY DEFINER` e RLS reais)
Arquivos: `apps/api/test/collection-preservation.test.ts` (13), `collection-schema.test.ts`, `collection-store.contract.test.ts`, `collection-e2e.test.ts`, `snapshot-field-coverage.test.ts`.
- O snapshot conclusivo permanece **idêntico (md5 do JSON)** depois de: TIMEOUT, 429, BAD_GATEWAY, falha permanente, partição rejeitada (sem resultados e com parte dos movimentos), total truncado, resposta vazia após haver dados, registro mais antigo da fonte — com o worker reiniciado (pool, store e `workerId` novos).
- Queda do worker com item reivindicado: o lease impede que outro o pegue; após expirar, novo worker retoma; um worker antigo não consegue registrar por cima.
- O worker não lê tabelas nem executa a rotina de exclusão (`42501`); tenants não enxergam snapshots uns dos outros.
- A forma do snapshot persistido (array de processos; classe, assuntos com código, órgão, IBGE, `@timestamp`, complementos e órgão por movimento; sem JSON bruto) — **para a fixture sintética**.
- O script de validação interpreta o snapshot como **array** e registra apenas nomes de campos e contagens, nunca valores (`apps/api/test/support/snapshot-field-coverage.ts`, testado).

Resultados **simulados** (aceite dos 78 em `collection-e2e.test.ts`): modelo de falhas hipotético, não é medição do CNJ. Cobertura média de 99,1% na 1ª rodada e 100% em até 2 rodadas, 0 degradações, 0 falsos "ausentes" (12 sementes).

## 3. NÃO comprovado
| Ponto | Por quê |
|---|---|
| Se o preenchimento observado vale para os demais processos | Foi verificado em **1** snapshot real (seção 0); os outros 4 retornaram vazio. Falta amostra maior. |
| Preservação do snapshot real diante de falha **real** da fonte | Provada com snapshot real e falha injetada localmente (1 amostra); falha real do DataJud posterior não foi observada. |
| Queda do worker **no meio de uma resposta HTTP real** | Só com fonte simulada; não provocada em chamada real. |
| Limite de requisições do DataJud | Nunca foi medido nem deve ser sondado com carga; houve 429 mesmo com 10 s entre consultas (e com repetição causada por erros do script). |
| Dono das funções `SECURITY DEFINER` em produção | Verificado só no banco de teste (superusuário). Produção não verificada. |
| Duração e taxa de sucesso da coleta dos 78 | Só há projeção simulada. |
| Prazos de retenção (12 e 24 meses) e base legal | Propostas a aprovar; ver `POLITICA-RETENCAO-COLETA.md`. |

## 4. Como repetir a validação real (somente com nova autorização do usuário)
Script: `apps/api/tmp-validacao/` (não versionado). Verificações antes de qualquer rede:
1. `VALIDATION_DRY_RUN=1` executa só o pré-voo local: banco descartável, privilégios do worker, funções e portão de segurança. Sem rede.
2. Sem `VALIDATION_CONFIRM_REAL=AUTORIZADO_PELO_USUARIO` o script se recusa a consultar fontes externas.
3. O worker do script só aceita host 127.0.0.1 e a role `juridico_worker`; o limite é de 5 processos.
4. Relatório gerado em `VALIDATION_OUT/relatorio.json`: contagens e nomes de campos, sem OAB, números de processo ou valores.
Sugestões: `VALIDATION_START_DELAY_MS` longo após qualquer 429 recente e `DATAJUD_MIN_INTERVAL_MS` de 30000 ou mais. A interrupção agora só ocorre com requisição HTTP em andamento (implementado e verificado apenas por tipagem; ainda não exercitado).
