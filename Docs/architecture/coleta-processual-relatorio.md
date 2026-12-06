# Coleta processual: diagnóstico, correções e limites

Escopo: `apps/api/src/modules/legal-integrations`. Fontes: DataJud (CNJ), DJEN/Comunica API e Jurisprudência TJDFT.
Medições feitas em 2026-11-12 contra as fontes reais (somente leitura). Nenhum dado de parte ou advogado consta neste documento.

## A. Diagnóstico inicial
Linha de base (evidência de 29/10/2026, 10 processos obtidos do DJEN): o DataJud devolveu resposta conclusiva em 6 de 10 (4 com dados e 2 vazias sem partição falha); as outras 4 foram parcial, 429, timeout ou parcial com dados.

Causa medida: o cluster público do DataJud rejeita partições de busca (`es_rejected_execution_exception`, fila de 1000 tarefas cheia). A API continua respondendo HTTP 200 com `_shards.failed > 0`, ou 429, ou estoura o tempo. Isso é instabilidade do servidor, não paginação, parsing ou consulta errada. Variações testadas (`term` no `.keyword`, `_source` sem `movimentos`, parâmetro `timeout`) não eliminaram as rejeições; `timeout` chegou a devolver `hits: 0` com partição falha, o pior caso, porque parece "sem processo".

Falhas do nosso lado, comprovadas no código:
- `upstream-http.ts`: nunca repetia timeout; espera fixa de 1,5 s; sem backoff.
- `datajud.client.ts`: detectava resposta parcial mas não consultava de novo.
- `djen.client.ts`: só uma página de 5 itens; não havia coletor paginado.

## B. Fontes pesquisadas
| Fonte | Documentação | Custo/acesso | Entrega | Decisão |
|---|---|---|---|---|
| DataJud API Pública | https://datajud-wiki.cnj.jus.br/api-publica/acesso/ | Gratuita; chave pública publicada na wiki (o CNJ pode trocá-la) | Metadados, classe, assuntos, órgão, movimentos. Sem partes e sem teor; sem processos sigilosos | Mantida; reconsulta adicionada |
| DJEN / Comunica API | OpenAPI **confirmado** em https://comunicaapi.pje.jus.br/swagger/djen.yml (v1.0.4, atualizado 04/03/2026) | Gratuita, sem autenticação nos endpoints de consulta; 20 req por janela (`x-ratelimit-*`); 1 min de espera após 429; usar vários IPs para contornar o limite é considerado abuso | Publicações, partes e advogados, teor, link; cadernos diários completos | Mantida; coletor paginado, filtros e cadernos adicionados |
| Jurisprudência TJDFT | `jurisdf.tjdft.jus.br` | Gratuita, sem autenticação | Ementas, relator, decisão | Sem alteração (estável) |
| MNI 2.2.2 / PJe TJDFT | Orientações MNI (TRF1) e FAQ do CNJ listam o TJDFT com MNI 2.2.2 | Exige credencial/certificado do advogado | Dados processuais e comunicações | **Só viabilidade.** Endereço do WSDL do TJDFT não confirmado. Sem implementação (RF06) |
| Base de dados abertos em lote do DataJud (alternativa à API ao vivo) | Verificada em 12/11/2026: página oficial do TJDFT (só API e painel) e a categoria oficial "Arquivos DataJud" do CNJ, listada pelo endpoint público do portal (id 4640) | Gratuita | **Não há dump de processos/movimentos.** A categoria tem 8 arquivos (7 `.xlsx` e 1 `.docx`, no máximo 531 KB, de 2021 a 2023): parametrização de saneamento, dicionário dos downloads do painel de estatísticas e tabelas de classes. O download do painel entrega indicadores filtrados e a Numeração Única dos processos, não metadados nem movimentos | **Descartada.** Um blog de terceiros afirma que existe um dump em Parquet atualizado semanalmente; não encontrei isso em nenhuma fonte oficial, e o mesmo blog contradiz a documentação oficial (diz que a API não exige chave) |
| Clientes open-source DJEN/DataJud | Busca no GitHub sem resultado confiável | n/a | n/a | Descartado; não há projeto verificável |
| Escritório Digital, consulta pública do PJe | Não investigados a fundo | Consulta pública usa captcha | n/a | Fora do escopo (sem captcha/scraping) |

### Comunica API: schema confirmado (OpenAPI `djen.yml`)
Parâmetros de `GET /api/v1/comunicacao`: `numeroOab`, `ufOab`, `nomeAdvogado`, `nomeParte`, `numeroProcesso`, `dataDisponibilizacaoInicio`/`Fim` (yyyy-mm-dd), `siglaTribunal`, `numeroComunicacao`, `pagina`, `itensPorPagina` (5 ou 100), `orgaoId`, `meio` (`E` edital, `D` diário). **`texto` não é parâmetro de consulta**: só aparece na resposta (a evidência de 29/10 dizia o contrário e estava errada). Consultas por OAB/texto/nome, com 5 ou menos itens por página, com datas diferentes ou com número de processo são truncadas em 10.000 resultados. Outros endpoints públicos: `GET /comunicacao/tribunal` (último envio de cada tribunal), `GET /caderno/{sigla}/{data}/{meio}` e `GET /comunicacao/{hash}/certidao`. `POST /comunicacao`, `DELETE /comunicacao/{id}` e `/login` são de uso exclusivo dos tribunais.

Validado ao vivo (12/11/2026):
- O filtro `numeroProcesso` retorna as comunicações do processo (3, para um processo de teste).
- A janela de datas filtra exatamente: 4 itens entre 01/11 e 12/11, todos dentro da janela; `inicio=fim` devolve o dia (2 itens em 09/11).
- `x-ratelimit-limit` = 20 e `remaining` cai a cada consulta de `/comunicacao`.
- `/comunicacao/tribunal` informa `dataUltimoEnvio` do TJDFT (12/11/2026) e não consome a janela.
- O caderno `TJDFT/2026-11-11/D` tem 11.578 comunicações em 12 arquivos (11,96 MB), baixa em 1,6 s e o **SHA-256 confere** com o informado. Cada arquivo é um JSON `{count, items}` de até 1000 itens, com o mesmo schema de `/comunicacao`. O caderno de editais (`E`) do mesmo dia tem 1.361 comunicações.

Itens **não confirmados** (hipóteses): WSDL do TJDFT para MNI; paginação `search_after` do DataJud (Exemplo 3 da wiki, ainda não testada); limite de requisições vigente do DataJud (termos beta de 2023 citam 120 por minuto); política de LGPD para persistir cadernos.

## C. Alterações
- `datajud.client.ts`: `searchByNumber` reconsulta quando a resposta é incompleta (partição rejeitada, 429, 5xx, timeout, rede), com espera exponencial e jitter; não repete 400/401/403/JSON inválido; mantém o melhor resultado e nunca troca dado por vazio. Novos `isConclusive` e campo opcional `reconsultas`.
- `lab.config.ts`: `DATAJUD_INCOMPLETE_RETRIES` (padrão 2) e `DATAJUD_RETRY_DELAY_MS` (padrão 4000), opcionais no tipo para compatibilidade.
- `djen.client.ts`: novo `collect()` paginado, em série, com pausa, que para na primeira falha (sem insistir após 429), deduplica por id e só marca `completa` quando leu tudo sem falha e sem truncamento de 10.000. `search()` mantém o contrato (extraída a função privada `fetchPage`).
- `djen.client.ts` (confirmado pelo OpenAPI): filtros opcionais `numeroProcesso`, `dataInicio`/`dataFim` e `meio` no schema (aditivos; a regra mínima agora aceita OAB+UF, nome **ou** número do processo); `collect()` para ao esgotar a janela de taxa (`x-ratelimit-remaining ≤ 1`, motivo `limite-de-taxa`, com `proximaPagina` para retomar); `ultimoEnvio()` (data do último envio do TJDFT); `cadernoInfo()` e `baixarCaderno()` (caderno diário completo, com conferência de tamanho e SHA-256). O download devolve só bytes e não interpreta nem persiste o conteúdo.
- `legal-integrations.test.ts`: testes novos para reconsulta, coletor, filtros e caderno. `.env.example`: variáveis novas.
- Nenhuma mudança em Android, web, login, banco, migrations ou contratos HTTP.

## D. Resultados comparativos (reais)
DataJud, mesmos 10 processos:
| Métrica | Antes | Depois |
|---|---|---|
| Respostas conclusivas | 6 | 9 |
| Processos com dados | 5 (1 parcial) | 6 (1 parcial) |
| Falhas sem resposta (429/timeout) | 2 | 0 |
| Parcial sem dados | 1 | 0 |
| Movimentos recuperados | 774 | 792 |

**Atenção: a tabela acima é a rodada A, uma única amostra favorável.** Repetida no mesmo dia com o mesmo código (rodada B), o resultado foi pior:

| Métrica | 29/10 (sem reconsulta) | Rodada A (12/11) | Rodada B (12/11) |
|---|---|---|---|
| Respostas conclusivas | 6 de 10 | 9 de 10 | **7 de 10** |
| Falhas sem resposta (429/timeout) | 2 | 0 | 2 |
| Parcial | 2 | 1 | 1 |
| Movimentos recuperados | 774 | 792 | 233 |

Na rodada B o processo 7 voltou parcial (27 de 415 movimentos) e o processo 8 deu 429 em todas as tentativas; o processo 2 estourou o tempo. Todos ficaram sinalizados como incompletos, sem afirmar ausência. Tempo por consulta: 27–178 s, contra 32–71 s antes.

Leitura honesta: a reconsulta ajuda em média (7 a 9 conclusivas contra 6 na única medição sem ela), mas a variação entre rodadas é maior que o ganho, e a linha de base também é uma única amostra. **Não há como afirmar uma melhora estável com estes dados**; a taxa de sucesso depende da carga do cluster do CNJ no momento. O que a mudança garante é a sinalização: uma resposta incompleta nunca é apresentada como "processo inexistente".

DJEN, mesma OAB da evidência: 367 comunicações e 78 processos distintos em 4 requisições (100 por página, 14,6 s, todas HTTP 200), contra 10 comunicações e 10 processos na evidência (73 requisições seriam necessárias com 5 por página). O total subiu de 362 para 367 por novas publicações.

### Alternativas do DataJud testadas e descartadas (12/11/2026)
Todas em série, sobre os mesmos 10 processos, sem consultas concorrentes (exceto onde indicado).
| Alternativa | Resultado | Decisão |
|---|---|---|
| `term` em `numeroProcesso.keyword` em vez de `match` | Mesma taxa de rejeição de partições | Descartada |
| `_source` sem `movimentos` (resposta enxuta) | Também rejeitada (504, 429, parcial); não reduziu a falha | Descartada |
| Parâmetro `timeout` do Elasticsearch | Devolveu `hits: 0` com partição falha (parece "sem processo") | Descartada |
| Lote (`terms` com os 10 números numa só requisição), sondagem isolada, timeout 120 s | Completa: 2 de 3 conclusivas (6 processos, 792 movimentos); enxuta: 0 de 3 | Insuficiente |
| Lote pelo cliente com reconsulta, timeout 60 s | 0 de 3 conclusivas (4 processos/213 movimentos parciais; um timeout) | Descartada |
| Lote pelo cliente com reconsulta, timeout 120 s | 0 de 3 conclusivas (parciais com 4/213, 2/45 e 4/213) | **Descartada e removida do código** |
| Espera entre reconsultas de 15 s em vez de 4 s (2 processos problemáticos × 2 repetições, ordem alternada) | 15 s: 4 de 4 conclusivas, 638 s somados; 4 s: 3 de 4, 340 s. Diferença de um caso, com resultado invertido entre repetições para um dos processos | **Padrão mantido em 4 s.** 15 s fica como opção (`DATAJUD_RETRY_DELAY_MS`), com custo de quase o dobro do tempo; não é melhoria comprovada |
| Paginação `search_after` (ordenação por `@timestamp`, `size: 1`) | Duas tentativas inconclusivas: 429 na primeira; na segunda, 200 com 2 partições falhas e sem documentos | **Não confirmada ao vivo.** Documentada na wiki (Exemplo 3), mas desnecessária para consulta por número, que cabe em um `size` |
Conclusão: o lote é pior que as consultas individuais (9 de 10 conclusivas) e o timeout não é a causa principal, pois os resultados parciais se repetiram com 120 s. Ressalva: a rodada 1 da primeira medição do lote (60 s) coincidiu com uma sondagem minha em andamento (carga concorrente) e não foi usada como evidência.

## E. Verificações
- `vitest` da API: 58/58 (46 de `legal-integrations` e a suíte com PostgreSQL embutido), executado após remover o código do lote.
- `typecheck` e `lint` da API: sem erros. `npm run build` do workspace: concluído.
- Regressões conhecidas: nenhuma nos testes. Risco operacional: reconsultas aumentam a carga sobre a fonte; ajustar `DATAJUD_INCOMPLETE_RETRIES` se o CNJ limitar.

## F. Pendências e limites
- Processos **sem comunicação publicada** não aparecem por OAB: não há fonte gratuita encontrada que liste todos os processos de um advogado.
- Partes e advogados só vêm do DJEN; o DataJud não os traz. Processos sigilosos ficam restritos aos metadados.
- 4 dos 10 números não constam no DataJud (resposta conclusiva vazia); um deles é de precatório com sigilo no DJEN.
- **Movimentos do DataJud só pela API ao vivo.** Não há base em lote oficial verificável (ver B). Enquanto isso, a confiabilidade depende da reconsulta e da sinalização de resposta incompleta; uma solução estável exigiria agendar consultas fora do horário de pico e guardar o último resultado conclusivo por processo (cache), o que envolve persistência e decisão de LGPD.
- Itensporpágina=100 no DJEN é opcional (`collect`); o padrão continua 5 por minimização de dados. Decidir a política.
- Os termos de uso do CNJ proíbem coletar dados pessoais de terceiros sem consentimento: revisar com a equipe antes de persistir partes ou advogados (LGPD).
- MNI/PJe: depende de credenciamento e do endereço do WSDL do TJDFT; qualquer consulta de teor pode provocar Tomada de Ciência (RF06) e exige trava e autorização específicas.
- Prazos continuam provisórios; a coleta não calcula Prazo Fatal. Falta o calendário de Dias Úteis Forenses do TJDFT.
- Melhorias futuras: persistir coletas (migration aditiva), agendar a coleta respeitando 20 req/janela, cache por processo.

## G. Coleta assíncrona e persistente (implementação)
Decisão e desenho: `adr/011-coleta-processual-fila-postgres.md`. Política de dados: `POLITICA-RETENCAO-COLETA.md`.
- **Campos preservados** (`datajud.client.ts`): `complementosTabelados`, `orgaoJulgador` por movimento, códigos TPU de classe/assunto/órgão, código IBGE do município e `@timestamp`, todos aditivos.
- **Fila no PostgreSQL** (`collection_runs`, `collection_items`, `tracked_processes`), worker só por funções `SECURITY DEFINER`.
- **Descoberta pelo DJEN** a 100 itens por página, uma página por vez, com checkpoint; só número e data de publicação são mantidos.
- **DataJud em série**: intervalo mínimo configurável, disjuntor com pausa persistida, backoff por item, sem sondar limites.
- **Resultado conclusivo preservado**: parcial, vazio, falha ou fonte mais antiga não o substituem (regra em TS e trava no banco).
- **API** (desligada por padrão): `POST /v1/lab/coleta` (202), `GET /v1/lab/coleta/:id`, `GET /v1/lab/coleta/:id/itens`, `POST /v1/lab/coleta/:id/retomar`.

### Resultados da validação
**SIMULADOS** (nenhuma fonte externa consultada; modelo de falhas é hipótese): 78 processos, 12 sementes, cobertura média de 99,1% na 1ª rodada e 100% em até 2 rodadas, 0 degradações, 0 falsos "ausentes". Detalhes e limites no relatório de entrega.
**REAIS**: a coleta dos 78 NÃO foi executada. Há medições reais anteriores (seção D, 10 processos) e a validação controlada de 5 processos descrita na seção H.

## H. Validação controlada com 5 processos (2026-11-16, banco local descartável)
Escopo: DJEN + DataJud reais, no máximo 5 processos, Postgres embutido e descartável (127.0.0.1, apagado ao final), role `juridico_worker` sem grants em tabelas, 1 consulta por vez, 10 s entre consultas ao DataJud, retenção automática desligada. Nenhum dado de produção. Os números abaixo vêm do log do worker e do banco da execução final; o banco foi apagado, então o **conteúdo do snapshot real não está mais disponível**.

**Definições (para não misturar contagens)**
- *Consulta*: uma chamada de `searchByNumber` feita pelo orquestrador para um item.
- *Reconsulta interna*: nova requisição feita dentro de uma consulta pelo cliente do DataJud (resposta incompleta). Cada reconsulta é uma requisição HTTP adicional à fonte.
- *Item*: um processo dentro de uma execução. *Tentativa*: vezes em que o item foi reivindicado; um item reivindicado por worker que caiu conta uma tentativa sem consulta concluída.
- *Resultado vazio*: a fonte respondeu sem falha e sem partição rejeitada, com 0 resultados. **Não significa que o processo não exista**: significa apenas que não foi encontrado na consulta pública naquela execução.

**Execução final (a que gerou os números)**
| Medida | Valor |
|---|---|
| Processos descobertos no DJEN | 22 distintos em 1 página de 100 comunicações (fonte informa 367 comunicações no total); 5 mantidos por limite do teste |
| Itens da execução | 5 |
| Consultas ao DataJud | 6 (1 no 1º worker + 5 no 2º) |
| Reconsultas internas | 5 (2 + 2 + 1 em três consultas) |
| Requisições mínimas ao DataJud | 11 (as tentativas HTTP internas do cliente não foram registradas) |
| Consultas conclusivas com dados | 1 (18 movimentos, `nivelSigilo` 0) |
| Consultas conclusivas sem resultado | 4 |
| Consultas incompletas | 1 (HTTP 429, depois de 2 reconsultas); o item foi reagendado e concluiu em nova tentativa |
| Parciais | 0 |
| Itens finais | 1 `CONCLUSIVE_DATA`, 4 `CONCLUSIVE_NOT_FOUND`, 0 falhos; execução `COMPLETED` |
| Tempo por consulta (s) | 125,1 (com dados, 2 reconsultas); 64,5; 41,5; 40,0; 69,5; e 147,5 na consulta que recebeu 429 |

**Tentativas anteriores do mesmo teste (falhas do meu script de medição, não do sistema)**: mais 4 consultas aos mesmos ≤5 processos: 2 conclusivas sem resultado (94,4 s e 52,7 s) e 2 incompletas (TIMEOUT em 193,8 s e 429 em 186,1 s, cada uma com 2 reconsultas). Somando tudo: 10 consultas, 9 reconsultas internas, ao menos 19 requisições. Essa repetição pode ter contribuído para os 429.

**Interrupção e retomada**: o 1º worker levou SIGKILL aos 74 s, com 1 item concluído, 1 reivindicado e 3 pendentes. A queda ocorreu **durante a espera do intervalo entre consultas, antes da requisição HTTP** do item reivindicado; não houve queda no meio de uma resposta real. Após a expiração do lease (60 s) um novo processo retomou da fila, sem repetir a descoberta, e a execução concluiu.

**Não comprovado nesta validação real**: quais campos o DataJud preenche (o script leu o snapshot no formato errado e o banco foi apagado); a preservação do conclusivo diante de falha posterior (a execução simulada terminou com itens pendentes). Essas garantias estão cobertas apenas pelos testes determinísticos com fixtures sintéticas (`apps/api/test/collection-preservation.test.ts`).

### H.1 Rodada real adicional (2026-11-17)
5 consultas, 5 reconsultas internas (≥10 requisições), 0 erros 429/timeout/parcial, 1 conclusiva com dados (18 movimentos) e 4 conclusivas sem resultado (não encontradas na consulta pública nesta execução). Campos reais preenchidos, incluindo `complementosTabelados` (10/18 movimentos), órgão por movimento (18/18), códigos TPU e `@timestamp`, e a preservação do snapshot após falha injetada localmente estão detalhados em `VALIDACAO-COLETA-CONTROLADA.md`, seção 0.
