# 13. Resultados de Teste

## 13.1. Testes Internos (executados pelos desenvolvedores)

**Estratégia.** Os testes internos seguem uma pirâmide executada pelos desenvolvedores: (i) base de testes unitários e de contrato com Vitest em `packages/domain`, `packages/security`, `packages/contracts` e `packages/config` (regras de domínio, autorização fail-closed, catálogo de capabilities e configuração segura); (ii) camada de integração com clientes HTTP simulados do DJEN, DataJud (CNJ) e Jurisprudência do TJDFT, cobrindo retry, backoff, timeout e validação do número CNJ; (iii) testes de infraestrutura com Testcontainers e PostgreSQL 16 (Row-Level Security com `app.tenant_id`, auditoria imutável, idempotência e Transactional Outbox com lease e backoff exponencial); e (iv) testes de componentes web com Vitest + Testing Library (login, Legal Mission Control e Explorador). O `secret-scan` completa a verificação de segurança. A rastreabilidade RF/RNF → caso de teste está no Qase.io.

**Ferramenta de teste (Qase.io):** projeto [ORION](https://app.qase.io/project/ORION) · Test Run 1: [Testes Internos](https://app.qase.io/run/ORION/dashboard/1) · [relatório público](https://app.qase.io/public/report/86d954f150cab53b039a3bea7a3204803e5dc307).

**Evidência de execução:** Vitest em 09/11/2026 — 106 testes aprovados, 0 falhas, 0 ignorados (91 de interface, integrações e pacotes + 15 de banco/worker), `npm run secret-scan:test` com saída `ok`, `npm run typecheck` e `npm run lint` sem erros. Os 15 testes de `apps/api/test/foundation.test.ts` (10) e `apps/worker/test/outbox.test.ts` (5) foram executados sobre **PostgreSQL 16 real embutido** (pacote `embedded-postgres`), pois o computador de desenvolvimento não possui Docker nem privilégio de administrador: papéis, Row-Level Security e funções SECURITY DEFINER são os mesmos; apenas a extensão `pgvector` é registrada em modo stub (a busca vetorial não é exercitada). O CI do GitHub executa os mesmos testes via Testcontainers com a imagem `pgvector/pgvector:pg16`.

**Quadro-resumo de indicadores — Test Run 1**

| Indicador | Valor |
|---|---|
| Casos no catálogo (projeto ORION) | 38 |
| Casos na Test Run 1 | 25 |
| Aprovados | 25 |
| Falhas | 0 |
| Casos planejados para a Sprint de 23/11/2026 (fora da execução) | 13 |
| Requisitos do MVP com caso no catálogo | 27/27 (100%) |
| Requisitos com ao menos um caso aprovado | 21/27 |
| Requisitos ainda sem caso aprovado | RF004, RF008, RF009, RNF001, RNF002, RNF004 |

**Casos de teste internos (Test Run 1)**

| ID Qase | Caso de Teste | Requisito (RF/RNF) | Suíte / Módulo | Camada | Resultado |
|---|---|---|---|---|---|
| ORION-1 | Login com credenciais válidas, inválidas (401) e acesso restrito (403) na tela de entrada | RF001 | 01 Autenticação/Isolamento | UI | Aprovado |
| ORION-2 | Sessão segura HttpOnly, CSRF em mutações e revogação de acesso de usuário suspenso | RF001, RNF005 | 01 Autenticação/Isolamento | Integração | Aprovado |
| ORION-3 | Isolamento multi-tenant por RLS (FORCE, app.tenant_id) sem vazamento entre escritórios | RF002, RNF006 | 01 Autenticação/Isolamento | Integração | Aprovado |
| ORION-4 | Controle de acesso por legal relationship: fail-closed sem grant, spoofing de tenant e capabilities por perfil | RF013 | 01 Autenticação/Isolamento | Unit | Aprovado |
| ORION-5 | Configuração fail-closed: credenciais de banco segregadas, produção segura e DSN fora das mensagens de erro | RNF005 | 01 Autenticação/Isolamento | Unit | Aprovado |
| ORION-6 | Migrations com checksum fail-closed, atomicidade do outbox e readiness 503 sem banco | RNF006 | 01 Autenticação/Isolamento | Integração | Aprovado |
| ORION-7 | Consulta de Publicações Judiciais no DJEN por inscrição OAB/DF fixando o TJDFT | RF003 | 02 Integrações TJDFT | Integração | Aprovado |
| ORION-8 | DJEN: erro 429 não é repetido automaticamente e o erro real é devolvido | RF003, RNF008 | 02 Integrações TJDFT | Integração | Aprovado |
| ORION-9 | Consulta de andamentos no DataJud (CNJ) por número normalizado, com resposta parcial sinalizada | RF011 | 02 Integrações TJDFT | Integração | Aprovado |
| ORION-10 | Validação e normalização do número de processo no padrão CNJ do TJDFT | RF003, RF011 | 02 Integrações TJDFT | Unit | Aprovado |
| ORION-11 | Consulta de Jurisprudência do TJDFT sem fabricar inteiro teor | RF003 | 02 Integrações TJDFT | Integração | Aprovado |
| ORION-12 | Cliente HTTP das integrações TJDFT com retry em 429, timeout classificado e mapeamento de status | RNF008 | 02 Integrações TJDFT | Integração | Aprovado |
| ORION-13 | Transactional Outbox: lease, backoff exponencial, efeito único e FAILED_PERMANENT | RNF008 | 02 Integrações TJDFT | Integração | Aprovado |
| ORION-19 | Derivação de missões do Legal Mission Control a partir de Publicações Judiciais do DJEN | RF005 | 04 Superfícies Web | Integração | Aprovado |
| ORION-20 | Interface do Legal Mission Control: fila, seleção, filtros, teclado, estados e dados reais | RF005, RF006, RNF003 | 04 Superfícies Web | UI | Aprovado |
| ORION-21 | Calendário do Legal Mission Control: janela de 14 dias e ausência de prazo calculado | RF005 | 04 Superfícies Web | UI | Aprovado |
| ORION-22 | Explorador / Client & Matter Cockpit: acervo por processo, movimentações, decisões e cobertura de fontes | RF007, RF016 | 04 Superfícies Web | UI | Aprovado |
| ORION-26 | Documento arquivado: original imutável (invariante de domínio de controle de versões) | RF010 | 05 Triagem/Documentos | Unit | Aprovado |
| ORION-27 | Máquinas de estado do domínio: transições permitidas e proibidas (base da esteira de triagem) | RF017 | 05 Triagem/Documentos | Unit | Aprovado |
| ORION-29 | Supervisão humana: IA não libera conflito e Minuta de Petição não é publicada sem aprovação humana | RF012, RNF009 | 06 IA Assistiva | Unit | Aprovado |
| ORION-30 | Na ausência de evidência, o sistema informa a limitação sem inventar conteúdo | RNF010 | 06 IA Assistiva | UI | Aprovado |
| ORION-33 | Sanitização recursiva de metadados de auditoria e telemetria (sem peças, prompts ou dados sensíveis) | RNF007 | 07 Auditoria/LGPD | Unit | Aprovado |
| ORION-34 | Secret scan: nenhum segredo (OAB, tokens PJe, chaves de API) no repositório | RNF007 | 07 Auditoria/LGPD | Unit | Aprovado |
| ORION-35 | Auditoria imutável: o papel da aplicação não altera audit_events; idempotência preservada | RF018, RNF011 | 07 Auditoria/LGPD | Integração | Aprovado |
| ORION-36 | Modo privacidade (padrão): nomes reduzidos a iniciais e OAB mascarada na UI | RF018, RNF007 | 07 Auditoria/LGPD | UI | Aprovado |

**Casos catalogados e planejados (fora da Test Run 1)**

| ID Qase | Caso de Teste | Requisito (RF/RNF) | Situação |
|---|---|---|---|
| ORION-14 | Desempenho de notificações push e ergonomia do aplicativo móvel | RNF002, RNF004 | Pós-MVP |
| ORION-15 | Cálculo D0 -> D1 -> D2 (CPC arts. 219 e 224) em Dias Úteis Forenses, pulando fim de semana e feriado do TJDFT | RF004 | Planejado — Sprint 23/11/2026 |
| ORION-16 | Cadastro de tarefas e prazos processuais vinculados ao processo 0712345-67.2026.8.07.0001 | RF004 | Planejado — Sprint 23/11/2026 |
| ORION-17 | Alertas preventivos de 3 dias e 48 horas antes do Prazo Fatal no Legal Mission Control | RF005 | Planejado — Sprint 23/11/2026 |
| ORION-18 | Explicação da urgência de cada missão com base em publicação, decisão, vencimento e histórico | RF006 | Planejado — Sprint 23/11/2026 |
| ORION-23 | Listagens e filtros do acervo local respondem em até 2 segundos | RNF001 | Planejado — Sprint 23/11/2026 |
| ORION-24 | Responsividade e acessibilidade WCAG 2.2 AA nas jornadas prioritárias | RNF003 | Planejado — Sprint 23/11/2026 |
| ORION-25 | Trava de confirmação explícita antes da Tomada de Ciência no PJe, com registro de operador e horário | RF009 | Planejado — Sprint 23/11/2026 |
| ORION-28 | Classificar Publicações em Novo, Em Análise, Prazo Cumprido, Ciente/Sem Manifestação ou Arquivado | RF017 | Planejado — Sprint 23/11/2026 |
| ORION-31 | Legal Decision Workspace: leitura contextual de decisões e identificação de comandos e prazos | RF008 | Planejado — Sprint 23/11/2026 |
| ORION-32 | Extração de comandos e prazos e rascunho de Minuta de Petição por IA Claude com revisão humana | RF012 | Planejado — Sprint 23/11/2026 |
| ORION-37 | Segredo de Justiça: análise e IA limitadas ao extrato público do DJEN sem habilitação formal | RF018 | Planejado — Sprint 23/11/2026 |
| ORION-38 | Auditar tomada de ciência, conclusão de prazo e minutas com autor, carimbo de tempo e correlação | RNF011 | Planejado — Sprint 23/11/2026 |

## 13.2. Testes Alfa (executados pela equipe de qualidade e usuários chave)

**Contexto.** A bateria Alfa foi realizada em **ambiente fechado** para o marco de **09/11/2026** (Seção 8: *"Implementação da captura, triagem e alertas web em ambiente fechado"*). Ela percorre a jornada Login → Legal Mission Control → consulta DJEN/DataJud/Jurisprudência → Explorador de processos e movimentações → regras de domínio, auditoria e isolamento. Funcionalidades previstas para a Sprint de **23/11/2026** (cálculo de prazos D0→D1→D2 com feriados do TJDFT, Tomada de Ciência com trava de confirmação, Segredo de Justiça e integração ao vivo da IA Claude) **não fazem parte desta bateria** e estão catalogadas como planejadas, sem registro de aprovação.

**Ferramenta de teste (Qase.io):** projeto [ORION](https://app.qase.io/project/ORION) · Test Run 2: [Testes Alfa — Ambiente Fechado](https://app.qase.io/run/ORION/dashboard/2) · [relatório público](https://app.qase.io/public/report/1255ec0c05f94ba40aefb0b4cc8fe7bf253245b2).

**Observação de rastreabilidade.** As jornadas foram executadas por automação (Vitest + Testing Library) disparada pelos desenvolvedores; a validação manual por usuários-chave/equipe de qualidade ainda não foi registrada no Qase e deve ser incluída antes da entrega, se exigida. Resultado: 17 de 17 casos aprovados (isolamento RLS e auditoria imutável executados sobre PostgreSQL 16 embutido, conforme nota da seção 13.1).

**Quadro-resumo dos Testes Alfa**

| ID Qase | Cenário / Jornada Avaliada | Requisitos Cobertos | Perfil Avaliador | Resultado |
|---|---|---|---|---|
| ORION-1 | Login do advogado | RF001 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-3 | Isolamento entre escritórios (RLS) | RF002, RNF006 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-7 | Consulta DJEN por OAB/DF | RF003 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-9 | Consulta DataJud por número CNJ | RF011 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-10 | Validação do número CNJ do TJDFT | RF003, RF011 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-11 | Consulta de Jurisprudência TJDFT | RF003 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-19 | Fila de missões a partir do DJEN | RF005 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-20 | Legal Mission Control (UI) | RF005, RF006, RNF003 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-21 | Calendário do Legal Mission Control | RF005 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-22 | Explorador / Client & Matter Cockpit | RF007, RF016 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-26 | Regra de domínio: documento arquivado imutável | RF010 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-27 | Máquina de estados do domínio | RF017 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-29 | Supervisão humana sobre IA (invariantes) | RF012, RNF009 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-30 | Limitação sem inventar conteúdo | RNF010 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-33 | Sanitização de auditoria/log | RNF007 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-35 | Auditoria imutável | RF018, RNF011 | Desenvolvedor (execução automatizada) | Aprovado |
| ORION-36 | Modo privacidade (LGPD) | RF018, RNF007 | Desenvolvedor (execução automatizada) | Aprovado |

## 13.3. Testes Beta (executados por usuários de modo geral)

**Planejamento.** Os Testes Beta serão realizados em **ambiente aberto** com advogados e paralegais, conforme o cronograma oficial (Seção 8 e Plano de Aulas) para o marco de **07/12/2026** (*"Homologação com stakeholder e relatório de avaliação do MVP"*). Serão criadas no Qase.io uma Test Run Beta própria reutilizando os casos abaixo, com coleta de resultado, severidade de defeitos e evidências por participante. Os casos marcados como "Planejado" dependem das entregas da Sprint de 23/11/2026 e só entrarão no roteiro após aprovação nos testes internos e alfa. Nenhum resultado Beta foi registrado até o momento.

Projeto no Qase.io: [ORION](https://app.qase.io/project/ORION).

| ID Qase | Cenário do roteiro Beta | Requisitos | Perfil participante | Pré-requisito | Situação |
|---|---|---|---|---|---|
| ORION-1 | Login com credenciais válidas, inválidas (401) e acesso restrito (403) na tela de entrada | RF001 | Advogado / Paralegal | Disponível no ambiente fechado | Planejado — Beta 07/12/2026 |
| ORION-15 | Cálculo D0 -> D1 -> D2 (CPC arts. 219 e 224) em Dias Úteis Forenses, pulando fim de semana e feriado do TJDFT | RF004 | Advogado / Paralegal | Entrega da Sprint de 23/11/2026 | Planejado — Beta 07/12/2026 |
| ORION-17 | Alertas preventivos de 3 dias e 48 horas antes do Prazo Fatal no Legal Mission Control | RF005 | Advogado / Paralegal | Entrega da Sprint de 23/11/2026 | Planejado — Beta 07/12/2026 |
| ORION-18 | Explicação da urgência de cada missão com base em publicação, decisão, vencimento e histórico | RF006 | Advogado / Paralegal | Entrega da Sprint de 23/11/2026 | Planejado — Beta 07/12/2026 |
| ORION-20 | Interface do Legal Mission Control: fila, seleção, filtros, teclado, estados e dados reais | RF005, RF006, RNF003 | Advogado / Paralegal | Disponível no ambiente fechado | Planejado — Beta 07/12/2026 |
| ORION-21 | Calendário do Legal Mission Control: janela de 14 dias e ausência de prazo calculado | RF005 | Advogado / Paralegal | Disponível no ambiente fechado | Planejado — Beta 07/12/2026 |
| ORION-22 | Explorador / Client & Matter Cockpit: acervo por processo, movimentações, decisões e cobertura de fontes | RF007, RF016 | Advogado / Paralegal | Disponível no ambiente fechado | Planejado — Beta 07/12/2026 |
| ORION-25 | Trava de confirmação explícita antes da Tomada de Ciência no PJe, com registro de operador e horário | RF009 | Advogado / Paralegal | Entrega da Sprint de 23/11/2026 | Planejado — Beta 07/12/2026 |
| ORION-28 | Classificar Publicações em Novo, Em Análise, Prazo Cumprido, Ciente/Sem Manifestação ou Arquivado | RF017 | Advogado / Paralegal | Entrega da Sprint de 23/11/2026 | Planejado — Beta 07/12/2026 |
| ORION-31 | Legal Decision Workspace: leitura contextual de decisões e identificação de comandos e prazos | RF008 | Advogado / Paralegal | Entrega da Sprint de 23/11/2026 | Planejado — Beta 07/12/2026 |
| ORION-32 | Extração de comandos e prazos e rascunho de Minuta de Petição por IA Claude com revisão humana | RF012 | Advogado / Paralegal | Entrega da Sprint de 23/11/2026 | Planejado — Beta 07/12/2026 |
| ORION-37 | Segredo de Justiça: análise e IA limitadas ao extrato público do DJEN sem habilitação formal | RF018 | Advogado / Paralegal | Entrega da Sprint de 23/11/2026 | Planejado — Beta 07/12/2026 |
