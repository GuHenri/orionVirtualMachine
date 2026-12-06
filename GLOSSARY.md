# Glossário do Domínio — Orion Jurídico / Juriscope

Linguagem ubíqua oficial do projeto **Orion Jurídico / Juriscope**. Todos os desenvolvedores (Gustavo, Ígor e João Gabriel) e agentes de IA (**Claude Code** e **Gemini / Antigravity**) devem utilizar exatamente estes termos canônicos no código, bancos de dados, APIs, testes, issues, ADRs e conversas.

---

## 1. Domínio Jurídico e Prazos Processuais (CPC / TJDFT)

**Publicação Judicial** (`JudicialPublication`):
Ato oficial disponibilizado no Diário Administrativo/Eletrônico do TJDFT vinculado ao número de inscrição da OAB do advogado, cujo teor dá publicidade a despachos, decisões ou intimações.
_Evitar_: recorte, notícia do processo, aviso do diário.

**Data de Disponibilização — D0** (`AvailabilityDate`):
Data em que a **Publicação Judicial** é exibida no Diário Administrativo do TJDFT. Não é o dia da publicação oficial nem o dia de início da contagem.
_Evitar_: data de lançamento, data de captura, data do diário.

**Data de Publicação Oficial — D1** (`PublicationDate`):
Primeiro dia útil forense subsequente à **Data de Disponibilização (D0)**, conforme regra do Código de Processo Civil (CPC).
_Evitar_: data de divulgação, dia zero do prazo.

**Início do Prazo — D2** (`DeadlineStartDate`):
Primeiro dia útil forense subsequente à **Data de Publicação Oficial (D1)**, momento em que se inicia efetivamente o cômputo dos dias úteis do prazo processual.
_Evitar_: início da publicação, dia da intimação.

**Prazo Fatal** (`FatalDeadline`):
Data limite (último dia útil forense do prazo legal ou judicial) para o protocolo da manifestação ou petição nos autos sob pena de preclusão.
_Evitar_: vencimento simples, data limite genérica, deadline.

**Dia Útil Forense** (`ForensicBusinessDay`):
Dia em que há expediente normal no **TJDFT**, excluindo sábados, domingos, feriados nacionais/distritais e suspensões de expediente determinadas por portaria do tribunal ou resolução do CNJ.
_Evitar_: dia comercial, dia útil bancário.

**Tomada de Ciência** (`FormalAcknowledgment`):
Ato formal realizado no **PJe** pelo qual o advogado declara ciência de uma decisão ou intimação, podendo deflagrar imediatamente a contagem do prazo antes da publicação no diário. Exige trava de segurança e confirmação explícita (**RF06**).
_Evitar_: leitura do processo, visualização de andamento, clique de ciência.

**Segredo de Justiça** (`JudicialSecrecy`):
Regime de sigilo legal que restringe o acesso à íntegra dos autos no **PJe** a advogados previamente habilitados. Processos sob este regime devem ter o processamento restrito aos metadados públicos da **Publicação Judicial** até a habilitação (**RF09**).
_Evitar_: processo privado, processo oculto, processo bloqueado.

**Andamento Processual** (`CaseMovement`):
Evento cronológico registrado na linha do tempo de um processo no **PJe** (ex.: conclusão ao juiz, juntada de petição, expedição de mandado).
_Evitar_: atualização, log do processo, histórico.
**Coleta Processual** (`ProcessCollection`):
Execução assíncrona que descobre, pelo DJEN, os processos ligados à OAB do escritório e consulta cada um, em série, no DataJud, guardando o último resultado válido. Pode ser completa (`FULL`) ou incremental (`INCREMENTAL`) e é retomável após falha ou pausa.
_Evitar_: sincronização, scraping, importação em lote.

**Processo Acompanhado** (`TrackedProcess`):
Processo do TJDFT que o DJEN listou para o escritório e para o qual se guarda o último **Resultado Conclusivo** do DataJud. A existência da linha não afirma que o processo exista no DataJud.
_Evitar_: processo monitorado, processo cadastrado.

**Resultado Conclusivo** (`ConclusiveResult`):
Resposta do DataJud sem falha e sem partição rejeitada, com dados (`CONCLUSIVE_DATA`) ou vazia (`CONCLUSIVE_NOT_FOUND`, ausência confirmada pela fonte). Só um resultado conclusivo substitui outro; nenhuma falha posterior o apaga ou rebaixa.
_Evitar_: resposta ok, sucesso (HTTP 200 sozinho não é conclusivo).

**Resposta Incompleta** (`IncompleteResult`):
Resposta que não permite afirmar presença nem ausência do processo: partição rejeitada com HTTP 200, 429, timeout, 5xx ou resultado truncado. Nunca é tratada como "processo inexistente".
_Evitar_: erro, falha parcial, resposta vazia.

**Minuta de Petição** (`PetitionDraft`):
Rascunho estruturado de manifestação processual gerado com auxílio cognitivo da IA a partir do teor da decisão judicial, sempre sujeito à revisão, edição e validação humana do advogado (**RF08**).
_Evitar_: petição automática, peça final, resposta da IA.

**Calendário Forense** (`ForensicCalendar`):
Conjunto versionado de eventos oficiais (feriados, recessos, pontos facultativos, suspensões de prazo) de um tribunal, cada um com norma, fonte (URL) e data de verificação, mais as regras por período (art. 220 do CPC). Um evento tem efeito sobre a contagem e sobre o vencimento classificado como `SUSPENDS`, `NONE` ou `UNVERIFIED`; ano sem calendário validado é lacuna (`CALENDAR_GAP`), nunca presumido.
_Evitar_: tabela de feriados, agenda do tribunal, API de feriados.

**Candidato a Prazo** (`DeadlineCandidate`):
Resultado da leitura textual de uma **Publicação Judicial** que indica uma possível obrigação com duração (`POTENTIAL`, `EXPLICIT_DURATION`, `REQUIRES_REVIEW`, `NO_DEADLINE_IDENTIFIED`, `UNSUPPORTED_RULE`). Não é prazo: o teor não prova a quem o prazo se dirige, então nunca é aplicável sem revisão humana.
_Evitar_: prazo extraído, prazo detectado, prazo da IA.

**Prazo Sugerido** (`SuggestedDeadline`):
Vencimento calculado pelo motor determinístico a partir de um candidato, sempre `isFinal: false`. Fica em `SUGGESTED` ou `PENDING_REVIEW` até decisão do advogado e nunca é apresentado como **Prazo Fatal**.
_Evitar_: prazo calculado, prazo automático, vencimento final.

**Prazo Confirmado** (`ConfirmedDeadline`):
Prazo cujo vencimento foi aceito (`CONFIRMED`, cálculo do sistema sem pendência) ou informado (`CORRECTED`, origem `HUMAN_MANUAL`) por um advogado, com quem, quando e fundamento registrados. Não é alterado por novos cálculos: estes só geram indicação de revisão (`needsReview`).
_Evitar_: prazo aprovado, prazo validado pelo sistema (um vencimento `HUMAN_MANUAL` nunca é validado pelo sistema).

**Destinatário do Prazo** (`RecipientAssessment`):
Classificação por evidências de a quem uma publicação dirige a ordem: `CONFIRMED` (apenas "evidências consistentes de destinatário"), `PROBABLE`, `UNIDENTIFIED`, `THIRD_PARTY`, `CONFLICTING`. Nunca prova habilitação nos autos nem confirma o prazo; a presença da OAB na publicação e a declaração humana de polo, isoladas, não bastam.
_Evitar_: advogado confirmado, prazo do advogado, dono do prazo.

**Vínculo de Representação** (`ProcessRepresentation`):
Declaração HUMANA do polo representado por um **Advogado Monitorado** em um processo, com correção por substituição e auditoria. Não comprova habilitação, não concede acesso a processos e é gerida pela capability `representation:manage`.
_Evitar_: habilitação, procuração, permissão no processo.

**Advogado Monitorado** (`MonitoredAdvocate`):
Identidade profissional (UF + OAB) acompanhada pelo escritório, guardada apenas como HMAC por tenant (sem a OAB).
_Evitar_: OAB cadastrada, usuário do processo.

**Aviso Informativo** (`InformativeNotice`):
Indicação do catálogo de regras de que um ato (sentença, acórdão) pode abrir um prazo recursal, com janela potencial condicionada visível só no detalhe. Não é prazo, não é **Prazo Sugerido** e nunca gera alerta de vencimento.
_Evitar_: prazo recursal, prazo de apelação sugerido.

**Expectativa de Prazo** (`DeadlineExpectation`):
Registro de que um prazo está condicionado a evento futuro e AINDA NÃO começou. Não guarda data presumida; o evento só vira marco se comprovado (fonte, referência, data) e confirmado por pessoa. Movimentação do DataJud é só indício.
_Evitar_: prazo futuro, prazo agendado.

---

## 2. Superfícies do Produto e Fluxo do Escritório (Orion Jurídico)

**Legal Mission Control**:
Painel gerencial de priorização diária que destaca **Publicações Judiciais** pendentes de triagem, alertas preventivos (48h e 3 dias antes do **Prazo Fatal**) e tutelas de urgência.
_Evitar_: home page, tela inicial, painel de avisos.

**Client & Matter Cockpit**:
Visão consolidada do cliente, assunto ou processo judicial (organizado por circunscrição/fórum do TJDFT), reunindo partes (polo ativo/passivo), linha do tempo de **Andamentos Processuais**, prazos e documentos.
_Evitar_: ficha do processo, página de detalhes, tela do cliente.

**Legal Decision Workspace**:
Ambiente contextual de análise onde a IA fragmenta decisões judiciais extensas (destacando comandos do magistrado e prazos expressos — **RF07**), apoia a geração de **Minutas de Petição** e registra a trilha de auditoria da decisão humana.
_Evitar_: chat de IA, tela de peticionamento, editor de texto.

**Resumo Processual** (`ProcessSummary`):
Primeira seção da análise com IA no **Legal Decision Workspace**: responde "o que está acontecendo neste processo?" com visão geral, **Fase Processual Provável**, situação atual, acontecimentos relevantes e limitações das fontes. Toda afirmação cita a fonte; é rascunho sujeito a revisão humana.
_Evitar_: parecer, relatório do processo, resumo oficial.

**Sugestões Assistidas** (`AssistedSuggestions`):
Segunda seção da análise com IA: responde "o que o advogado pode fazer a respeito?" com próximas ações priorizadas, obrigações (com o prazo mencionado para cada uma), riscos e triagem sugerida, considerando o polo do **Vínculo de Representação** quando informado. Nunca confirma aplicabilidade nem calcula a data do prazo (a data é do motor determinístico).
_Evitar_: recomendação jurídica, decisão da IA, providência obrigatória.

**Contexto Automático da Análise** (`OrionAnalysisContext`):
Insumo da análise com IA montado pelo próprio Orion a partir do que ele já guarda: movimentações e metadados do snapshot do DataJud, polo do **Vínculo de Representação** ativo e prazos já registrados. Seleciona as movimentações relevantes (sem mero expediente) dentro dos limites da camada gratuita. O teor de publicações não é guardado pelo Orion (ADR 013) e só entra quando o advogado o informa no pedido.
_Evitar_: dossiê do processo, cópia dos autos.

**Análise Reaproveitada**:
Análise idêntica (mesmo escritório, processo, contexto e versão do prompt) gerada há pouco e devolvida sem nova chamada ao provedor. O reaproveitamento é auditado e o advogado pode pedir uma nova análise.
_Evitar_: cache da IA, resposta salva do modelo.

**Fase Processual Provável** (`ProcessStage`):
Classificação genérica, válida para qualquer classe e rito, que a IA sugere com justificativa: `INICIAL`, `INSTRUCAO`, `DECISAO`, `RECURSAL`, `CUMPRIMENTO_OU_EXECUCAO`, `SUSPENSO`, `ENCERRADO` ou `INDETERMINADA` (quando as fontes não permitem dizer).
_Evitar_: fase do procedimento comum, status do processo no tribunal.

**Status de Triagem** (`TriageStatus`):
Estado do item na esteira interna do escritório (**RF05**):
- `NOVO` (`NEW`): recém-capturado, aguarda classificação.
- `EM_ANALISE` (`IN_REVIEW`): em avaliação ou elaboração de minuta pelo advogado.
- `PRAZO_CUMPRIDO` (`FULFILLED`): manifestação protocolada e validada.
- `CIENTE_SEM_MANIFESTACAO` (`ACKNOWLEDGED_NO_ACTION`): analisado, sem exigência de peticionamento.
- `ARQUIVADO` (`ARCHIVED`): sem interesse processual ativo, removido da visão principal de pendências.
_Evitar_: status da tarefa, coluna do kanban, estado do ticket.

---

**Identidade Global** (`Identity`):
Credencial única de uma pessoa (e-mail e senha), acima dos usuários por escritório. Um usuário de escritório (`User`) pode estar ligado a uma identidade; contas antigas migram na primeira autenticação.
_Evitar_: conta global, login único.

**Espaço Individual** (`IndividualWorkspace`):
Escritório (tenant) criado automaticamente no autocadastro de um advogado, onde ele opera sozinho até receber convites para escritórios existentes.
_Evitar_: escritório pessoal, tenant solo.

**Pedido de Verificação da OAB** (`OabClaim`):
Reivindicação de uma inscrição OAB por uma identidade. Nasce em `PENDING_IDENTITY_VERIFICATION` (conta ativa como OAB autodeclarada após confirmar o e-mail) e só vira `VERIFIED` por revisão independente com evidência; a declaração de titularidade e o e-mail confirmado são pré-requisitos, nunca provas.
_Evitar_: validação da OAB, cadastro aprovado.

**OAB Confirmada no Cadastro** (`NameConfirmedOab`):
Inscrição OAB cujo nome associado foi exibido e confirmado pela própria pessoa no cadastro, com e-mail confirmado. A conta fica ativa com o perfil completo do espaço individual (ADR 017). Não é prova de titularidade: a verificação independente pode revogá-la.
_Evitar_: OAB validada oficialmente, conta aprovada.

**OAB Autodeclarada** (`SelfDeclaredOab`):
Perfil restrito (ver e simular) que, desde o ADR 017, só se aplica quando a inscrição informada já foi verificada para outra identidade; dura até a revisão independente.
_Evitar_: OAB validada, conta aprovada.

**Identidade Profissional Verificada** (`VerifiedProfessionalIdentity`):
Titularidade da inscrição OAB comprovada por revisão independente, com evidência registrada e trilha de auditoria. Só ela libera operações que exigem representação comprovada.
_Evitar_: login verificado, e-mail confirmado.

**Revisor de Verificação** (`PlatformReviewer`):
Papel de plataforma (não é capability de tenant) que registra evidências e decide pedidos de verificação, sempre com justificativa e trilha de auditoria.
_Evitar_: administrador, moderador.

## 3. Vocabulário de Arquitetura e Engenharia (Deep Modules & Fluxo)

**Módulo** (`Module`):
Qualquer unidade com uma **Interface** e uma **Implementação** (função, classe, pacote ou fatia vertical).
_Evitar_: componente genérico, serviço solto, helper.

**Interface** (`Interface`):
Tudo o que um chamador precisa saber para usar um **Módulo** corretamente: assinatura de tipos, invariantes, modos de erro e pré-condições.

**Profundidade** (`Depth`):
Alavancagem na **Interface**. Um módulo é **profundo** (*deep module*) quando esconde muita lógica de negócio complexa (ex.: cálculo completo de **Prazo Fatal** segundo o CPC e calendário do TJDFT) atrás de uma interface simples e pequena. Um módulo é **raso** (*shallow*) quando sua interface é quase tão complexa quanto sua implementação.

**Costura** (`Seam`):
Ponto arquitetural onde é possível observar o comportamento em testes ou alterar dependências (via **Adapters**) sem modificar o código interno do módulo. Testes automatizados devem viver nas **Costuras** pré-acordadas.

**Adaptador** (`Adapter`):
Implementação concreta que satisfaz uma **Interface** em uma **Costura** (ex.: `TjdftSoapAdapter` para produção vs. `InMemoryTjdftAdapter` para testes). Regra: 1 adaptador = costura hipotética; 2 adaptadores = costura real.

**Fatia Vertical / Tracer Bullet** (`VerticalSlice`):
Unidade de trabalho ou ticket que corta uma funcionalidade estreita, mas **completa**, ponta a ponta (domínio, persistência, API, UI e testes), entregando comportamento verificável de forma independente e permitindo trabalho paralelo entre desenvolvedores sem bloqueios horizontais.


**Monitoramento Contínuo** (`ProcessMonitoring`):
Consulta periódica e automática de DJEN (padrão 15 min) e DataJud (padrão 6 h) para os processos do titular, que roda sem o usuário conectado e só existe com **opt-in** explícito. O relógio de cada fonte fica salvo no banco; ao ligar o sistema ou abrir o Mission Control, o que venceu roda na hora (ADR 018).

**Linha de Base** (`MonitoringBaseline`):
Primeira varredura do DJEN de um escritório: ingere e registra as publicações existentes, mas não gera aviso. Só publicação posterior a ela avisa.

**Atualização Antecipada** (`EarlyDatajudRefresh`):
Consulta imediata de um processo ao DataJud disparada por publicação nova no DJEN, sem esperar o ciclo de 6 h e sem atrasar o aviso.
