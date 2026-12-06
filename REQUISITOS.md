# REQUISITOS — Orion Jurídico

> **Documentação geral (Google Docs):** <https://docs.google.com/document/d/15hExAWp9l7wS505E6Ip1ibyJHBbfkNCrhFMn6NbDsDQ/edit>
> **Fonte oficial:** documento de projeto no Google Docs — [2026_2-AN-CC-PIIV-Orion](https://docs.google.com/document/d/15hExAWp9l7wS505E6Ip1ibyJHBbfkNCrhFMn6NbDsDQ/edit), seções **9. Requisitos Funcionais** e **10. Requisitos Não Funcionais**.
> Este arquivo replica essas tabelas para consulta no repositório. Em caso de divergência, vale o documento de projeto.

## Contexto

| Item | Descrição |
| --- | --- |
| Produto | Orion Jurídico — plataforma cognitiva para escritórios de advocacia |
| Cliente/Comunidade | F&N Advogados Associados (Dr. Fabiano de Almeida Nunes) |
| Recorte do MVP | Aplicação web responsiva e aplicativo Android companheiro, Tribunal de Justiça do Distrito Federal e dos Territórios (TJDFT) |
| Usuários | Advogados, paralegais/assistentes e gestores (sócios-administradores) |
| Origem dos requisitos | Reunião de levantamento com o stakeholder — [ata](Docs/institutional/reunioes/ATA_REQUISITOS_JURISCOPE.md) |
| Rastreabilidade de testes | [Qase.io — projeto ORION](https://app.qase.io/project/ORION) |

## Requisitos Funcionais

| Código | Descrição | APP | WEB |
| :---: | --- | :---: | :---: |
| RF001 | O sistema deve permitir que o **usuário do escritório** (advogado, paralegal ou gestor) **se autentique** com e-mail e senha, mantendo uma **sessão segura** e protegendo as credenciais de acesso às integrações (token, 2FA ou certificado digital). |  | X |
| RF002 | O sistema deve garantir que o **usuário consulte e altere** apenas os **dados do próprio escritório** (clientes, processos, publicações e documentos), impedindo o acesso aos dados de outros escritórios. | X | X |
| RF003 | O sistema deve permitir que o **advogado ou paralegal cadastre e altere** um **processo** contendo os seguintes dados: número no padrão CNJ, cliente (nome e CPF/CNPJ), partes e inscrição OAB do advogado responsável, usada na consulta das publicações do TJDFT. |  | X |
| RF004 | O sistema deve permitir que o **advogado ou paralegal registre** um **prazo processual** vinculado a um processo, contendo: data de disponibilização, data de publicação, quantidade de dias e responsável, **calculando o Prazo Fatal** em dias úteis forenses (CPC), com feriados e suspensões do TJDFT. |  | X |
| RF005 | O sistema deve permitir que o **advogado visualize** no Legal Mission Control as **publicações e tarefas prioritárias**, emitindo alertas 3 dias e 48 horas antes do Prazo Fatal. |  | X |
| RF006 | O sistema deve permitir que o **advogado consulte** a **justificativa de urgência** de cada tarefa, contendo: publicação de origem, decisão relacionada, data de vencimento e histórico disponível. |  | X |
| RF007 | O sistema deve permitir que o **advogado consulte**, no Client & Matter Cockpit, em uma única tela por **processo**, as publicações do Diário do TJDFT, os andamentos do PJe, os documentos e as tarefas. |  | X |
| RF008 | O sistema deve permitir que o **advogado analise** uma **decisão judicial** no Legal Decision Workspace, visualizando o texto com os comandos e prazos identificados em destaque. |  | X |
| RF009 | O sistema deve exigir que o **advogado confirme** explicitamente a **tomada de ciência** no PJe, após alerta de início antecipado do prazo, registrando o operador, a data e a hora da confirmação. |  | X |
| RF010 | O sistema deve permitir que o **advogado ou paralegal armazene** um **documento jurídico** vinculado a um processo, contendo: título, tipo, número da versão, autor e data, preservando as versões anteriores. |  | X |
| RF011 | O sistema deve permitir que o **advogado consulte** os **andamentos de um processo** pelo número CNJ, por meio de API ou serviço oficial (DataJud/CNJ ou PJe), quando disponível e autorizado. |  | X |
| RF012 | O sistema deve permitir que o **advogado solicite** à IA (Gemini, por meio de adaptador substituível) a **extração de comandos e prazos** de uma decisão e a **elaboração de minuta preliminar**, que só poderá ser utilizada após revisão e aprovação do advogado. |  | X |
| RF013 | O sistema deve permitir que o **gestor do escritório conceda e revogue** o **acesso de cada usuário a um processo**, de acordo com o seu papel (advogado, paralegal ou gestor) e o seu vínculo formal com o caso (Legal Relationship). | X | X |
| RF014 | Evolução pós-MVP: o sistema deve **enviar ao advogado notificações** no aplicativo móvel sobre **novas publicações e prazos** próximos do vencimento. | X |  |
| RF015 | Evolução pós-MVP: o sistema deve permitir que o **advogado faça a triagem** de **publicações** e registre ações operacionais pelo aplicativo móvel. | X |  |
| RF016 | O sistema deve permitir que o **gestor visualize** o **acervo de processos do TJDFT** agrupado por fórum/circunscrição, com destaque para os processos urgentes. |  | X |
| RF017 | O sistema deve permitir que o **advogado ou paralegal classifique** cada **publicação** em um dos status: Novo, Em Análise, Prazo Cumprido, Ciente/Sem Manifestação ou Arquivado. |  | X |
| RF018 | O sistema deve **registrar** em trilha de auditoria as **ações críticas do usuário** (tomada de ciência, conclusão de prazo e aprovação de minuta) e, em processos sob segredo de justiça, permitir que o advogado analise apenas o teor público enquanto não houver habilitação nos autos. |  | X |
| RF019 | O sistema deve permitir que o **advogado registre, altere e exclua**, no aplicativo móvel, um **lembrete de prazo** contendo: número do processo no padrão CNJ do TJDFT, descrição da publicação judicial e data do Prazo Fatal, após autenticação com a conta Google. | X |  |
| RF020 | O sistema deve permitir que o **advogado consulte**, no aplicativo móvel, o **resumo dos seus lembretes de prazo**, contendo: quantidade de vencidos, quantidade nos próximos 7 dias e lista com a data do Prazo Fatal. | X |  |

> **App Android 0.3.4:** além dos lembretes nativos (RF019/RF020), o app abre a aplicação web na área **Sistema** (o site
> dentro do app, com a conta Orion). Isso não cria requisito móvel novo: os lembretes não calculam prazos, RF014 e RF015
> seguem pós-MVP e as colunas APP/WEB continuam como no documento de projeto. Detalhes em
> [`mobile/android/README.md`](mobile/android/README.md).

> **IA (RF012, RNF009):** o provedor implementado é o **Gemini (Google)**, atrás de um adaptador (`GeminiModelAdapter`); a
> reunião com o stakeholder havia indicado o Claude, mas o código não usa Claude. A análise (resumo, comandos e candidatos de
> prazo, sempre com revisão do advogado) fica desligada por padrão; a **elaboração de minuta** ainda não está implementada.
> Detalhes em [`ARQUITETURA.md`](ARQUITETURA.md#limites-conhecidos-conferidos-no-código-em-06122026).

## Requisitos Não Funcionais

| Código | Tipo | Descrição | APP | WEB |
| :---: | :---: | --- | :---: | :---: |
| RNF001 | Performance | Listagens e filtros do acervo local devem responder em até 2 segundos; a IA será processada sem bloquear a interface. |  | X |
| RNF002 | Performance | Evolução pós-MVP: notificações push móveis, sujeitas a testes de desempenho e disponibilidade. | X |  |
| RNF003 | Usabilidade | A interface web deve ser responsiva e manter conformidade com as diretrizes de acessibilidade WCAG 2.2 nível AA nas jornadas prioritárias. |  | X |
| RNF004 | Usabilidade | Evolução pós-MVP: o aplicativo móvel deverá seguir padrões ergonômicos das plataformas. | X |  |
| RNF005 | Segurança | Credenciais criptografadas em repouso (AES-256) e tráfego em canal seguro TLS 1.3, conforme viabilidade. |  | X |
| RNF006 | Segurança | Todas as instruções SQL no banco de dados devem aplicar filtragem obrigatória de `tenant_id` para impedir acesso cruzado. | X | X |
| RNF007 | Segurança | Os registros de log e telemetria devem ser sanitizados, sendo expressamente vedado o armazenamento de peças processuais, prompts ou dados pessoais sensíveis. | X | X |
| RNF008 | Manutenibilidade | Integrações oficiais TJDFT devem permanecer desacopladas, com retentativas, recuo exponencial e processamento assíncrono. |  | X |
| RNF009 | Manutenibilidade | O componente de Inteligência Artificial deve ser encapsulado via padrão Adapter, permitindo substituição de provedores de LLM sem alterar regras de negócio. |  | X |
| RNF010 | Confiabilidade | Na ausência de evidência suficiente, a IA deve informar limitação, sem inventar conteúdo ou confirmar prazo. |  | X |
| RNF011 | Auditoria | Auditar tomada de ciência, conclusão de prazo e minutas com autor, carimbo de tempo e correlação. |  | X |

## Rastreabilidade com os testes

A matriz completa requisito → caso de teste está no Qase.io e na seção 13 do documento de projeto.

| Execução | Escopo | Resultado | Relatório |
| --- | --- | --- | --- |
| Test Run 1 — Testes Internos | 25 casos | 25 aprovados | [relatório público](https://app.qase.io/public/report/86d954f150cab53b039a3bea7a3204803e5dc307) |
| Test Run 2 — Testes Alfa (ambiente fechado) | 17 casos | 17 aprovados | [relatório público](https://app.qase.io/public/report/1255ec0c05f94ba40aefb0b4cc8fe7bf253245b2) |
| Test Run 3 — Bateria final: cenários negativos | 17 casos | 17 aprovados | [PDF](entregas/qase/test-run-3-bateria-final.pdf) |
| Test Run 4 — Aplicativo Android em emulador (RF019 e RF020) | 4 casos | 4 aprovados | [resumo e log](Docs/TESTES.md#aplicativo-android-rf019-e-rf020) |

Caso a caso, com o requisito de cada um: [`Docs/TESTES.md`](Docs/TESTES.md). Não têm teste: os requisitos pós-MVP (RF014, RF015, RNF002 e RNF004) e também **RF009** (tomada de ciência) e **RF010** (documentos), cuja funcionalidade ainda não foi implementada (do RF010 há só a invariante de domínio "documento arquivado é imutável", ORION-26). O segredo de justiça é tratado pelo **RF018** (os títulos antigos no Qase dizem "RF009"; veja a nota de numeração em [`Docs/TESTES.md`](Docs/TESTES.md#numeração-dos-requisitos-e-cobertura)).

## Documentos relacionados

- [ARQUITETURA.md](ARQUITETURA.md) — arquitetura, modelo de dados e decisões técnicas
- [Ata de requisitos](Docs/institutional/reunioes/ATA_REQUISITOS_JURISCOPE.md) — reunião de levantamento com o stakeholder
- [GLOSSARY.md](GLOSSARY.md) — linguagem do domínio jurídico usada no código
