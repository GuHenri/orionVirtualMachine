# ARQUITETURA — Orion Jurídico

> **Documentação geral (Google Docs):** <https://docs.google.com/document/d/15hExAWp9l7wS505E6Ip1ibyJHBbfkNCrhFMn6NbDsDQ/edit>
> **Fonte oficial:** documento de projeto no Google Docs — [2026_2-AN-CC-PIIV-Orion](https://docs.google.com/document/d/15hExAWp9l7wS505E6Ip1ibyJHBbfkNCrhFMn6NbDsDQ/edit), seção **12. Modelo de Dados (Web Application)** e **Apêndice I — Tecnologias Utilizadas**.
> **Modelo de dados (brModelo):** <https://app.brmodeloweb.com/publicview/6aee12c197ea3755640642b9>

## Visão geral

O Orion Jurídico é um **monólito modular API-first**, multi-tenant (vários escritórios na mesma infraestrutura, com dados isolados), organizado em um monorepo TypeScript:

```mermaid
flowchart LR
    U[Advogado / Paralegal / Gestor] -->|navegador| WEB
    subgraph Orion Jurídico
        WEB["apps/web<br/>Next.js 15 + React 19<br/>Mission Control · Cockpit · Decision Workspace"]
        API["apps/api<br/>NestJS 10 · API REST /v1"]
        WRK["apps/worker<br/>Processamento assíncrono (Outbox)"]
        DB[("PostgreSQL 16<br/>RLS por escritório · pgvector")]
    end
    WEB -->|BFF / cookie de sessão| API
    API --> DB
    WRK --> DB
    WRK --> DJEN[DJEN — publicações]
    WRK --> DATAJUD[DataJud / CNJ — andamentos]
    WRK --> JURIS[Jurisprudência TJDFT]
    API -. adaptador de IA .-> LLM[Gemini — Google]
    APP["mobile/android<br/>app híbrido: site (WebView) e lembretes de prazo"] --> U
    APP -->|WebView, conta Orion| WEB
```

## Componentes

| Componente | Caminho | Responsabilidade |
| --- | --- | --- |
| Aplicação Web | `apps/web` | Interfaces Legal Mission Control, Client & Matter Cockpit e Legal Decision Workspace; rotas BFF que mantêm a sessão em cookie HttpOnly |
| API | `apps/api` | Autenticação, autorização, regras de negócio, prazos processuais e integrações; migrations SQL em `apps/api/src/database` |
| Worker | `apps/worker` | Consulta às fontes oficiais fora da requisição do usuário, com novas tentativas e recuo exponencial (padrão Transactional Outbox) |
| Domínio | `packages/domain` | Regras de negócio puras (máquinas de estado, invariantes jurídicas) |
| Contratos | `packages/contracts` | Esquemas Zod compartilhados entre web e API |
| Segurança | `packages/security` | Catálogo de capabilities e autorização fail-closed |
| App Android | `mobile/android` | App híbrido (0.3.4, Java, sem dependências externas), com duas áreas: **Sistema** (o site do Orion numa `WebView`, `SistemaWeb.java`, conta Orion) e **Lembretes** (telas nativas com login Google, RF019/RF020, dados só no aparelho). Os lembretes não calculam prazos |

Fronteiras entre módulos: [`Docs/architecture/MODULE-BOUNDARIES.json`](Docs/architecture/MODULE-BOUNDARIES.json).

## Implantação

```mermaid
flowchart LR
    DEV[Merge na main] --> CI[GitHub Actions<br/>CI + teste de fumaça]
    CI --> IMG[(GitHub Container Registry<br/>imagem de demonstração)]
    IMG -. Deploy Hook .-> R[Render Web Service<br/>web + API + worker + PostgreSQL descartável]
    LP[Landing page<br/>Render Static Site] 
    DJEN[API pública do DJEN] -->|coleta manual a partir do Brasil| SH[Planilha Google] --> LS[Looker Studio]
```

| Parte | Situação em 06/12/2026 |
| --- | --- |
| Landing page | No ar: <https://orion-juridico.onrender.com> |
| Sistema web, API, worker e banco | Imagem única testada no GitHub Actions; a criação do serviço no Render depende de um integrante (credenciais) |
| Dashboard | Looker Studio ligado a [dados reais agregados](Docs/DASHBOARD.md) |
| Aplicativo Android | Testado em emulador; a área Sistema precisa de um endereço HTTPS do Orion definido na compilação (`ORION_WEB_URL`); para testes sem hospedagem existe `npm run tunel` (Cloudflare Tunnel); publicação na Play Console pendente |

Passo a passo e justificativa (Render em vez de Vercel): [`deploy/README.md`](deploy/README.md).

## Modelo de dados

O **modelo conceitual** do projeto está no brModelo (link acima) e na seção 12 do documento de projeto. A **implementação física atual** (migrations em `apps/api/src/database/migrations`) é maior que o diagrama abaixo, que mostra só o núcleo (escritórios, usuários e perfis, processos, coleta, prazos, auditoria e outbox). Há ainda tabelas de cadastro e verificação da OAB (`identities`, `oab_declarations`, `oab_claims` e relacionadas), análise com IA (`process_analyses`, `process_analysis_reviews`), monitoramento (`monitored_advocates`, `monitored_processes`, `process_monitoring`), notificações (`notifications`, `process_notifications`) e vínculos e automação de prazos. As tabelas de negócio têm `tenant_id` e Row-Level Security forçada; o mapa completo gerado das migrations está em [`Docs/data-model/`](Docs/data-model/).

```mermaid
erDiagram
    tenants ||--o{ users : possui
    tenants ||--o{ access_profiles : define
    access_profiles ||--o{ profile_capabilities : concede
    users ||--o{ memberships : participa
    access_profiles ||--o{ memberships : atribui
    tenants ||--o{ tracked_processes : acompanha
    tenants ||--o{ collection_runs : executa
    collection_runs ||--o{ collection_items : contem
    collection_runs ||--o{ tracked_processes : descobre
    tenants ||--o{ process_deadlines : controla
    process_deadlines ||--o{ process_deadline_revisions : historico
    users ||--o{ audit_events : registra
    tenants ||--o{ outbox_events : publica

    tenants {
        uuid id PK
        text slug
        text name
        text status
    }
    users {
        uuid id PK
        uuid tenant_id FK
        text email
        text password_hash
        text display_name
        text status
    }
    access_profiles {
        uuid id PK
        uuid tenant_id FK
        text code
        text name
    }
    profile_capabilities {
        uuid profile_id FK
        text capability
    }
    memberships {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK
        uuid profile_id FK
    }
    tracked_processes {
        uuid id PK
        uuid tenant_id FK
        text process_number
        int sigilo_level
        jsonb snapshot
        int movement_count
        date last_publication_at
    }
    collection_runs {
        uuid id PK
        uuid tenant_id FK
        text mode
        text status
        text correlation_id
    }
    collection_items {
        uuid id PK
        uuid run_id FK
        text process_number
        text status
        int attempts
    }
    process_deadlines {
        uuid id PK
        uuid tenant_id FK
        text process_number
        text status
        date availability_date
        date due_date
        uuid decided_by
        boolean needs_review
    }
    process_deadline_revisions {
        uuid id PK
        uuid deadline_id FK
        int revision_no
        text action
        text actor_kind
        date due_date
    }
    audit_events {
        uuid id PK
        uuid tenant_id FK
        uuid actor_user_id FK
        text action
        text entity
        text origin
        text correlation_id
    }
    outbox_events {
        uuid id PK
        uuid tenant_id FK
        text event_type
        text status
        int attempt_count
    }
```

Tabelas de apoio: `idempotency_keys` (evita repetir operações), `outbox_effects` (efeito único do worker) e `schema_migrations` (controle das migrations). Detalhes: [`Docs/architecture/DATABASE-ARCHITECTURE.md`](Docs/architecture/DATABASE-ARCHITECTURE.md).

## Integrações

| Fonte | Finalidade | Requisito |
| --- | --- | --- |
| DJEN (Diário de Justiça Eletrônico Nacional) | Publicações por inscrição OAB, fixando o TJDFT | RF003, RF005 |
| DataJud (CNJ) | Andamentos por número CNJ | RF011 |
| Jurisprudência do TJDFT | Consulta de decisões, sem fabricar inteiro teor | RF008 |
| Gemini (Google) | Extração de comandos e prazos e minutas, com revisão humana. O adaptador é `GeminiModelAdapter` (`apps/api/src/modules/ai-analysis/gateway/gemini.adapter.ts`), modelo padrão `gemini-flash-lite-latest` e chave só em `GEMINI_API_KEY`; sem a chave a análise falha fechada | RF012, RNF009 |
| PJe | **Não integrado.** Andamentos vêm do DataJud e as publicações do DJEN; consulta ao PJe e trava de tomada de ciência dependem de viabilidade e autorização e não existem no código | RF009, RF011 |

Fontes oficiais são preferidas a web scraping. Cada fonte fica em um adaptador próprio (RNF008).

### Limites conhecidos (conferidos no código em 06/12/2026)

- **IA:** o provedor é o **Gemini (Google)**. Não há integração com Claude no produto; o Claude Code e o Google Antigravity foram usados apenas como assistentes de programação. A análise (resumo, comandos, candidatos de prazo e triagem) fica **desligada por padrão** (`AI_ANALYSIS_ENABLED`) e na demonstração hospedada. A geração de **minuta** (parte do RF012) ainda não existe no código.
- **PJe:** não há cliente do PJe. A **tomada de ciência (RF009)** e os **documentos (RF010)** não estão implementados (o módulo `documents` é só um esqueleto) e, por isso, não têm teste; os itens pós-MVP (RF014, RF015, RNF002, RNF004) também não.
- **pgvector:** a extensão está habilitada no banco, mas a **busca semântica não foi implementada**.
- **Aplicativo:** só Android; sem notificações push (pós-MVP).

## Segurança e privacidade

- **Isolamento por escritório:** `SET LOCAL app.tenant_id` na transação + RLS forçada no PostgreSQL (RF002, RNF006).
- **Autenticação:** sessão em cookie HttpOnly com proteção CSRF; autorização por capabilities do perfil e vínculo com o caso (RF013).
- **Papéis de banco separados:** `juridico` (migrations), `juridico_app` (API) e `juridico_worker` (apenas funções controladas).
- **Auditoria imutável:** `audit_events` sem UPDATE/DELETE para a aplicação (RF018, RNF011).
- **Logs sanitizados** e varredura de segredos no CI (RNF007).
- **IA sob supervisão humana:** a IA não confirma prazo nem publica minuta sem aprovação (RNF010).

Mais detalhes: [`Docs/architecture/SECURITY-ARCHITECTURE.md`](Docs/architecture/SECURITY-ARCHITECTURE.md) e [`Docs/architecture/AI-GOVERNANCE.md`](Docs/architecture/AI-GOVERNANCE.md).

## Tecnologias

| Camada | Tecnologia |
| --- | --- |
| Front-end web | Next.js 15, React 19, TypeScript |
| Back-end | NestJS 10, Node.js 22, Zod, `pg` (SQL parametrizado, sem ORM) |
| Banco de dados | PostgreSQL 16 + extensão pgvector habilitada (Docker Compose); busca vetorial ainda não implementada |
| Aplicativo | Android nativo (Java 17) |
| Testes | Vitest, Testing Library, Testcontainers, Qase.io |
| CI | GitHub Actions (typecheck, lint, testes, secret-scan, audit) |
| Gestão | GitHub Projects (#125), GitHub Issues |
| Analítica | Looker Studio |

Justificativa de cada escolha: Apêndice I do documento de projeto.

## Decisões arquiteturais (ADRs)

| ADR | Decisão |
| --- | --- |
| [001](Docs/architecture/adr/001-modular-monolith.md) | Monólito modular |
| [002](Docs/architecture/adr/002-multi-tenancy.md) | Multi-tenancy com RLS |
| [003](Docs/architecture/adr/003-authorization.md) | Autorização por capabilities e vínculo |
| [004](Docs/architecture/adr/004-event-outbox.md) | Transactional Outbox |
| [005](Docs/architecture/adr/005-ai-governance.md) | Governança da IA |
| [006](Docs/architecture/adr/006-document-storage.md) | Armazenamento de documentos |
| [007](Docs/architecture/adr/007-search-and-vector.md) | Busca e vetores |
| [008](Docs/architecture/adr/008-migrations.md) | Migrations |
| [009](Docs/architecture/adr/009-observability.md) | Observabilidade |
| [010](Docs/architecture/adr/010-deployment.md) | Implantação |
| [011](Docs/architecture/adr/011-coleta-processual-fila-postgres.md) | Coleta processual com fila no PostgreSQL |
| [012](Docs/architecture/adr/012-prazos-processuais.md) | Prazos processuais |
| [013](Docs/architecture/adr/013-analise-processual-ia-gemini.md) | Análise processual assistida por IA (Gemini), com revisão humana |
| [014](Docs/architecture/adr/014-identidade-global-e-verificacao-oab.md) | Identidade global e verificação da OAB |
| [015](Docs/architecture/adr/015-oab-autodeclarada.md) | OAB autodeclarada, com permissões restritas |
| [016](Docs/architecture/adr/016-sigilo-nao-verificado-fail-closed.md) | Sigilo não verificado bloqueia a análise com IA |
| [017](Docs/architecture/adr/017-oab-confirmada-no-cadastro.md) | Nome da OAB confirmado no cadastro |
| [018](Docs/architecture/adr/018-monitoramento-continuo-de-processos.md) | Monitoramento contínuo de processos |
