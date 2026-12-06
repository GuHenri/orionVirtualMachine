# TESTES — Orion Jurídico

Registro das verificações do MVP. Gestão dos casos no [Qase.io, projeto ORION](https://app.qase.io/project/ORION); os
relatórios completos (passos, resultado esperado e resultado obtido de cada caso) estão em PDF em
[`entregas/qase/`](../entregas/qase/). As Test Runs do plano gratuito do Qase expiram: os PDFs são o registro permanente.

## Resumo

| Test Run | Data | Casos | Aprovados | Reprovados | Relatório |
| --- | --- | ---: | ---: | ---: | --- |
| 1. Testes Internos (desenvolvedores) | 09/11/2026 | 25 | 25 | 0 | [PDF](../entregas/qase/test-run-1-testes-internos.pdf) |
| 2. Testes Alfa (MVP em ambiente fechado) | 09/11/2026 | 17 | 17 | 0 | [PDF](../entregas/qase/test-run-2-testes-alfa.pdf) |
| 3. Bateria final: cenários negativos (commit `ed8fcac`) | 02/12/2026 | 17 | 17 | 0 | [PDF](../entregas/qase/test-run-3-bateria-final.pdf) |
| 4. Aplicativo Android em emulador | 02/12/2026 | 4 | 4 | 0 | [Log da execução](testes/app-android-emulador.txt) |
| **Total** | | **63** | **63** | **0** | |

![Lista das quatro Test Runs no Qase.io](prints/qase-test-runs.png)

**Testes Beta (ambiente aberto):** não executados até 02/12/2026; dependem da publicação do ambiente de demonstração.

## Numeração dos requisitos e cobertura

Os códigos RF/RNF desta página seguem o documento de projeto e o [`REQUISITOS.md`](../REQUISITOS.md). Nessa numeração, **RF009 é a
tomada de ciência no PJe** e o **segredo de justiça é tratado pelo RF018**. Por isso os casos ORION-48, ORION-49 e ORION-54 e os
testes de sigilo aparecem aqui com RF018. Os títulos desses casos no Qase (e nos PDFs de `entregas/qase/`) e vários nomes de
testes e comentários do código ainda dizem "RF009" ou "RF09": é a numeração antiga da
[ata de requisitos](institutional/reunioes/ATA_REQUISITOS_JURISCOPE.md), em que RF09 era o segredo de justiça. Os nomes dos testes
foram mantidos como estão no código.

**Requisitos sem teste:**

- **RF009 (tomada de ciência) e RF010 (documentos):** a funcionalidade não está implementada (a API não tem trava de ciência nem
  módulo de documentos; `documents` é apenas um módulo reservado). Do RF010 existe só a invariante de domínio "documento
  arquivado é imutável" (ORION-26), que não prova o requisito de armazenar documentos com versões.
- **Pós-MVP:** RF014, RF015, RNF002 e RNF004.
- **Sem medição registrada:** o limite de 2 segundos do RNF001 não tem teste de desempenho, e o RNF003 (WCAG 2.2 AA) só é
  exercitado pelos testes de interface (ORION-20), sem auditoria de acessibilidade.

## Suíte automatizada em 02/12/2026 (commit `ed8fcac`)

Node 22.23.5, PostgreSQL 16 embutido, Windows 11, sem Docker.

| Workspace | Testes | Aprovados | Falhas | Ignorados |
| --- | ---: | ---: | ---: | ---: |
| `apps/api` | 580 | 580 | 0 | 0 |
| `apps/web` | 209 | 209 | 0 | 0 |
| `apps/worker` | 24 | 24 | 0 | 0 |
| `packages/domain` | 186 | 186 | 0 | 0 |
| `packages/contracts`, `config`, `security` | 21 | 21 | 0 | 0 |
| **Total** | **1020** | **1020** | **0** | **0** |

Reproduzir: `npm ci && npm run typecheck && npm run lint && npm test && npm run secret-scan`.

## Aplicativo Android (RF019 e RF020)

Quatro casos manuais do Qase (suíte 09) executados por [`casos-manuais.sh`](../mobile/android/casos-manuais.sh) em
emulador API 34, no workflow [`android-casos`](../.github/workflows/android-casos.yml). **A sessão é simulada: o login
com conta Google não é exercitado.**

| Caso | Cenário | Resultado |
| --- | --- | --- |
| ORION-56 | [RF019] Registrar, alterar e excluir lembrete de prazo válido | Aprovado |
| ORION-57 | [RF019] Negativo: número de processo fora do padrão CNJ do TJDFT | Aprovado |
| ORION-58 | [RF019] Negativo: lembrete sem descrição ou sem data | Aprovado |
| ORION-59 | [RF020] Consultar o resumo de lembretes de prazo | Aprovado |

![Telas do aplicativo capturadas durante a execução](prints/app-android.png)

### Versão 0.3.0 (verificação local em 05/12/2026)

O app atual é a 0.3.4 (`versionName` em `mobile/android/app/build.gradle.kts`); esta verificação foi registrada na 0.3.0; as versões seguintes não têm registro próprio aqui. Emulador API 34, compilação de debug, API e site rodando localmente com dados sintéticos. Não é uma Test Run do Qase, e o
log e as imagens acima continuam sendo os da execução de 02/12/2026.

| Verificação | Resultado |
| --- | --- |
| ORION-56 a 59, compilação sem `ORION_WEB_URL` | 4 de 4 aprovados |
| ORION-56 a 59, compilação com `ORION_WEB_URL` | 4 de 4 aprovados |
| Atualização da 0.2.0 para a 0.3.0 | lembrete preservado |
| Sistema: entrar, navegar, voltar, reabrir com a sessão, sem conexão e tentar de novo, sair | aprovado |
| Link externo abre fora do app; nenhuma ponte JavaScript exposta | aprovado |
| Regras de endereço (`Enderecos.java`), conferidas em Java puro | 22 de 22 |
| Login com conta Google, aparelho físico e AAB assinado | **não executados** |

`casos-manuais.sh` mudou apenas para tocar em "Lembretes" ao reiniciar; as verificações são as mesmas.

## Casos das Test Runs

### Test Run 1 — Testes Internos (25)

| Caso (Qase) | Requisito e cenário | Resultado |
| --- | --- | --- |
| ORION-1 | [RF001] Login com credenciais válidas, inválidas (401) e acesso restrito (403) na tela de entrada | Aprovado |
| ORION-2 | [RF001/RNF005] Sessão segura HttpOnly, CSRF em mutações e revogação de acesso de usuário suspenso | Aprovado |
| ORION-3 | [RF002/RNF006] Isolamento multi-tenant por RLS (FORCE, app.tenant_id) sem vazamento entre escritórios | Aprovado |
| ORION-4 | [RF013] Controle de acesso por legal relationship: fail-closed sem grant, spoofing de tenant e capabilities por perfil | Aprovado |
| ORION-5 | [RNF005] Configuração fail-closed: credenciais de banco segregadas, produção segura e DSN fora das mensagens de erro | Aprovado |
| ORION-6 | [RNF006] Migrations com checksum fail-closed, atomicidade do outbox e readiness 503 sem banco | Aprovado |
| ORION-7 | [RF003] Consulta de Publicações Judiciais no DJEN por inscrição OAB/DF fixando o TJDFT | Aprovado |
| ORION-8 | [RF003/RNF008] DJEN: erro 429 não é repetido automaticamente e o erro real é devolvido | Aprovado |
| ORION-9 | [RF011] Consulta de andamentos no DataJud (CNJ) por número normalizado, com resposta parcial sinalizada | Aprovado |
| ORION-10 | [RF003/RF011] Validação e normalização do número de processo no padrão CNJ do TJDFT | Aprovado |
| ORION-11 | [RF003] Consulta de Jurisprudência do TJDFT sem fabricar inteiro teor | Aprovado |
| ORION-12 | [RNF008] Cliente HTTP das integrações TJDFT com retry em 429, timeout classificado e mapeamento de status | Aprovado |
| ORION-13 | [RNF008] Transactional Outbox: lease, backoff exponencial, efeito único e FAILED_PERMANENT | Aprovado |
| ORION-19 | [RF005] Derivação de missões do Legal Mission Control a partir de Publicações Judiciais do DJEN | Aprovado |
| ORION-20 | [RF005/RNF003] Interface do Legal Mission Control: fila, seleção, filtros, teclado, estados e dados reais | Aprovado |
| ORION-21 | [RF005] Calendário do Legal Mission Control: janela de 14 dias e ausência de prazo calculado | Aprovado |
| ORION-22 | [RF007/RF016] Explorador / Client & Matter Cockpit: acervo por processo, movimentações, decisões e cobertura de fontes | Aprovado |
| ORION-26 | [RF010] Documento arquivado: original imutável (invariante de domínio de controle de versões) | Aprovado |
| ORION-27 | [RF017] Máquinas de estado do domínio: transições permitidas e proibidas (base da esteira de triagem) | Aprovado |
| ORION-29 | [RF012/RNF009] Supervisão humana: IA não libera conflito e Minuta de Petição não é publicada sem aprovação humana | Aprovado |
| ORION-30 | [RNF010] Na ausência de evidência, o sistema informa a limitação sem inventar conteúdo | Aprovado |
| ORION-33 | [RNF007] Sanitização recursiva de metadados de auditoria e telemetria (sem peças, prompts ou dados sensíveis) | Aprovado |
| ORION-34 | [RNF007] Secret scan: nenhum segredo (OAB, tokens PJe, chaves de API) no repositório | Aprovado |
| ORION-35 | [RF018/RNF011] Auditoria imutável: o papel da aplicação não altera audit_events; idempotência preservada | Aprovado |
| ORION-36 | [RF018/RNF007] Modo privacidade (padrão): nomes reduzidos a iniciais e OAB mascarada na UI | Aprovado |

### Test Run 2 — Testes Alfa (17)

| Caso (Qase) | Requisito e cenário | Resultado |
| --- | --- | --- |
| ORION-1 | [RF001] Login com credenciais válidas, inválidas (401) e acesso restrito (403) na tela de entrada | Aprovado |
| ORION-3 | [RF002/RNF006] Isolamento multi-tenant por RLS (FORCE, app.tenant_id) sem vazamento entre escritórios | Aprovado |
| ORION-7 | [RF003] Consulta de Publicações Judiciais no DJEN por inscrição OAB/DF fixando o TJDFT | Aprovado |
| ORION-9 | [RF011] Consulta de andamentos no DataJud (CNJ) por número normalizado, com resposta parcial sinalizada | Aprovado |
| ORION-10 | [RF003/RF011] Validação e normalização do número de processo no padrão CNJ do TJDFT | Aprovado |
| ORION-11 | [RF003] Consulta de Jurisprudência do TJDFT sem fabricar inteiro teor | Aprovado |
| ORION-19 | [RF005] Derivação de missões do Legal Mission Control a partir de Publicações Judiciais do DJEN | Aprovado |
| ORION-20 | [RF005/RNF003] Interface do Legal Mission Control: fila, seleção, filtros, teclado, estados e dados reais | Aprovado |
| ORION-21 | [RF005] Calendário do Legal Mission Control: janela de 14 dias e ausência de prazo calculado | Aprovado |
| ORION-22 | [RF007/RF016] Explorador / Client & Matter Cockpit: acervo por processo, movimentações, decisões e cobertura de fontes | Aprovado |
| ORION-26 | [RF010] Documento arquivado: original imutável (invariante de domínio de controle de versões) | Aprovado |
| ORION-27 | [RF017] Máquinas de estado do domínio: transições permitidas e proibidas (base da esteira de triagem) | Aprovado |
| ORION-29 | [RF012/RNF009] Supervisão humana: IA não libera conflito e Minuta de Petição não é publicada sem aprovação humana | Aprovado |
| ORION-30 | [RNF010] Na ausência de evidência, o sistema informa a limitação sem inventar conteúdo | Aprovado |
| ORION-33 | [RNF007] Sanitização recursiva de metadados de auditoria e telemetria (sem peças, prompts ou dados sensíveis) | Aprovado |
| ORION-35 | [RF018/RNF011] Auditoria imutável: o papel da aplicação não altera audit_events; idempotência preservada | Aprovado |
| ORION-36 | [RF018/RNF007] Modo privacidade (padrão): nomes reduzidos a iniciais e OAB mascarada na UI | Aprovado |

### Test Run 3 — Cenários negativos (17)

| Caso (Qase) | Requisito e cenário | Resultado |
| --- | --- | --- |
| ORION-39 | [RF001] Negativo: login com conta inexistente ou senha errada | Aprovado |
| ORION-40 | [RF001] Negativo: excesso de tentativas de login por e-mail | Aprovado |
| ORION-41 | [RF001] Negativo: acesso a recurso privado sem sessão | Aprovado |
| ORION-42 | [RF002] Negativo: onboarding sem CSRF ou com tenantId do cliente | Aprovado |
| ORION-43 | [RF002/RNF006] Negativo: escritório B tenta ler ou decidir análise do escritório A | Aprovado |
| ORION-44 | [RF002] Negativo: usar advogado monitorado de outro escritório | Aprovado |
| ORION-45 | [RF004] Negativo: datas inexistentes ou em formato inválido | Aprovado |
| ORION-46 | [RF004] Negativo: confirmar prazo com calendário defasado | Aprovado |
| ORION-47 | [RF004/RNF011] Negativo: alterar ou excluir decisão humana de prazo no banco | Aprovado |
| ORION-48 | [RF018] Negativo: processo em segredo de justiça não tem teor analisado | Aprovado |
| ORION-49 | [RF018] Negativo: sigilo não verificado bloqueia a IA | Aprovado |
| ORION-50 | [RF012/RF013] Negativo: usuário sem permissão solicita análise por IA | Aprovado |
| ORION-51 | [RF012] Negativo: cota diária de IA esgotada | Aprovado |
| ORION-52 | [RF012/RNF010] Negativo: IA tenta informar status ou data de vencimento | Aprovado |
| ORION-53 | [RF003/RF011] Negativo: identificador de processo inválido ou inexistente | Aprovado |
| ORION-54 | [RF018] Negativo: notificação não expõe processo sigiloso | Aprovado |
| ORION-55 | [RNF006] Negativo: API configurada com a credencial de dono do banco | Aprovado |

## 40 testes automatizados de cenário negativo aprovados

Nomes exatos dos testes (os que citam "RF09" usam a numeração da ata: segredo de justiça, hoje RF018); a correspondência com o requisito é aproximada (inferida pelo nome).

| Arquivo | Teste | RF/RNF | Resultado |
| --- | --- | --- | --- |
| apps/api/test/analise-api.test.ts | análise processual com IA (API, persistência e isolamento) isolamento e integridade no banco RLS: tenant B não lê nem decide análise do tenant A | RF002, RNF006 | Aprovado |
| apps/api/test/analise-api.test.ts | análise processual com IA (API, persistência e isolamento) acesso e segurança sem ai:generate (readonly) é negado e auditado | RF012, RF013 | Aprovado |
| apps/api/test/analise-api.test.ts | análise processual com IA (API, persistência e isolamento) fluxo, revisão humana e guardrails Segredo de Justiça (RF09): bloqueia ANTES do provedor, seja pelo corpo ou pelo cadastro | RF018 | Aprovado |
| apps/api/test/analise-api.test.ts | análise processual com IA (API, persistência e isolamento) fluxo, revisão humana e guardrails sigilo não verificado (ADR 016, #61): processo sem cadastro é bloqueado ANTES do provedor, mesmo alegando PUBLIC | RF018 | Aprovado |
| apps/api/test/analise-api.test.ts | análise processual com IA (API, persistência e isolamento) fluxo, revisão humana e guardrails contexto acima do limite configurado é recusado com 413 ANTES de chamar o provedor (cota da camada gratuita) | RF012, RNF001 | Aprovado |
| apps/api/test/analise-api.test.ts | análise processual com IA (API, persistência e isolamento) fluxo, revisão humana e guardrails idempotência: mesma chave+corpo repete a resposta sem duplicar; corpo diferente é 409 | RF012 | Aprovado |
| apps/api/test/analise-api.test.ts | análise processual com IA (API, persistência e isolamento) análise a partir do Orion (contexto automático, cache, consumo e cotas) cota diária do escritório: esgotada, recusa com 429 antes do provedor e audita | RF012 | Aprovado |
| apps/api/test/foundation.test.ts | foundation gap-closure blocks cross-tenant writes and empty tenant context | RF002, RNF006 | Aprovado |
| apps/api/test/prazos-api.test.ts | módulo de prazos (API, persistência e isolamento) isolamento entre escritórios RLS: com o contexto do B o banco devolve zero linhas do A e recusa gravar para o A; sem contexto nada é visível | RF002, RNF006 | Aprovado |
| apps/api/test/prazos-api.test.ts | módulo de prazos (API, persistência e isolamento) calendário e simulação simula sem persistir; o resultado nunca é definitivo; teor é rejeitado (schema estrito) | RF004, RF008 | Aprovado |
| apps/api/test/prazos-api.test.ts | módulo de prazos (API, persistência e isolamento) proteção contra alteração silenciosa e calendário atualizado #15 sugerido tem a sugestão substituída pelo calendário novo; confirmar com calendário defasado é bloqueado (CALCULATION_STALE) | RF004 | Aprovado |
| apps/api/test/prazos-api.test.ts | módulo de prazos (API, persistência e isolamento) candidatos, idempotência e minimização segredo de justiça (RF09): processo sigiloso rastreado não tem o teor analisado e o registro manual é negado | RF018 | Aprovado |
| apps/api/test/prazos-api.test.ts | módulo de prazos (API, persistência e isolamento) proteção contra alteração silenciosa e calendário atualizado o banco impede UPDATE da decisão humana, transições inválidas, alteração de identidade, DELETE e edição de revisões | RF004, RF018, RNF011 | Aprovado |
| apps/api/test/prazos-vinculos.test.ts | vínculos de prazos, destinatário, avisos e expectativas advogado monitorado: identidade por HMAC, sem OAB em lugar algum isolamento e IDOR: o outro escritório não enxerga, não desativa nem usa o advogado do A (404), e o mesmo número gera outro HMAC | RF002, RNF006 | Aprovado |
| apps/api/test/prazos-vinculos.test.ts | vínculos de prazos, destinatário, avisos e expectativas polo representado: declaração humana, não prova habilitação segredo de justiça: vínculo negado e auditado (RF09) | RF018 | Aprovado |
| apps/api/test/prazos-vinculos.test.ts | vínculos de prazos, destinatário, avisos e expectativas sem chave: falha fechada chaveiro inválido ou curto não é aceito e nunca vaza o segredo na mensagem | RNF005, RNF007 | Aprovado |
| apps/api/test/collection-schema.test.ts | coleta processual: schema, RLS e funções definer isolamento por tenant cada tenant só vê as próprias linhas; sem contexto não vê nada; não grava em nome de outro | RF002, RNF006 | Aprovado |
| apps/api/test/auth-cadastro.test.ts | cadastro, login e verificação da OAB endpoints privados acessados diretamente, sem cookie, respondem 401 (nenhum depende de middleware) | RF001 | Aprovado |
| apps/api/test/auth-cadastro.test.ts | cadastro, login e verificação da OAB limita tentativas de login por e-mail (429 com Retry-After) | RF001, RNF005 | Aprovado |
| apps/api/test/auth-cadastro.test.ts | cadastro, login e verificação da OAB erro de login idêntico para conta inexistente e senha errada; bloqueio progressivo após 5 falhas | RF001, RNF007 | Aprovado |
| apps/api/test/auth-cadastro.test.ts | cadastro, login e verificação da OAB operações de onboarding exigem CSRF e rejeitam tenantId do cliente | RF001, RF002 | Aprovado |
| apps/api/test/collection-api.test.ts | API da coleta processual fluxo identificador inválido é 400 e inexistente é 404 | RF003, RF011 | Aprovado |
| apps/worker/test/notifications.test.ts | notificações de prazo (outbox → caixa de entrada) processo sob sigilo ou não verificado não expõe o número na notificação | RF018 | Aprovado |
| apps/worker/test/notifications.test.ts | notificações de prazo (outbox → caixa de entrada) o worker não consegue distribuir evento de um tenant como se fosse de outro | RF002, RNF006 | Aprovado |
| packages/domain/src/prazos/calendar.test.ts | datas civis valida datas existentes e rejeita inexistentes e formatos inválidos | RF004 | Aprovado |
| packages/domain/src/prazos/calendar.test.ts | validação do cadastro de eventos rejeita datas inválidas, intervalo invertido, id duplicado, tribunal e ano divergentes | RF004 | Aprovado |
| packages/domain/src/analise/analise.test.ts | preflight (RF09 e fonte incompleta, antes de qualquer IA) segredo de justiça bloqueia em falha fechada | RF018 | Aprovado |
| packages/domain/src/analise/analise.test.ts | preflight (RF09 e fonte incompleta, antes de qualquer IA) RESTRICTED bloqueia mesmo sem nenhuma fonte (o sigilo vem primeiro) | RF018 | Aprovado |
| packages/domain/src/analise/analise.test.ts | assertAnalysisTransition (ADR 005) a IA continua proibida de confirmar prazo (invariante existente) | RF004, RF012, RNF010 | Aprovado |
| packages/domain/src/analise/analise.test.ts | assertAnalysisTransition (ADR 005) a IA nunca aprova, rejeita nem publica | RF012 | Aprovado |
| packages/domain/src/analise/analise.test.ts | validateModelAnalysis (schema, fontes e minimização) a IA não pode devolver `status` nem prazo CONFIRMED (campo extra/enum inválido) | RF012, RNF010 | Aprovado |
| packages/domain/src/analise/analise.test.ts | validateModelAnalysis (schema, fontes e minimização) a IA não informa data de vencimento: campo de data no prazo invalida a resposta | RF004, RNF010 | Aprovado |
| apps/api/src/modules/ai-analysis/gateway/gateway.test.ts | GeminiModelAdapter (fetch mockado, sem rede) HTTP 429 não é repetido (cota, tempo esgotado ou pedido inválido): uma chamada só | RNF008, RNF009 | Aprovado |
| apps/api/src/modules/legal-integrations/collection/collection-policy.test.ts | classifyDatajudResult falha FORBIDDEN | RF011 | Aprovado |
| apps/api/src/modules/legal-integrations/collection/collection-policy.test.ts | sigilo (RF09) nivelSigilo ausente é tratado como sigiloso (falha fechada) | RF018 | Aprovado |
| packages/config/src/index.test.ts | fail-closed config rejects owner URL as API runtime | RNF006, RNF005 | Aprovado |
| packages/config/src/index.test.ts | fail-closed config does not put DSN in config error message | RNF007 | Aprovado |
| apps/web/components/prazos/decisao-prazo.test.tsx | DecisaoPrazo erro da API vira mensagem em português (cálculo não validado) | RF004 | Aprovado |
| apps/web/components/prazos/consulta-automatica.test.tsx | consulta automática por OAB (tela) erro 409 AUTOMATION_BUSY: mensagem em português que não repete a OAB | RF011 | Aprovado |
| apps/web/components/decisao/decisao.test.tsx | DecisionWorkspace marcar segredo de justiça envia RESTRICTED; o bloqueio volta como mensagem RF09 e nada é aberto | RF018 | Aprovado |
