# Plano de realinhamento — Jira, Confluence e repositório

**Data da revisão:** 2026-09-03  
**Escopo:** projeto Jira `OJ`, espaço Confluence `OJD` e fontes canônicas do repositório  
**Modo:** plano aprovado e implementado nos sistemas Atlassian em 2026-09-03  
**EAP:** 1.1–1.8, com foco em 1.2, 1.5 e 1.6

## Veredito

`ORION_JIRA_CONFLUENCE_REALIGNMENT_IMPLEMENTED_WITH_SPRINT_CLOSURE_PENDING`

O conteúdo do Jira e do Confluence cobre bem a visão do Orion Jurídico, mas está congelado no estado de planejamento inicial. O repositório avançou e hoje é a evidência técnica mais atual. Antes de iniciar a Sprint 1, Jira e Confluence precisam ser reconciliados com a Foundation concluída, com a EAP canônica e com a composição nominal do time.

## Fontes e precedência

1. `Docs/Proposta-TCC-Orion-Juridico.md` — fonte superior, gerada do DOCX.
2. `Docs/EAP-Gestao-Projeto-Inteligent-Juridico.md` — 100% do escopo acadêmico.
3. `Docs/architecture/`, ADRs, domínio e relatórios de governança.
4. Confluence `OJD` — documentação colaborativa derivada.
5. Jira `OJ` — execução, prioridade, sprint e evidência.

Regra proposta: conflito nunca é resolvido copiando o dado mais recente às cegas; prevalece a fonte superior, e decisões que mudem baseline entram no registro de decisões.

## Inventário revisado

### Jira OJ

- 83 itens: 10 épicos, 44 tarefas e 29 histórias.
- 83/83 em `Tarefas pendentes`.
- 83/83 sem responsável e sem data de entrega.
- 83/83 com prioridade `Medium` e sem labels.
- 73 itens filhos ligados aos 10 épicos.
- 73/73 filhos possuem critérios de aceitação, mas nenhum referencia código EAP, Definition of Ready ou Definition of Done.
- 83/83 ainda afirmam que responsável, estimativa, prioridade operacional, datas e/ou stack estão pendentes.

### Confluence OJD

O espaço possui 10 páginas correntes, numeradas de 00 a 09: guia, termo de abertura, visão, PRD, arquitetura, segurança, pesquisa, testes, entrega/time e RAID. Todas foram criadas/atualizadas em 2026-08-10, antes das evidências mais recentes do repositório (2026-08-29).

### Repositório

- A stack já está decidida: monorepo, NestJS, Next.js/React, PostgreSQL, `pg`, migrations próprias, Vitest e Postgres descartável.
- A Foundation/Sprint 0 foi implementada, testada e reavaliada; há evidência de IAM, RLS, auditoria, idempotência, outbox, CI e testes.
- A Sprint 1 está explicitamente `NOT_STARTED`.
- EAP 1.5.3 deve preceder EAP 1.5.4–1.5.7.
- Sprints 9–11 são FutureScope pós-TCC e não podem entrar na baseline obrigatória.

## Principais divergências

1. **Estado técnico:** Jira mostra toda a Foundation como pendente, enquanto o repositório contém implementação e evidências aprovadas.
2. **Equipe:** Confluence e todas as issues tratam a atribuição como pendente, mas foram informados três papéis: Gustavo (Scrum Master), João Gabriel (Gerente de Projetos) e Ígor Rocha (Product Owner).
3. **Stack:** páginas 00, 04 e 09 e as issues ainda tratam a stack como candidata/pendente.
4. **Planejamento:** não há sprints atribuídas, estimativas, prioridades reais, responsáveis ou datas.
5. **Rastreabilidade:** o Jira usa RF/RNF em alguns resumos, mas não usa os códigos EAP obrigatórios nem liga cada item a evidências do repositório.
6. **Backlog excessivamente uniforme:** todos os itens têm a mesma prioridade e status, reduzindo o Jira a catálogo de escopo.
7. **Mistura de níveis:** itens acadêmicos, governança, funcionalidades, infraestrutura e evidência coexistem sem componentes/labels que permitam filtrar.
8. **Roadmap:** o roadmap técnico 0–11 não está claramente separado do roadmap obrigatório do TCC; 9–11 devem permanecer FutureScope.
9. **DoR/DoD:** existem definições gerais no Confluence, mas não há prova operacional nos itens Jira.
10. **Papéis versus execução:** os três papéis de governança não definem automaticamente quem implementa, testa ou documenta cada item; essa segunda matriz ainda precisa ser acordada.

## Modelo de governança proposto

| Decisão ou atividade | Gustavo — Scrum Master | João Gabriel — Gerente de Projetos | Ígor Rocha — Product Owner |
|---|---|---|---|
| Cerimônias, fluxo e impedimentos | Responsável | Consultado | Consultado |
| Cronograma, marcos, capacidade e riscos | Consultado | Responsável | Consultado |
| Visão, valor, prioridade e aceite do backlog | Consultado | Consultado | Responsável/aprovador |
| Mudança de baseline/escopo | Facilita | Analisa impacto | Propõe/aprova produto; orientador aprova impacto acadêmico quando aplicável |
| Evidência e relatório de sprint | Garante o processo | Consolida acompanhamento | Aceita incremento de produto |

O campo `assignee` deve representar quem executará o item, não quem ocupa o papel de governança. Antes da atribuição em massa, o time deve declarar também sua divisão técnica (desenvolvimento, arquitetura, pesquisa, testes e documentação).

## Roadmap de realinhamento

### Fase 0 — Aprovação da baseline de governança

Objetivo: registrar as decisões já tomadas sem alterar o escopo do produto.

- confirmar oficialmente os três papéis e os identificadores Atlassian;
- definir duração padrão da sprint (recomendação: duas semanas) e calendário acadêmico;
- definir capacidade por integrante e matriz técnica secundária;
- aprovar convenção de labels, componentes, prioridades, estimativas e evidências;
- registrar decisão formal no RAID/Decision Register.

Saída: pages 00, 08 e 09 atualizadas; decisão registrada; nenhuma issue de produto movida ainda.

### Fase 1 — Reconciliação documental

- **00 Guia:** substituir pendências de time/stack; declarar precedência e política de sincronização.
- **01 Termo:** acrescentar governança nominal, data de baseline e referência à EAP.
- **02 Visão:** confirmar Ígor como responsável pela visão/priorização; não alterar escopo sem aprovação.
- **03 PRD:** adicionar matriz RF/RNF → EAP → épico Jira → evidência/teste.
- **04 Arquitetura:** trocar tecnologias candidatas pela stack implementada e referenciar ADRs.
- **05 Segurança:** ligar controles a evidências de RLS, RBAC, auditoria e secret scan.
- **06 Pesquisa:** atribuir responsáveis e marcos acadêmicos relativos ao calendário aprovado.
- **07 Testes:** referenciar suítes e pacotes de evidência; declarar `SKIP != PASS`.
- **08 Entrega:** registrar time, RACI, cadência, DoR/DoD, capacidade e política de review.
- **09 RAID:** mover decisões resolvidas para “confirmadas”, datar decisões e abrir riscos de cronograma, capacidade e dependências.

Saída: Confluence coerente com as fontes locais e links bidirecionais para Jira/repositório.

### Fase 2 — Higienização e reconciliação do Jira

1. Criar componentes: `Governança`, `Pesquisa`, `Foundation`, `Domínio`, `Documentos`, `Mission Control`, `Cockpit`, `Decision Workspace`, `IA/RAG`, `Segurança/Auditoria`, `Qualidade/Evidências`.
2. Criar labels controladas: códigos EAP (`eap-1.5.1`, etc.), `tcc-must`, `future-scope`, `academic`, `security`, `evidence`.
3. Diferenciar prioridade segundo valor, dependência e risco; não manter 83 itens em Média.
4. Acrescentar EAP, dependências, risco, estimativa, DoR, DoD, evidência esperada e link canônico a cada item.
5. Dividir itens que misturam entregue e não entregue. Exemplo: “usuários, papéis e equipes” não pode ser concluído integralmente se `Office/Team` permanece posterior.
6. Auditar OJ-17 a OJ-24 contra a Foundation. Só mover para concluído o que tiver evidência verificável; itens parciais devem ser divididos ou permanecer abertos.
7. Manter Sprint 1+ sem início até autorização explícita, mesmo após o planejamento.

### Fase 3 — Estrutura de sprints proposta

Esta é uma sequência relativa. Datas dependem do calendário acadêmico aprovado.

| Sprint | Objetivo | EAP principal | Backlog candidato |
|---|---|---|---|
| G0 | Realinhar governança, stack, papéis e Jira/Confluence | 1.1, 1.2 | nova história de governança + reconciliação OJ-17–24 |
| 0R | Fechar retroativamente a Foundation com evidências | 1.5.1, 1.5.2, 1.5.8, 1.6.2, 1.6.4 | partes verificáveis de OJ-17–24, OJ-67, OJ-70, OJ-74–77 |
| 1 | Pesquisa, requisitos e autorização acadêmica | 1.3, 1.4 | OJ-11–16 |
| 2 | Domínio jurídico mínimo | 1.5.3 | OJ-25–31 e resíduos necessários de OJ-22/23 |
| 3 | Documentos, tarefas e prazos mínimos | 1.5.3 | OJ-29–37, refinados e sem duplicação |
| 4 | Legal Mission Control | 1.5.4 | OJ-38–44 |
| 5 | Client & Matter Cockpit | 1.5.5 | OJ-45–51 |
| 6 | Legal Decision Workspace | 1.5.6, 1.5.8 | OJ-52–58 e auditoria pertinente |
| 7 | IA contextual com fontes | 1.5.7 | OJ-59–66 |
| 8 | Avaliação, demonstração e evidências | 1.5.9, 1.6.x | OJ-73–83 e lacunas de evidência |

Sprints técnicas 9–11 (Financeiro, Portal e Integrações) permanecem fora da baseline do TCC, marcadas como FutureScope, sem sprint ativa nem compromisso de data.

## Padrão mínimo para cada item Jira

- objetivo/valor e história ou resultado esperado;
- código EAP e RF/RNF relacionados;
- fonte canônica e links para Confluence;
- critérios de aceitação verificáveis;
- dependências e riscos;
- impacto em tenant, autorização, auditoria, LGPD, IA e dados;
- estimativa e responsável executor;
- sprint e prioridade operacional;
- Definition of Ready explícita;
- Definition of Done com teste e evidência (`SKIP` não conta como `PASS`);
- link da evidência/artefato ao concluir.

## Ordem de execução das alterações

1. Aprovar decisões de governança e calendário.
2. Atualizar Confluence 00, 08 e 09.
3. Atualizar arquitetura, PRD, segurança e testes (03–07).
4. Criar taxonomia do Jira e uma issue piloto.
5. Validar o modelo na issue piloto com os três papéis.
6. Aplicar o modelo aos 82 itens restantes em lotes por épico.
7. Reconciliar Foundation e estados reais sem falsos “Done”.
8. Montar G0/0R; somente depois planejar Sprint 1.
9. Executar amostragem e auditoria final de links, EAP, responsáveis e evidências.

## Critérios de aceite do realinhamento

- 100% das issues possuem EAP ou justificativa de não aplicabilidade.
- 100% das issues planejadas possuem responsável executor, estimativa, prioridade, sprint e DoR.
- Nenhuma issue é concluída sem evidência rastreável.
- Foundation no Jira corresponde ao estado demonstrável do repositório.
- Páginas 00–09 não mantêm decisões já resolvidas como pendentes.
- Papéis, RACI, cadência e política de mudança estão registrados.
- FutureScope está separado da baseline do TCC.
- Sprint 1 continua não iniciada até autorização explícita.

## Decisões requeridas antes da alteração (resolvidas)

1. duração das sprints e data de início do calendário;
2. divisão técnica do trabalho entre os três integrantes;
3. disponibilidade/capacidade semanal de cada integrante;
4. quem pode aprovar mudanças acadêmicas na ausência do orientador;
5. se a Foundation será representada por uma sprint retroativa `0R` ou apenas por uma versão/release;
6. confirmação de que a correção será aplicada primeiro em uma issue piloto e depois em lote.

## Decisões recebidas e implementação

- Cadência aprovada: uma semana.
- Divisão técnica adotada: Ígor — produto/requisitos/UX/aceite; João — arquitetura/desenvolvimento/integração; Gustavo — processo/qualidade/testes/documentação/evidências.
- Sprint retroativa `OJ 0R - Foundation` autorizada e criada.
- Jira refinado após piloto em `OJ-11`; 84 itens passaram a ter responsável, prioridade, labels, EAP, DoR e DoD.
- Dez sprints configuradas: 0R, G0 e 1–8; Sprint 1 e posteriores não foram iniciadas.
- Onze itens da Foundation foram concluídos por evidência: OJ-17, OJ-18, OJ-19, OJ-20, OJ-21, OJ-24, OJ-67, OJ-70, OJ-74, OJ-75 e OJ-77.
- OJ-22 e OJ-23 permaneceram abertos por incluírem capacidades ainda não comprovadas.
- As dez páginas OJD foram atualizadas para a nova baseline.
- O fechamento da Sprint 0R permanece pendente de autorização explícita separada, por ser uma ação operacional difícil de reverter.

## Restrições respeitadas

- alterações no Jira e Confluence limitaram-se ao realinhamento autorizado;
- nenhum código de produto, commit, push ou deploy foi executado;
- nenhum pacote encerrado em `Docs/audits/codex/` foi alterado;
- nenhuma Sprint 1+ ou FutureScope foi iniciada.
