# Orion Jurídico

Repositório institucional do Projeto Integrador IV (CEUB) **Orion Jurídico** — plataforma cognitiva para escritórios de advocacia, com foco inicial no TJDFT.

> **Professor(a):** leia as diretrizes institucionais no repositório [DIRETRIZES](https://github.com/CAMPUSCEUB/DIRETRIZES).

## Veja o projeto

| O quê | Onde | Situação em 06/12/2026 |
| --- | --- | --- |
| **Site do produto (no ar)** | <https://orion-juridico.onrender.com> | Publicado no Render |
| **Vídeo promocional** | <https://youtu.be/zgTpyBchl1U> | YouTube |
| **Vídeo de instrução de uso** | <https://youtu.be/kYhO15tNZ9I> | YouTube |
| **Dashboard com dados reais** | [Looker Studio](https://datastudio.google.com/reporting/b95867f6-7946-4d94-a45d-6ae01f7d96d4) · [explicação](Docs/DASHBOARD.md) | 10.573 publicações do TJDFT no DJEN |
| **Testes executados** | [`Docs/TESTES.md`](Docs/TESTES.md) · [relatórios em PDF](entregas/qase/) | 63 execuções no Qase e 1.020 testes automatizados aprovados |
| **Sistema web (demonstração)** | [`deploy/README.md`](deploy/README.md) | Imagem gerada e testada a cada mudança na `main`; serviço público ainda não criado |

### Telas do sistema

Capturas do produto em execução, com dados fictícios.

| Legal Mission Control | Explorador de processos TJDFT |
| --- | --- |
| ![Mission Control](Docs/prints/web-mission-control.png) | ![Explorador](Docs/prints/web-explorador.png) |
| **Calendário forense** | **Cálculo de prazo (D0, D1, D2)** |
| ![Calendário forense](Docs/prints/web-calendario-forense.png) | ![Simulador de prazo](Docs/prints/web-simulador-prazo.png) |

### Aplicativo Android

App híbrido (0.3.4) com duas áreas: **Sistema**, que abre o site do Orion dentro do app (conta Orion), e **Lembretes**, telas nativas com login Google para registrar, alterar e excluir lembretes de prazo (RF019/RF020). Os lembretes são informados pelo usuário: o app não calcula prazos. Detalhes e build em [`mobile/android/README.md`](mobile/android/README.md). As capturas abaixo são da versão dos lembretes testada em emulador em 02/12/2026.

![Telas do aplicativo Android](Docs/prints/app-android.png)

### Dashboard

![Dashboard de publicações do TJDFT](Docs/prints/dashboard-publicacoes.png)

### O que a equipe construiu

| Integrante | Commits | Pull requests mesclados | Issues concluídas |
| --- | ---: | ---: | ---: |
| Gustavo Henrique Silva Fernandes | 64 | 4 | 23 |
| Ígor Tavares Rocha | 35 | 15 | 10 |
| João Gabriel Assunção de Labio | 17 | 7 | 10 |

Atividade registrada no GitHub entre 04/08 e 02/12/2026 ([detalhes](Docs/DASHBOARD.md#página-2--engenharia-do-produto)).

## Documentação mínima

| Documento | Conteúdo |
| --- | --- |
| [`REQUISITOS.md`](REQUISITOS.md) | Requisitos Funcionais (RF001–RF020) e Não Funcionais (RNF001–RNF011), com link para o documento de projeto no Google Docs |
| [`ARQUITETURA.md`](ARQUITETURA.md) | Arquitetura, componentes, **modelo de dados**, integrações, segurança e ADRs |
| [Documento de projeto (Google Docs)](https://docs.google.com/document/d/15hExAWp9l7wS505E6Ip1ibyJHBbfkNCrhFMn6NbDsDQ/edit) | Documento oficial da disciplina |
| [Modelo de dados (brModelo)](https://app.brmodeloweb.com/publicview/6aee12c197ea3755640642b9) | Modelo de dados da aplicação web |
| [`Docs/TESTES.md`](Docs/TESTES.md) | Resultados das quatro Test Runs, cenários negativos, suíte automatizada e testes do aplicativo |
| [Testes (Qase.io)](https://app.qase.io/project/ORION) | Casos de teste e Test Runs (Internos, Alfa, cenários negativos e Android) |
| [`Docs/DASHBOARD.md`](Docs/DASHBOARD.md) · [Looker Studio](https://datastudio.google.com/reporting/b95867f6-7946-4d94-a45d-6ae01f7d96d4) | Dashboard com dados reais: fonte, método, LGPD e como atualizar |
| [Landing page](https://orion-juridico.onrender.com/) | Página de divulgação do produto, com os dois vídeos |
| [`deploy/README.md`](deploy/README.md) | Como publicar o ambiente de demonstração (dados sintéticos) |

## Identificação

| Campo | Informação |
| --- | --- |
| Instituição | CEUB — Ciência da Computação — Projeto Integrador IV (2026/2) |
| Orientador | Fabiano Mariath D'Oliveira |
| Equipe | Gustavo Henrique Silva Fernandes · Ígor Tavares Rocha · João Gabriel Assunção de Labio |
| Cliente/Comunidade | F&N Advogados Associados |
| Gestão do backlog | [GitHub Projects #125](https://github.com/orgs/CAMPUSCEUB/projects/125/views/2) |

## Problema

Escritórios de advocacia acompanham **publicações judiciais** e **prazos processuais** de forma manual e espalhada entre o Diário de Justiça, o Recorte Digital da OAB e o PJe. Os principais riscos:

1. **Perda de prazos fatais:** a contagem manual segundo o CPC (disponibilização, publicação, início do prazo, só dias úteis) está sujeita a erro humano com alto impacto.
2. **Falta de triagem centralizada:** não há um fluxo interno que separe o que exige ação imediata do que já foi cumprido ou é só informativo.
3. **Decisões longas e sem estrutura:** os prazos e os comandos do magistrado ficam no meio do texto, o que obriga o advogado a ler tudo.
4. **Armadilha da ciência prévia:** abrir o PJe sem cuidado pode disparar a tomada de ciência e começar o prazo antes da publicação oficial.

## Solução

Um **MVP web responsivo** que centraliza publicações, andamentos, prazos, tarefas e documentos, prioriza o que exige atenção e usa IA (Gemini) para apoiar a leitura de decisões e a elaboração de minutas — sempre com revisão do advogado. A experiência é organizada em três telas:

- **Legal Mission Control:** painel que prioriza o que exige atenção;
- **Client & Matter Cockpit:** visão consolidada do cliente ou processo;
- **Legal Decision Workspace:** análise de decisões e registro da decisão humana.

## Requisitos (resumo)

Lista completa e descrições em [`REQUISITOS.md`](REQUISITOS.md).

| ID | Requisito funcional |
| --- | --- |
| RF001 | Autenticação segura do usuário do escritório |
| RF002 | Isolamento dos dados por escritório |
| RF003 | Cadastro de processos com número CNJ e inscrição OAB |
| RF004 | Registro de prazos com cálculo do Prazo Fatal em dias úteis (CPC/TJDFT) |
| RF005 | Legal Mission Control com alertas de 3 dias e 48 horas |
| RF006 | Justificativa de urgência de cada tarefa |
| RF007 | Client & Matter Cockpit por processo |
| RF008 | Leitura de decisões no Legal Decision Workspace |
| RF009 | Confirmação explícita da tomada de ciência no PJe (ainda não implementado) |
| RF010 | Documentos com controle de versões (ainda não implementado) |
| RF011 | Consulta de andamentos (DataJud/PJe) |
| RF012 | IA (Gemini) para comandos e prazos com revisão humana (minuta ainda não implementada) |
| RF013 | Acesso por papel e vínculo com o caso (Legal Relationship) |
| RF014–RF015 | Notificações push e triagem no aplicativo móvel (pós-MVP) |
| RF016 | Acervo por fórum/circunscrição |
| RF017 | Classificação das publicações (triagem) |
| RF018 | Auditoria de ações críticas e segredo de justiça (bloqueio da IA e do teor) |
| RF019 | App: registrar, alterar e excluir lembrete de prazo |
| RF020 | App: consultar o resumo dos lembretes de prazo |

Não funcionais (RNF001–RNF011): desempenho (≤ 2 s), WCAG 2.2 AA, AES-256/TLS 1.3, isolamento por `tenant_id`, logs sanitizados, integrações resilientes, IA por adaptador, IA sem inventar conteúdo e auditoria.

## Estrutura do repositório

| Caminho | Conteúdo |
| --- | --- |
| [`apps/web`](apps/web) | Aplicação web (Next.js 15 + React 19) |
| [`apps/api`](apps/api) | API (NestJS 10 + PostgreSQL 16) e migrations |
| [`apps/worker`](apps/worker) | Processamento assíncrono das integrações |
| [`packages/`](packages/) | Domínio, contratos, segurança, design system, configuração e testes compartilhados |
| [`mobile/android`](mobile/android) | Aplicativo Android híbrido: site do Orion (WebView) e lembretes de prazo com login Google |
| [`landing/`](landing/) | Landing page estática (Render) |
| [`deploy/`](deploy/) · [`render.yaml`](render.yaml) | Imagem única da demonstração e blueprint do Render |
| [`REQUISITOS.md`](REQUISITOS.md) · [`ARQUITETURA.md`](ARQUITETURA.md) | Requisitos e arquitetura (na raiz, com o link do documento de projeto) |
| [`Docs/`](Docs/) | ADRs, modelo de dados, testes, dashboard, documentos institucionais e atas |
| [`Docs/institutional/reunioes/`](Docs/institutional/reunioes/) | Atas de reunião com o stakeholder |
| [`Docs/architecture/adr/`](Docs/architecture/adr/) | Registros de decisão arquitetural |
| [`sprints/`](sprints/) · [`entregas/`](entregas/) | Planejamento e registros de entregas |
| [`GLOSSARY.md`](GLOSSARY.md) | Linguagem do domínio jurídico usada no código |

## Como executar

Requisito: Node.js 22 (Docker não é obrigatório).

```bash
npm ci
npm run dev        # sobe PostgreSQL 16 local, migrations, dados sintéticos, API e web
npm run dev:reset  # apaga o banco local e recomeça do zero
```

Para testar o app Android ou o cadastro por um endereço HTTPS sem hospedagem, `npm run tunel` sobe o sistema neste computador com um Cloudflare Tunnel temporário (veja [`mobile/android/README.md`](mobile/android/README.md#sem-hospedagem-túnel-para-testes)). Serve para testes, não para uso real.

Variáveis locais opcionais ficam em `.env.local` (modelo em `.env.example`; nunca versione esses arquivos). Com Docker, `npm run db:up` sobe o PostgreSQL 16 + pgvector do `docker-compose.yml`.

Verificações (as mesmas do CI):

```bash
npm run typecheck && npm run lint && npm test && npm run secret-scan
```

## Como contribuir

1. Crie a branch a partir de uma issue: `feature/<issue>-<slug>`, `fix/<issue>-<slug>` ou `docs/<issue>-<slug>`.
2. Ao concluir, a branch é mesclada e apagada: a `main` é a única branch permanente do repositório.
3. Use **Conventional Commits** e abra o PR com o [template](.github/PULL_REQUEST_TEMPLATE.md).
4. Veja também [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) e [SECURITY.md](SECURITY.md).

> [!IMPORTANT]
> Nunca versione credenciais (OAB, PJe, certificados A1/A3, chaves de API). Consulte [SECURITY.md](SECURITY.md).

## Licença

Consulte o arquivo [LICENSE](LICENSE).
