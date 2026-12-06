/**
 * Modelo curado do mapa de dados (engenharia reversa do schema real).
 *
 * Fonte de verdade técnica: Docs/data-model/schema.sql (gerado por pg_dump a partir das migrations).
 * Este arquivo acrescenta só o que o schema não diz: domínio de negócio, significado em português,
 * layout dos diagramas conceituais e relacionamentos INFERIDOS (sem FK), cada um com evidência no código.
 *
 * `build-docs.mjs` confere este arquivo contra o schema.sql e falha quando eles divergem
 * (tabela nova sem domínio, FK nova não documentada, FK documentada que sumiu, evidência que sumiu).
 *
 * Convenções de campo: [nome, tipo, marca]. Marca: "pk" chave primária, "fk" chave estrangeira,
 * "ref" referência sem FK (relacionamento inferido), "" atributo comum.
 */

/** Relacionamento explícito: chave = `tabela(colunas)->tabela_alvo`, exatamente como no schema.sql. */
const fk = (key, card, meaning) => ({ kind: "explicit", key, card, meaning });

/** Relacionamento inferido: existe no código, não no banco. `evidence.pattern` precisa continuar no arquivo. */
const inferred = (from, to, card, meaning, file, pattern) => ({ kind: "inferred", from, to, card, meaning, evidence: { file, pattern } });

export const domains = [
  {
    id: "escritorios",
    name: "Escritórios e Acesso",
    summary:
      "Quem trabalha em cada escritório (tenant) e o que cada pessoa pode fazer. É a raiz do isolamento multi-tenant: quase todas as demais tabelas carregam tenant_id.",
    tables: ["tenants", "users", "access_profiles", "memberships", "profile_capabilities"],
    focal: "tenants",
    width: 1000,
    height: 732,
    entities: {
      identities: { x: 380, y: 44, w: 220, anchor: true },
      tenants: { x: 40, y: 160, w: 220 },
      users: { x: 380, y: 160, w: 220 },
      access_profiles: { x: 40, y: 400, w: 220 },
      memberships: { x: 380, y: 400, w: 220 },
      profile_capabilities: { x: 40, y: 600, w: 220 },
    },
    edges: [
      { from: ["tenants", "right", 260], to: ["users", "left", 260], card: ["1", "N"], label: "TEM" },
      { from: ["users", "top", 490], to: ["identities", "bottom", 490], card: ["N", "0..1"], label: "LIGADO A" },
      { from: ["tenants", "bottom", 150], to: ["access_profiles", "top", 150], card: ["1", "N"], label: "DEFINE" },
      { from: ["access_profiles", "right", 464], to: ["memberships", "left", 464], card: ["1", "N"], label: "ATRIBUÍDO" },
      { from: ["users", "bottom", 490], to: ["memberships", "top", 490], card: ["1", "0..1"] },
      { from: ["access_profiles", "bottom", 150], to: ["profile_capabilities", "top", 150], card: ["1", "N"], label: "CONCEDE" },
    ],
    relationships: [
      fk("users(tenant_id)->tenants", "N : 1", "Todo usuário pertence a exatamente um escritório."),
      fk("users(identity_id)->identities", "N : 0..1", "Usuário do escritório ligado à Identidade Global da pessoa; contas antigas ainda sem identidade ficam nulas até a primeira autenticação."),
      fk("access_profiles(tenant_id)->tenants", "N : 1", "Cada escritório define seus próprios perfis de acesso (código único por escritório)."),
      fk("memberships(user_id, tenant_id)->users", "0..1 : 1", "Vínculo que dá um perfil ao usuário; no máximo um por usuário (UNIQUE tenant_id, user_id)."),
      fk("memberships(profile_id, tenant_id)->access_profiles", "N : 1", "O perfil atribuído precisa ser do mesmo escritório (FK composta com tenant_id)."),
      fk("memberships(tenant_id)->tenants", "N : 1", "Vínculo pertence ao escritório."),
      fk("profile_capabilities(profile_id)->access_profiles", "N : 1", "Capacidades (permissões) de cada perfil; apagadas junto com o perfil (ON DELETE CASCADE)."),
    ],
  },
  {
    id: "identidade",
    name: "Identidade e Sessões",
    summary:
      "A credencial global da pessoa (e-mail e senha), acima dos usuários por escritório, com sessões, tokens de e-mail e o rascunho de cadastro que existe só até a confirmação.",
    tables: ["identities", "auth_sessions", "auth_tokens", "signup_drafts"],
    focal: "identities",
    width: 1000,
    height: 644,
    entities: {
      users: { x: 40, y: 44, w: 240, anchor: true },
      oab_claims: { x: 720, y: 44, w: 240, anchor: true },
      auth_sessions: { x: 40, y: 160, w: 240 },
      identities: { x: 380, y: 160, w: 240 },
      signup_drafts: { x: 720, y: 160, w: 240 },
      auth_tokens: { x: 380, y: 440, w: 240 },
    },
    edges: [
      { from: ["identities", "left", 240], to: ["auth_sessions", "right", 240], card: ["0..1", "N"], label: "ABRE" },
      { from: ["identities", "bottom", 500], to: ["auth_tokens", "top", 500], card: ["1", "N"], label: "RECEBE" },
      { from: ["auth_sessions", "top", 160], to: ["users", "bottom", 160], card: ["N", "0..1"], inferred: true },
      { from: ["users", "right", 68], to: ["identities", "top", 500], card: ["N", "0..1"] },
      { from: ["signup_drafts", "left", 260], to: ["identities", "right", 260], label: "ORIGINA", inferred: true },
      { from: ["signup_drafts", "top", 840], to: ["oab_claims", "bottom", 840], label: "ORIGINA", inferred: true },
    ],
    relationships: [
      fk("auth_sessions(identity_id)->identities", "N : 0..1", "Sessão autenticada da identidade; sessões legadas por usuário podem não ter identidade."),
      fk("auth_tokens(identity_id)->identities", "N : 1", "Tokens de uso único (confirmação de e-mail, redefinição de senha), guardados só como hash."),
      inferred("auth_sessions.user_id", "users.id", "N : 0..1", "A sessão guarda o usuário ativo, sem FK.", "apps/api/src/database/migrations/auth-migration.ts", "INSERT INTO auth_sessions (jti, identity_id, scope, user_id, tenant_id"),
      inferred("auth_sessions.tenant_id", "tenants.id", "N : 0..1", "A sessão guarda o escritório ativo, sem FK.", "apps/api/src/database/migrations/auth-migration.ts", "INSERT INTO auth_sessions (jti, identity_id, scope, user_id, tenant_id"),
      inferred("signup_drafts", "identities", "1 → 0..1", "Ao confirmar o e-mail, o rascunho vira Identidade Global, Espaço Individual, usuário e vínculo, e então é apagado. É um fluxo, não uma referência guardada.", "apps/api/src/database/migrations/auth-autodeclarada-migration.ts", "SELECT * INTO d FROM signup_drafts WHERE token_hash = p_hash"),
      inferred("signup_drafts", "oab_claims", "1 → 0..1", "Os dados da OAB do rascunho (UF, HMAC global, OAB cifrada, nome de referência) são copiados para o Pedido de Verificação da OAB.", "apps/api/src/database/migrations/auth-autodeclarada-migration.ts", "INSERT INTO oab_claims (identity_id, tenant_id, user_id, uf, global_hmac"),
    ],
  },
  {
    id: "oab",
    name: "Verificação da OAB",
    summary:
      "A reivindicação de uma inscrição OAB por uma identidade, com declaração de titularidade, evidências, eventos de decisão e os revisores de plataforma que decidem.",
    tables: ["oab_claims", "oab_declarations", "oab_verification_evidence", "oab_verification_events", "platform_reviewers"],
    focal: "oab_claims",
    width: 1000,
    height: 712,
    entities: {
      identities: { x: 40, y: 44, w: 300, anchor: true },
      users: { x: 380, y: 44, w: 240, anchor: true },
      platform_reviewers: { x: 40, y: 160, w: 220 },
      oab_claims: { x: 380, y: 160, w: 240 },
      oab_declarations: { x: 40, y: 490, w: 240 },
      oab_verification_evidence: { x: 380, y: 490, w: 240 },
      oab_verification_events: { x: 720, y: 490, w: 240 },
    },
    edges: [
      { from: ["oab_claims", "top", 440], to: ["identities", "bottom", 300], card: ["N", "1"], label: "REIVINDICA", via: 134 },
      { from: ["oab_claims", "top", 560], to: ["users", "bottom", 560], card: ["N", "1"] },
      { from: ["platform_reviewers", "top", 150], to: ["identities", "bottom", 150], card: ["0..1", "1"] },
      { from: ["oab_claims", "bottom", 420], to: ["oab_declarations", "top", 160], card: ["1", "N"], via: 448 },
      { from: ["oab_claims", "bottom", 500], to: ["oab_verification_evidence", "top", 500], card: ["1", "N"] },
      { from: ["oab_claims", "bottom", 580], to: ["oab_verification_events", "top", 840], card: ["1", "N"], via: 460 },
      { from: ["oab_verification_events", "left", 580], to: ["oab_verification_evidence", "right", 580], card: ["N", "N"], inferred: true },
    ],
    relationships: [
      fk("oab_claims(identity_id)->identities", "N : 1", "A identidade que reivindica a inscrição; no máximo um pedido ativo (pendente ou verificado) por identidade (índice único parcial)."),
      fk("oab_claims(user_id, tenant_id)->users", "N : 1", "Usuário do Espaço Individual em que o pedido nasceu."),
      fk("oab_claims(tenant_id)->tenants", "N : 1", "Escritório do pedido."),
      fk("oab_declarations(claim_id)->oab_claims", "N : 1", "Declaração de titularidade aceita (versão e hash do texto). Pré-requisito, nunca prova."),
      fk("oab_verification_evidence(claim_id)->oab_claims", "N : 1", "Evidência registrada por um revisor (conteúdo com hash)."),
      fk("oab_verification_evidence(recorded_by)->identities", "N : 0..1", "Quem registrou a evidência."),
      fk("oab_verification_events(claim_id)->oab_claims", "N : 1", "Trilha de mudanças de status do pedido."),
      fk("oab_verification_events(actor_identity_id)->identities", "N : 0..1", "Quem fez a mudança; nulo quando é o próprio sistema."),
      fk("platform_reviewers(identity_id)->identities", "0..1 : 1", "Revisor de Verificação é um papel de plataforma dado a uma identidade, não uma capacidade de escritório."),
      inferred("oab_verification_events.evidence_ids[]", "oab_verification_evidence.id", "N : N", "Cada evento cita as evidências que embasaram a decisão, num array de UUID sem FK.", "apps/api/src/database/migrations/auth-migration.ts", "evidence_ids UUID[]"),
    ],
  },
  {
    id: "coleta",
    name: "Coleta Processual",
    summary:
      "Execuções assíncronas que descobrem pelo DJEN os processos ligados à OAB e consultam cada um no DataJud, guardando o último Resultado Conclusivo como Processo Acompanhado.",
    tables: ["collection_runs", "collection_items", "tracked_processes"],
    focal: "collection_runs",
    width: 1000,
    height: 496,
    entities: {
      users: { x: 40, y: 44, w: 240, anchor: true },
      collection_runs: { x: 40, y: 160, w: 240 },
      collection_items: { x: 380, y: 160, w: 240 },
      tracked_processes: { x: 720, y: 160, w: 240 },
    },
    edges: [
      { from: ["users", "bottom", 160], to: ["collection_runs", "top", 160], card: ["0..1", "N"], label: "SOLICITA" },
      { from: ["collection_runs", "right", 260], to: ["collection_items", "left", 260], card: ["1", "N"], label: "CONSULTA" },
      { from: ["collection_items", "right", 260], to: ["tracked_processes", "left", 260], card: ["N", "0..1"], label: "Nº PROCESSO", inferred: true },
      { from: ["tracked_processes", "bottom", 840], to: ["collection_runs", "bottom", 220], card: ["N", "0..1"], label: "ORIGEM", inferred: true, via: 456 },
    ],
    relationships: [
      fk("collection_runs(requested_by, tenant_id)->users", "N : 0..1", "Quem pediu a coleta; nulo em execuções do sistema."),
      fk("collection_runs(tenant_id)->tenants", "N : 1", "Escritório da coleta; uma execução ativa por consulta (índice único parcial em query_fingerprint)."),
      fk("collection_items(run_id, tenant_id)->collection_runs", "N : 1", "Um item por processo consultado em cada execução (UNIQUE run_id, process_number)."),
      fk("collection_items(tenant_id)->tenants", "N : 1", "Escritório do item."),
      fk("tracked_processes(tenant_id)->tenants", "N : 1", "Processo Acompanhado é único por escritório e número (UNIQUE tenant_id, process_number)."),
      inferred("collection_items(tenant_id, process_number)", "tracked_processes(tenant_id, process_number)", "N : 0..1", "O item consultado atualiza o Processo Acompanhado de mesmo número; a junção é feita por número do processo.", "apps/api/src/modules/legal-integrations/collection/collection-runs.repository.ts", "LEFT JOIN tracked_processes t ON t.tenant_id = i.tenant_id AND t.process_number = i.process_number"),
      inferred("tracked_processes.origin_run_id", "collection_runs.id", "N : 0..1", "Execução que gravou o último resultado do processo, sem FK.", "apps/api/src/database/migrations/collection-migration.ts", "origin_run_id = v_item.run_id"),
    ],
  },
  {
    id: "prazos",
    name: "Prazos Processuais",
    summary:
      "Candidatos, prazos sugeridos e prazos confirmados extraídos das Publicações Judiciais, com o histórico de revisões, as expectativas de prazo condicionado e as buscas automáticas.",
    tables: ["process_deadlines", "process_deadline_revisions", "deadline_expectations", "deadline_automation_runs"],
    focal: "process_deadlines",
    width: 1000,
    height: 816,
    entities: {
      users: { x: 380, y: 44, w: 260, anchor: true },
      tracked_processes: { x: 720, y: 44, w: 240, anchor: true },
      deadline_automation_runs: { x: 40, y: 160, w: 240 },
      process_deadlines: { x: 380, y: 160, w: 260 },
      deadline_expectations: { x: 720, y: 160, w: 240 },
      process_deadline_revisions: { x: 390, y: 540, w: 240 },
    },
    edges: [
      { from: ["process_deadlines", "bottom", 510], to: ["process_deadline_revisions", "top", 510], card: ["1", "N"], label: "REVISADO EM" },
      { from: ["process_deadlines", "right", 220], to: ["deadline_expectations", "left", 220], card: ["1", "0..1"], label: "CONDICIONA" },
      { from: ["process_deadlines", "top", 540], to: ["users", "bottom", 540], card: ["N", "0..1"], label: "DECIDIDO POR" },
      { from: ["deadline_automation_runs", "top", 160], to: ["users", "bottom", 420], card: ["N", "1"], label: "SOLICITA", via: 136 },
      { from: ["process_deadlines", "top", 600], to: ["tracked_processes", "bottom", 780], card: ["N", "0..1"], label: "Nº PROCESSO", inferred: true, via: 136 },
    ],
    relationships: [
      fk("process_deadlines(tenant_id)->tenants", "N : 1", "Um prazo por publicação, processo e regra (UNIQUE tenant_id, publication_ref, process_number, rule_id)."),
      fk("process_deadlines(decided_by, tenant_id)->users", "N : 0..1", "Advogado que confirmou ou corrigiu o vencimento; nulo enquanto é só candidato ou sugerido."),
      fk("process_deadline_revisions(deadline_id, tenant_id)->process_deadlines", "N : 1", "Histórico numerado de cada mudança do prazo (UNIQUE deadline_id, revision_no)."),
      fk("process_deadline_revisions(actor_user_id, tenant_id)->users", "N : 0..1", "Autor da revisão; nulo quando actor_kind = SYSTEM."),
      fk("process_deadline_revisions(tenant_id)->tenants", "N : 1", "Escritório da revisão."),
      fk("deadline_expectations(deadline_id, tenant_id)->process_deadlines", "0..1 : 1", "Expectativa de Prazo: no máximo uma por prazo (UNIQUE tenant_id, deadline_id)."),
      fk("deadline_expectations(confirmed_by, tenant_id)->users", "N : 0..1", "Quem confirmou o marco que inicia o prazo."),
      fk("deadline_expectations(condition_confirmed_by, tenant_id)->users", "N : 0..1", "Quem confirmou a condição do prazo."),
      fk("deadline_expectations(tenant_id)->tenants", "N : 1", "Escritório da expectativa."),
      fk("deadline_automation_runs(requested_by, tenant_id)->users", "N : 1", "Quem disparou a busca automática; uma execução RUNNING por escritório (índice único parcial)."),
      fk("deadline_automation_runs(tenant_id)->tenants", "N : 1", "Escritório da busca."),
      inferred("process_deadlines(tenant_id, process_number)", "tracked_processes(tenant_id, process_number)", "N : 0..1", "O nível de sigilo do Processo Acompanhado de mesmo número é lido para restringir o prazo (Segredo de Justiça).", "apps/api/src/modules/deadlines/deadlines.service.ts", "SELECT sigilo_level FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2"),
    ],
    notes: [
      "publication_ref aponta para a Publicação Judicial no DJEN, que não é armazenada em tabela própria.",
      "deadline_automation_runs só guarda contadores (processes_found, deadlines_created…); os prazos que ela cria não guardam referência à execução.",
    ],
  },
  {
    id: "representacao",
    name: "Representação",
    summary:
      "Advogados Monitorados pelo escritório (identificados só por HMAC da OAB) e os Vínculos de Representação, que são declarações humanas do polo representado em cada processo.",
    tables: ["monitored_advocates", "process_representations"],
    focal: "monitored_advocates",
    width: 1000,
    height: 496,
    entities: {
      users: { x: 40, y: 44, w: 240, anchor: true },
      tracked_processes: { x: 380, y: 44, w: 260, anchor: true },
      process_deadlines: { x: 720, y: 44, w: 240, anchor: true },
      monitored_advocates: { x: 40, y: 160, w: 240 },
      process_representations: { x: 380, y: 160, w: 260 },
    },
    edges: [
      { from: ["monitored_advocates", "right", 250], to: ["process_representations", "left", 250], card: ["1", "N"], label: "REPRESENTA" },
      { from: ["process_representations", "bottom", 460], to: ["process_representations", "bottom", 580], card: ["N", "0..1"], label: "SUBSTITUI", self: 456 },
      { from: ["process_representations", "top", 510], to: ["tracked_processes", "bottom", 510], card: ["N", "0..1"], label: "Nº PROCESSO", inferred: true },
      { from: ["process_representations", "right", 250], to: ["process_deadlines", "bottom", 840], card: ["N", "N"], label: "POLO", inferred: true },
      { from: ["monitored_advocates", "top", 160], to: ["users", "bottom", 160], card: ["N", "1"], label: "CADASTRADO" },
    ],
    relationships: [
      fk("monitored_advocates(tenant_id)->tenants", "N : 1", "Escritório que monitora; um ativo por UF + HMAC da OAB (índice único parcial)."),
      fk("monitored_advocates(created_by, tenant_id)->users", "N : 1", "Quem cadastrou o advogado monitorado."),
      fk("monitored_advocates(deactivated_by, tenant_id)->users", "N : 0..1", "Quem desativou."),
      fk("process_representations(advocate_id, tenant_id)->monitored_advocates", "N : 1", "Advogado cujo polo foi declarado; um vínculo ativo por processo e advogado (índice único parcial)."),
      fk("process_representations(supersedes_id, tenant_id)->process_representations", "N : 0..1", "Correção por substituição: o novo vínculo aponta para o que corrigiu."),
      fk("process_representations(declared_by, tenant_id)->users", "N : 1", "Quem declarou o vínculo."),
      fk("process_representations(ended_by, tenant_id)->users", "N : 0..1", "Quem encerrou o vínculo."),
      fk("process_representations(tenant_id)->tenants", "N : 1", "Escritório do vínculo."),
      inferred("process_representations(tenant_id, process_number)", "tracked_processes(tenant_id, process_number)", "N : 0..1", "O sigilo do Processo Acompanhado de mesmo número é consultado ao exibir o vínculo.", "apps/api/src/modules/deadlines/links.service.ts", "SELECT sigilo_level FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2"),
      inferred("process_representations(tenant_id, process_number)", "process_deadlines(tenant_id, process_number)", "N : N", "Os polos ativos declarados para o processo entram na avaliação do Destinatário do Prazo.", "apps/api/src/modules/deadlines/deadlines.service.ts", "SELECT pole FROM process_representations WHERE tenant_id=$1 AND process_number=$2"),
    ],
  },
  {
    id: "plataforma",
    name: "Plataforma (transversal)",
    summary:
      "Infraestrutura usada por todos os domínios: trilha de auditoria, eventos de saída (outbox) para o worker, idempotência de requisições e controle das migrations.",
    tables: ["audit_events", "outbox_events", "outbox_effects", "idempotency_keys", "schema_migrations"],
    focal: "audit_events",
    width: 1000,
    height: 598,
    entities: {
      users: { x: 40, y: 44, w: 260, anchor: true },
      tenants: { x: 380, y: 44, w: 240, anchor: true },
      audit_events: { x: 40, y: 160, w: 260 },
      outbox_events: { x: 380, y: 160, w: 240 },
      idempotency_keys: { x: 720, y: 160, w: 260 },
      outbox_effects: { x: 380, y: 430, w: 240 },
      schema_migrations: { x: 720, y: 430, w: 260 },
    },
    edges: [
      { from: ["tenants", "bottom", 420], to: ["audit_events", "top", 260], card: ["1", "N"], via: 126 },
      { from: ["tenants", "bottom", 500], to: ["outbox_events", "top", 500], card: ["1", "N"] },
      { from: ["tenants", "bottom", 580], to: ["idempotency_keys", "top", 840], card: ["1", "N"], via: 126 },
      { from: ["outbox_events", "bottom", 500], to: ["outbox_effects", "top", 500], card: ["1", "0..1"], label: "APLICA" },
      { from: ["audit_events", "top", 170], to: ["users", "bottom", 170], card: ["N", "0..1"], inferred: true },
    ],
    relationships: [
      fk("audit_events(tenant_id)->tenants", "N : 1", "Trilha de auditoria imutável por escritório (quem, quando, o quê, origem)."),
      fk("outbox_events(tenant_id)->tenants", "N : 1", "Evento a publicar pelo worker (padrão outbox transacional)."),
      fk("outbox_effects(outbox_id)->outbox_events", "0..1 : 1", "Efeito aplicado pelo worker; no máximo um por evento (UNIQUE outbox_id), o que garante a idempotência."),
      fk("outbox_effects(tenant_id)->tenants", "N : 1", "Escritório do efeito."),
      fk("idempotency_keys(tenant_id)->tenants", "N : 1", "Resposta guardada por operação e chave (UNIQUE tenant_id, operation, key)."),
      inferred("audit_events.actor_user_id", "users.id", "N : 0..1", "Autor da ação auditada, sem FK.", "apps/api/src/modules/platform/audit/audit.repository.ts", "tenant_id, actor_user_id, action, entity, entity_id"),
      inferred("audit_events(entity, entity_id)", "várias tabelas", "N : 0..1", "Referência polimórfica à entidade auditada. Valores observados no código: user, session, oab_claim, collection_run, process_deadline, monitored_advocate, process_representation, deadline_automation_run.", "apps/api/src/modules/deadlines/deadlines.service.ts", 'entity: "process_deadline"'),
      inferred("audit_events / outbox_events / collection_runs .correlation_id", "(mesma requisição)", "correlação", "O mesmo correlation_id liga registros criados na mesma requisição ou execução. É rastreio, não chave.", "apps/api/src/modules/platform/outbox/outbox.repository.ts", "correlation_id"),
    ],
    notes: ["schema_migrations é o controle interno do migrator (id e checksum de cada migration aplicada) e não se relaciona com nenhuma tabela."],
  },
];

/** Significado de negócio e atributos relevantes de cada tabela (os demais estão no Liam ERD). */
export const entities = {
  tenants: { name: "Escritório", tag: "Tenant", meaning: "Escritório de advocacia (tenant). O Espaço Individual criado no autocadastro também é um escritório.", fields: [["id", "uuid", "pk"], ["slug", "text · único", ""], ["name", "text", ""], ["status", "text", ""], ["created_at", "timestamptz", ""]] },
  users: { name: "Usuário do escritório", tag: "User", meaning: "Pessoa dentro de um escritório. Liga-se à Identidade Global para autenticar.", fields: [["id", "uuid", "pk"], ["tenant_id", "uuid", "fk"], ["identity_id", "uuid · opcional", "fk"], ["email", "text", ""], ["display_name", "text", ""], ["status", "text", ""]] },
  access_profiles: { name: "Perfil de acesso", tag: "AccessProfile", meaning: "Conjunto nomeado de capacidades dentro de um escritório (ex.: solo_lawyer, declared_lawyer).", fields: [["id", "uuid", "pk"], ["tenant_id", "uuid", "fk"], ["code", "text · único", ""], ["name", "text", ""]] },
  memberships: { name: "Vínculo de acesso", tag: "Membership", meaning: "Atribui um perfil de acesso a um usuário no escritório.", fields: [["id", "uuid", "pk"], ["tenant_id", "uuid", "fk"], ["user_id", "uuid", "fk"], ["profile_id", "uuid", "fk"]] },
  profile_capabilities: { name: "Capacidade do perfil", tag: "Capability", meaning: "Permissão concedida a um perfil (ex.: representation:manage).", fields: [["profile_id", "uuid", "pk"], ["capability", "text", "pk"]] },
  identities: { name: "Identidade Global", tag: "Identity", meaning: "Credencial única da pessoa (e-mail e senha), acima dos usuários por escritório.", fields: [["id", "uuid", "pk"], ["email_normalized", "text · único", ""], ["password_hash", "text · hash", ""], ["email_verified_at", "timestamptz", ""], ["onboarding_required", "boolean", ""], ["status", "text", ""], ["failed_attempts", "integer", ""], ["locked_until", "timestamptz", ""]] },
  auth_sessions: { name: "Sessão autenticada", tag: "Session", meaning: "Sessão emitida no login (identificada pelo jti do token), revogável.", fields: [["jti", "uuid", "pk"], ["identity_id", "uuid · opcional", "fk"], ["scope", "text", ""], ["user_id", "uuid", "ref"], ["tenant_id", "uuid", "ref"], ["expires_at", "timestamptz", ""], ["revoked_at", "timestamptz", ""]] },
  auth_tokens: { name: "Token de e-mail", tag: "AuthToken", meaning: "Token de uso único enviado por e-mail (confirmação, redefinição de senha), guardado só como hash.", fields: [["id", "uuid", "pk"], ["identity_id", "uuid", "fk"], ["purpose", "text", ""], ["token_hash", "text · único", ""], ["expires_at", "timestamptz", ""], ["consumed_at", "timestamptz", ""]] },
  signup_drafts: { name: "Rascunho de cadastro", tag: "SignupDraft", meaning: "Cadastro aguardando confirmação do e-mail. Expira e é apagado quando vira identidade.", fields: [["id", "uuid", "pk"], ["token_hash", "text · único", ""], ["email_normalized", "text", ""], ["uf", "char(2)", ""], ["global_hmac", "text", ""], ["oab_hint", "text", ""], ["oab_ciphertext", "text · cifrado", ""], ["reference_name", "text", ""], ["expires_at", "timestamptz", ""]] },
  oab_claims: { name: "Pedido de Verificação da OAB", tag: "OabClaim", meaning: "Reivindicação de uma inscrição OAB por uma identidade. Só vira VERIFIED por revisão independente com evidência.", fields: [["id", "uuid", "pk"], ["identity_id", "uuid", "fk"], ["user_id", "uuid", "fk"], ["uf", "char(2)", ""], ["global_hmac", "text", ""], ["oab_hint", "text", ""], ["oab_ciphertext", "text · cifrado", ""], ["reference_name", "text", ""], ["name_source", "text", ""], ["status", "text", ""], ["decided_at", "timestamptz", ""]] },
  oab_declarations: { name: "Declaração de titularidade", tag: "Declaration", meaning: "Aceite do texto de declaração (versão e hash). Pré-requisito, nunca prova de titularidade.", fields: [["id", "uuid", "pk"], ["claim_id", "uuid", "fk"], ["text_version", "text", ""], ["text_sha256", "text", ""], ["declared_at", "timestamptz", ""], ["proves_ownership", "boolean", ""]] },
  oab_verification_evidence: { name: "Evidência de verificação", tag: "Evidence", meaning: "Evidência registrada por um revisor para decidir o pedido.", fields: [["id", "uuid", "pk"], ["claim_id", "uuid", "fk"], ["recorded_by", "uuid", "fk"], ["kind", "text", ""], ["payload", "jsonb", ""], ["content_sha256", "text", ""]] },
  oab_verification_events: { name: "Evento de verificação", tag: "VerificationEvent", meaning: "Cada mudança de status do pedido, com autor, justificativa e evidências citadas.", fields: [["id", "uuid", "pk"], ["claim_id", "uuid", "fk"], ["actor_identity_id", "uuid", "fk"], ["action", "text", ""], ["evidence_ids", "uuid[]", "ref"], ["before_status", "text", ""], ["after_status", "text", ""]] },
  platform_reviewers: { name: "Revisor de Verificação", tag: "PlatformReviewer", meaning: "Papel de plataforma que decide pedidos de verificação da OAB.", fields: [["identity_id", "uuid", "pk"], ["active", "boolean", ""], ["granted_by", "text", ""], ["granted_at", "timestamptz", ""]] },
  collection_runs: { name: "Execução de Coleta", tag: "ProcessCollection", meaning: "Coleta Processual completa (FULL) ou incremental (INCREMENTAL), retomável após falha ou pausa.", fields: [["id", "uuid", "pk"], ["requested_by", "uuid · opcional", "fk"], ["origin", "text", ""], ["mode", "text", ""], ["status", "text", ""], ["query", "jsonb", ""], ["query_fingerprint", "text", ""], ["discovery_done", "boolean", ""], ["correlation_id", "text", ""], ["started_at", "timestamptz", ""], ["finished_at", "timestamptz", ""]] },
  collection_items: { name: "Item de coleta", tag: "CollectionItem", meaning: "Consulta de um processo ao DataJud dentro de uma execução, com tentativas e motivo da falha.", fields: [["id", "uuid", "pk"], ["run_id", "uuid", "fk"], ["process_number", "text", "ref"], ["status", "text", ""], ["attempts", "integer", ""], ["last_failure_code", "text", ""], ["last_http_status", "integer", ""], ["anomaly", "text", ""], ["finished_at", "timestamptz", ""]] },
  tracked_processes: { name: "Processo Acompanhado", tag: "TrackedProcess", meaning: "Processo que o DJEN listou para o escritório, com o último Resultado Conclusivo do DataJud.", fields: [["id", "uuid", "pk"], ["process_number", "text · único", ""], ["last_publication_at", "date", ""], ["datajud_quality", "text", ""], ["snapshot", "jsonb", ""], ["movement_count", "integer", ""], ["sigilo_level", "integer", ""], ["collected_at", "timestamptz", ""], ["origin_run_id", "uuid", "ref"]] },
  process_deadlines: { name: "Prazo processual", tag: "Deadline", meaning: "Candidato a Prazo, Prazo Sugerido ou Prazo Confirmado, conforme o status, derivado de uma Publicação Judicial.", fields: [["id", "uuid", "pk"], ["publication_ref", "text", ""], ["process_number", "text", "ref"], ["rule_id", "text", ""], ["origin", "text", ""], ["candidate_status", "text", ""], ["status", "text", ""], ["availability_date", "date · D0", ""], ["suggested_due_date", "date", ""], ["due_date", "date", ""], ["due_date_source", "text", ""], ["decided_by", "uuid", "fk"], ["needs_review", "boolean", ""], ["recipient_class", "text", ""]] },
  process_deadline_revisions: { name: "Revisão do prazo", tag: "DeadlineRevision", meaning: "Histórico imutável e numerado de cada mudança de status ou vencimento do prazo.", fields: [["id", "uuid", "pk"], ["deadline_id", "uuid", "fk"], ["revision_no", "integer", ""], ["action", "text", ""], ["actor_kind", "text", ""], ["actor_user_id", "uuid", "fk"], ["from_status", "text", ""], ["to_status", "text", ""], ["due_date", "date", ""], ["justification", "text", ""]] },
  deadline_expectations: { name: "Expectativa de Prazo", tag: "DeadlineExpectation", meaning: "Prazo condicionado a evento futuro que ainda não começou; o marco só vale se comprovado e confirmado por pessoa.", fields: [["id", "uuid", "pk"], ["deadline_id", "uuid · único", "fk"], ["process_number", "text", ""], ["condition_kind", "text", ""], ["expected_marco", "text", ""], ["status", "text", ""], ["event_date", "date", ""], ["confirmed_by", "uuid", "fk"], ["condition_status", "text", ""], ["condition_confirmed_by", "uuid", "fk"]] },
  deadline_automation_runs: { name: "Busca automática de prazos", tag: "AutomationRun", meaning: "Execução da busca automática por UF, com etapa atual e contadores de andamento.", fields: [["id", "uuid", "pk"], ["requested_by", "uuid", "fk"], ["uf", "char(2)", ""], ["status", "text", ""], ["stage", "text", ""], ["processes_found", "integer", ""], ["deadlines_created", "integer", ""], ["sigilo_unverified", "integer", ""], ["failure_code", "text", ""]] },
  monitored_advocates: { name: "Advogado Monitorado", tag: "MonitoredAdvocate", meaning: "UF + OAB acompanhada pelo escritório, guardada só como HMAC por escritório (sem a OAB em claro).", fields: [["id", "uuid", "pk"], ["uf", "char(2)", ""], ["identity_hmac", "text", ""], ["key_id", "text", ""], ["oab_hint", "text", ""], ["status", "text", ""], ["origin", "text", ""], ["created_by", "uuid", "fk"], ["deactivated_by", "uuid", "fk"], ["deactivated_at", "timestamptz", ""]] },
  process_representations: { name: "Vínculo de Representação", tag: "ProcessRepresentation", meaning: "Declaração humana do polo representado por um Advogado Monitorado num processo. Não comprova habilitação.", fields: [["id", "uuid", "pk"], ["process_number", "text", "ref"], ["advocate_id", "uuid", "fk"], ["pole", "text", ""], ["origin", "text", ""], ["proves_habilitation", "boolean", ""], ["status", "text", ""], ["supersedes_id", "uuid", "fk"], ["declared_by", "uuid", "fk"], ["ended_by", "uuid", "fk"], ["end_reason", "text", ""]] },
  audit_events: { name: "Evento de auditoria", tag: "AuditEvent", meaning: "Trilha imutável de ações críticas: quem, quando, o quê, resultado e origem (humana ou sistema).", fields: [["id", "uuid", "pk"], ["tenant_id", "uuid", "fk"], ["actor_user_id", "uuid", "ref"], ["action", "text", ""], ["entity", "text", ""], ["entity_id", "text", "ref"], ["result", "text", ""], ["origin", "text", ""], ["correlation_id", "text", ""], ["before_state", "jsonb", ""], ["after_state", "jsonb", ""], ["created_at", "timestamptz", ""]] },
  outbox_events: { name: "Evento de saída (outbox)", tag: "OutboxEvent", meaning: "Evento gravado na mesma transação da mudança e publicado depois pelo worker.", fields: [["id", "uuid", "pk"], ["tenant_id", "uuid", "fk"], ["event_type", "text", ""], ["payload", "jsonb", ""], ["status", "text", ""], ["attempt_count", "integer", ""], ["correlation_id", "text", ""], ["published_at", "timestamptz", ""]] },
  outbox_effects: { name: "Efeito aplicado", tag: "OutboxEffect", meaning: "Registro durável de que o worker aplicou o efeito de um evento (no máximo uma vez).", fields: [["id", "uuid", "pk"], ["outbox_id", "uuid · único", "fk"], ["tenant_id", "uuid", "fk"], ["effect_key", "text", ""]] },
  idempotency_keys: { name: "Chave de idempotência", tag: "IdempotencyKey", meaning: "Guarda a resposta de uma operação para que a repetição da mesma requisição não a execute duas vezes.", fields: [["id", "uuid", "pk"], ["tenant_id", "uuid", "fk"], ["key", "text", ""], ["operation", "text", ""], ["request_hash", "text", ""], ["status", "text", ""], ["response_status", "integer", ""]] },
  schema_migrations: { name: "Migration aplicada", tag: "Migration", meaning: "Controle do migrator: cada migration aplicada, com checksum.", fields: [["id", "text", "pk"], ["checksum", "text", ""], ["applied_at", "timestamptz", ""]] },
};

/** Visão entre domínios: nós = domínios, arestas = resumo dos relacionamentos acima. */
export const crossDomain = {
  width: 1000,
  height: 660,
  focal: "escritorios",
  nodes: {
    identidade: { x: 100, y: 60 },
    oab: { x: 400, y: 60 },
    plataforma: { x: 700, y: 60 },
    escritorios: { x: 400, y: 260 },
    coleta: { x: 100, y: 460 },
    prazos: { x: 400, y: 460 },
    representacao: { x: 700, y: 460 },
  },
  edges: [
    { from: ["identidade", "bottom", 200], to: ["escritorios", "left", 280], summary: "users.identity_id → identities", inferred: false },
    { from: ["oab", "bottom", 500], to: ["escritorios", "top", 500], summary: "oab_claims (user_id, tenant_id) → users; → tenants", inferred: false },
    { from: ["oab", "left", 92], to: ["identidade", "right", 92], summary: "oab_claims, eventos, evidências e revisores → identities", inferred: false },
    { from: ["identidade", "right", 108], to: ["oab", "left", 108], summary: "signup_drafts origina oab_claims na confirmação do cadastro", inferred: true },
    { from: ["plataforma", "bottom", 800], to: ["escritorios", "right", 280], summary: "audit_events, outbox_*, idempotency_keys → tenants (FK); audit_events.actor_user_id → users (inferido)", inferred: false },
    { from: ["coleta", "top", 200], to: ["escritorios", "left", 312], summary: "collection_runs.requested_by → users; tabelas → tenants", inferred: false },
    { from: ["prazos", "top", 500], to: ["escritorios", "bottom", 500], summary: "decided_by, actor_user_id, confirmed_by, requested_by → users; tabelas → tenants", inferred: false },
    { from: ["representacao", "top", 800], to: ["escritorios", "right", 312], summary: "created_by, deactivated_by, declared_by, ended_by → users; tabelas → tenants", inferred: false },
    { from: ["prazos", "left", 492], to: ["coleta", "right", 492], summary: "process_deadlines.process_number ↔ tracked_processes (sigilo)", inferred: true },
    { from: ["representacao", "left", 492], to: ["prazos", "right", 492], summary: "process_representations.process_number ↔ process_deadlines (polo)", inferred: true },
    { from: ["representacao", "bottom", 800], to: ["coleta", "bottom", 200], summary: "process_representations.process_number ↔ tracked_processes (sigilo)", inferred: true, via: 568 },
  ],
};

// ============================================================ Origem dos dados (APIs externas → colunas)

const F = {
  djen: "apps/api/src/modules/legal-integrations/djen.client.ts",
  datajud: "apps/api/src/modules/legal-integrations/datajud.client.ts",
  disc: "apps/api/src/modules/legal-integrations/collection/discovery.djen.ts",
  policy: "apps/api/src/modules/legal-integrations/collection/collection-policy.ts",
  types: "apps/api/src/modules/legal-integrations/collection/collection.types.ts",
  store: "apps/api/src/modules/legal-integrations/collection/pg-collection.store.ts",
  cmig: "apps/api/src/database/migrations/collection-migration.ts",
  runner: "apps/api/src/modules/deadlines-automation/automation.runner.ts",
  deadlines: "apps/api/src/modules/deadlines/deadlines.service.ts",
  candidates: "packages/domain/src/prazos/candidates.ts",
  registry: "apps/api/src/modules/platform/auth/oab-registry.ts",
  auth: "apps/api/src/modules/platform/auth/auth.service.ts",
  amig: "apps/api/src/database/migrations/auth-autodeclarada-migration.ts",
  lab: "apps/api/src/modules/legal-integrations/legal-integrations.controller.ts",
  mailer: "apps/api/src/modules/platform/auth/mailer.ts",
};

/**
 * Campo(s) da fonte gravado(s) numa coluna. Uma entrada por coluna de destino em cada fluxo: vários campos que
 * formam a mesma coluna vão juntos em `fields`. `step` = passo do fluxo numerado; `chip` = transformação em até 14 caracteres.
 */
const map = (source, fields, step, chip, transform, to, file, pattern) => ({ source, fields, step, chip, transform, to, evidence: { file, pattern } });
/** Campo(s) recebido(s) e NÃO gravado(s). `fields` marca as linhas da tabela da API como "lido, não gravado". */
const drop = (source, fields, api, why, file, pattern) => ({ source, fields, api, why, evidence: { file, pattern } });

export const sources = [
  {
    id: "djen", name: "DJEN", full: "Diário de Justiça Eletrônico Nacional — comunicações processuais", host: "comunicaapi.pje.jus.br", status: "PRODUÇÃO", client: F.djen,
    evidence: { file: F.djen, pattern: "export class DjenClient" },
    summary: "Publicações do TJDFT consultadas por OAB, número de processo ou período. Descobre os processos do escritório e traz o teor das publicações.",
    record: "Comunicação", recordPath: "items[]",
    fields: [
      { id: "id", label: "id", type: "número", evidence: "id: num(r.id)" },
      { id: "numero", label: "numero_processo", type: "texto", evidence: "numeroProcesso: str(r.numero_processo)" },
      { id: "data", label: "data_disponibilizacao", type: "data", evidence: "dataDisponibilizacao: str(r.data_disponibilizacao)" },
      { id: "tipoCom", label: "tipoComunicacao", type: "texto", evidence: "tipoComunicacao: str(r.tipoComunicacao)" },
      { id: "tipoDoc", label: "tipoDocumento", type: "texto", evidence: "tipoDocumento: str(r.tipoDocumento)" },
      { id: "texto", label: "texto", type: "teor", evidence: "texto: str(r.texto)" },
      { id: "polo", label: "destinatarios[].polo", type: "código", evidence: "polo: str(d?.polo)" },
      { id: "destNome", label: "destinatarios[].nome", type: "nome", evidence: "nome: str(d?.nome)" },
      { id: "advOab", label: "advogado.numero_oab · uf_oab", type: "OAB", evidence: "oab: str(a.numero_oab), uf: str(a.uf_oab)" },
      { id: "advNome", label: "advogado.nome", type: "nome", evidence: "nome: str(a.nome)" },
      { id: "orgao", label: "nomeOrgao · nomeClasse", type: "texto", evidence: "orgao: str(r.nomeOrgao)" },
      { id: "meta", label: "siglaTribunal · meio · link", type: "texto", evidence: "tribunal: str(r.siglaTribunal)" },
      { id: "count", label: "count (total da busca)", type: "número", evidence: "total: upstream.failure ? null : (body?.count ?? null)" },
    ],
  },
  {
    id: "datajud", name: "DataJud", full: "DataJud / CNJ — API pública de metadados processuais", host: "api-publica.datajud.cnj.jus.br", status: "PRODUÇÃO", client: F.datajud,
    evidence: { file: F.datajud, pattern: "export class DatajudClient" },
    summary: "Metadados de cada processo consultado pelo número: classe, assuntos, órgão julgador, movimentos e nível de sigilo.",
    record: "Processo", recordPath: "hits[]._source",
    fields: [
      { id: "numero", label: "numeroProcesso · id", type: "texto", evidence: "numeroProcesso: str(src.numeroProcesso)" },
      { id: "basico", label: "tribunal · grau · sistema · formato", type: "texto", evidence: "grau: str(src.grau)" },
      { id: "classe", label: "classe · assuntos[]", type: "TPU", evidence: "classe: named(src.classe)" },
      { id: "orgao", label: "orgaoJulgador", type: "TPU", evidence: "orgaoJulgador: named(src.orgaoJulgador)" },
      { id: "ajuiz", label: "dataAjuizamento", type: "data", evidence: "dataAjuizamento: parseDatajudDate(src.dataAjuizamento)" },
      { id: "mov", label: "movimentos[]", type: "lista", evidence: "Array.isArray(src.movimentos)" },
      { id: "sigilo", label: "nivelSigilo", type: "número", evidence: "nivelSigilo: typeof src.nivelSigilo" },
      { id: "atualiz", label: "dataHoraUltimaAtualizacao", type: "data", evidence: "dataHoraUltimaAtualizacao: str(src.dataHoraUltimaAtualizacao)" },
      { id: "ts", label: "@timestamp", type: "data", evidence: 'timestamp: str(src["@timestamp"])' },
      { id: "shards", label: "_shards · timed_out (resposta)", type: "controle", evidence: "export function detectPartial(body: unknown)" },
      { id: "http", label: "status HTTP · falha (resposta)", type: "controle", evidence: "export function isConclusive(r: DatajudResult)" },
    ],
  },
  { id: "jurisprudencia", name: "Jurisprudência TJDFT", full: "Pesquisa de jurisprudência do TJDFT", host: "jurisdf.tjdft.jus.br", status: "LABORATÓRIO", client: "apps/api/src/modules/legal-integrations/jurisprudencia.client.ts", evidence: { file: F.lab, pattern: "this.jurisprudencia.search(body)" }, summary: "Usada só pelo Laboratório de integrações: a resposta volta para a tela e nada é gravado." },
  { id: "cna", name: "CNA / OAB", full: "Cadastro Nacional dos Advogados", host: "—", status: "NÃO IMPLEMENTADA", client: F.registry, evidence: { file: F.registry, pattern: "Não existe API pública oficial do CNA" }, summary: "CNA_OFFICIAL é aceito em name_source, mas não há cliente: o código registra que não existe API pública oficial." },
  { id: "resend", name: "Resend", full: "Envio de e-mail transacional", host: "api.resend.com", status: "SAÍDA", client: F.mailer, evidence: { file: F.mailer, pattern: "export class ResendMailer" }, summary: "Só saída: envia e-mails de confirmação e de redefinição de senha. Não traz dados para o banco." },
];

export const flows = [
  {
    id: "coleta",
    name: "Coleta Processual",
    sources: ["djen", "datajud"],
    trigger: "Pedida pelo escritório e executada pelo worker em segundo plano.",
    runsIn: "worker",
    tables: ["collection_runs", "collection_items", "tracked_processes"],
    steps: [
      "O escritório informa o número da OAB e a UF, e o worker consulta o DJEN por essa OAB.",
      "A descoberta reduz cada publicação ao número do processo e à data. Partes, advogados e teor são descartados aqui.",
      "Cada número válido vira um item na fila de consultas e um Processo Acompanhado, ainda sem detalhes.",
      "Para cada item da fila, o worker consulta o DataJud pelo número do processo.",
      "A política de coleta decide se a resposta é conclusiva, parcial ou \"não encontrado\" e apaga os detalhes de processos sigilosos.",
      "O resultado é gravado no Processo Acompanhado. Uma falha posterior nunca apaga um resultado conclusivo.",
    ],
    diagram: {
      cols: 3,
      nodes: [
        { id: "djen", col: 0, row: 0, kind: "source", title: "DJEN", sub: "lista por OAB", step: 1 },
        { id: "disc", col: 1, row: 0, kind: "step", title: "Descoberta", sub: "só nº e data", step: 2 },
        { id: "fila", col: 2, row: 0, kind: "store", title: "Fila de consultas", sub: "collection_items", step: 3 },
        { id: "datajud", col: 0, row: 1, kind: "source", title: "DataJud", sub: "por nº do processo", step: 4 },
        { id: "policy", col: 1, row: 1, kind: "step", title: "Política de coleta", sub: "classifica · redige", step: 5 },
        { id: "snap", col: 2, row: 1, kind: "store", title: "Processo Acompanhado", sub: "tracked_processes", focal: true, step: 6 },
      ],
      edges: [
        { from: "djen", to: "disc" },
        { from: "disc", to: "fila" },
        { from: "fila", to: "snap", label: "Nº PROCESSO", dashed: true },
        { from: "datajud", to: "policy" },
        { from: "policy", to: "snap" },
      ],
    },
    mappings: [
      map("djen", ["numero"], 3, "NORMALIZA CNJ", "Só dígitos, validado como CNJ do TJDFT (20 dígitos, segmento 8.07); inválidos não entram.", "tracked_processes.process_number", F.disc, "numero: normalizeCnjNumber(digits)"),
      map("djen", ["data"], 3, "MAIS RECENTE", "Convertida para data; guarda a mais recente entre as publicações do processo.", "tracked_processes.last_publication_at", F.cmig, "last_publication_at = GREATEST(tracked_processes.last_publication_at, EXCLUDED.last_publication_at)"),
      map("djen", ["numero"], 3, "UM POR RODADA", "Um item por processo em cada execução: é a fila de consultas ao DataJud.", "collection_items.process_number", F.cmig, "INSERT INTO collection_items (tenant_id, run_id, process_number)"),
      map("djen", ["count"], 3, "TOTAIS", "Total na fonte (truncado em 10.000) e descartados, guardados como estado da descoberta, sem conteúdo.", "collection_runs.discovery_state", F.disc, "totalNaFonte: collection.total"),
      map("datajud", ["numero", "basico", "classe", "orgao", "ajuiz", "mov"], 6, "REDIGE SIGILO", "Processo normalizado. Se sigiloso (nivelSigilo ≠ 0 ou ausente), fica só identificação e datas.", "tracked_processes.snapshot", F.policy, "isSigiloso(p) ? redactForSigilo(p)"),
      map("datajud", ["mov"], 6, "CONTAGEM", "Quantidade de movimentos do snapshot, após a redação por sigilo.", "tracked_processes.movement_count", F.policy, "persisted.reduce((n, p) => n + p.movimentos.length, 0)"),
      map("datajud", ["sigilo"], 6, "MAIOR NÍVEL", "Maior nível entre os registros; null se a fonte não informou. Lido depois por Prazos e Representação.", "tracked_processes.sigilo_level", F.policy, "sigiloLevel: levels.length > 0 ? Math.max(...levels) : null"),
      map("datajud", ["atualiz"], 6, "MAIS RECENTE", "Maior data de atualização entre os registros.", "tracked_processes.source_updated_at", F.policy, "sourceUpdatedAt: maxIso(processos.map((p) => p.dataHoraUltimaAtualizacao))"),
      map("datajud", ["ts"], 6, "MAIS RECENTE", "Maior data de ingestão no índice do CNJ.", "tracked_processes.source_timestamp", F.policy, "sourceTimestamp: maxIso(processos.map((p) => p.timestamp))"),
      map("datajud", ["shards"], 5, "CLASSIFICA", "CONCLUSIVE, PARTIAL (partição rejeitada) ou NOT_FOUND.", "tracked_processes.datajud_quality", F.cmig, "SET datajud_quality = p_candidate->>'quality'"),
      map("datajud", ["http"], 5, "DIAGNÓSTICO", "Status HTTP da última tentativa (com código de falha e duração).", "collection_items.last_http_status", F.store, "outcome.httpStatus"),
    ],
    discarded: [
      drop("djen", ["texto", "polo", "destNome", "advOab", "advNome"], "destinatarios · advogados · texto · JSON bruto", "Descartados na descoberta, antes de qualquer persistência (minimização LGPD).", F.disc, "partes, advogados, teor e JSON bruto são descartados aqui"),
      drop("datajud", [], "classe, assuntos, órgão e movimentos de processo sigiloso", "Removidos do snapshot quando o processo é sigiloso ou o sigilo não foi informado (RF09).", F.policy, "descarta classe, assuntos, órgão e movimentos"),
      drop("datajud", [], "resposta bruta (raw)", "O snapshot guarda o processo normalizado, não o corpo HTTP da fonte.", F.types, "export type PersistedProcess = DatajudProcess & { restritoPorSigilo: boolean }"),
    ],
  },
  {
    id: "prazos",
    name: "Busca automática de prazos",
    sources: ["djen", "datajud"],
    trigger: "Disparada pelo advogado para a própria OAB.",
    runsIn: "api",
    tables: ["process_deadlines", "process_deadline_revisions", "deadline_expectations", "deadline_automation_runs"],
    steps: [
      "O advogado informa a própria OAB e a UF, que também passam a ser um Advogado Monitorado (guardado por HMAC). O sistema consulta o DJEN por essa OAB, em janelas de 7 dias, da mais recente para trás.",
      "Agrupa as publicações por processo e fica com os processos de publicação mais recente.",
      "Para cada processo, consulta o DataJud pelo número só para saber o nível de sigilo.",
      "A ingestão lê o teor de cada publicação, identifica o prazo, confere se a OAB citada é de um Advogado Monitorado e calcula o vencimento sugerido.",
      "Grava o prazo para revisão humana, nunca como Prazo Fatal. Do teor, só fica o hash.",
    ],
    diagram: {
      cols: 3,
      nodes: [
        { id: "djen", col: 0, row: 0, kind: "source", title: "DJEN", sub: "publicações da OAB", step: 1 },
        { id: "runner", col: 1, row: 0, kind: "step", title: "Busca automática", sub: "seleciona processos", step: 2 },
        { id: "datajud", col: 2, row: 0, kind: "source", title: "DataJud", sub: "só nivelSigilo", step: 3 },
        { id: "adv", col: 0, row: 1, kind: "store", title: "Advogado Monitorado", sub: "monitored_advocates" },
        { id: "ingest", col: 1, row: 1, kind: "step", title: "Ingestão", sub: "prazo · destinatário", step: 4 },
        { id: "store", col: 2, row: 1, kind: "store", title: "Prazo processual", sub: "process_deadlines", focal: true, step: 5 },
      ],
      edges: [
        { from: "djen", to: "runner" },
        { from: "runner", to: "ingest" },
        { from: "ingest", to: "store" },
        { from: "datajud", to: "runner", label: "SIGILO" },
        { from: "adv", to: "ingest", label: "HMAC", dashed: true },
      ],
    },
    mappings: [
      map("djen", ["id"], 5, "TEXTO", "Identificador da comunicação; com processo e regra, forma a chave única do prazo.", "process_deadlines.publication_ref", F.runner, "publicationRef: String(c.id)"),
      map("djen", ["numero"], 5, "CÓPIA", "Número do processo da publicação.", "process_deadlines.process_number", F.runner, "processNumber: numero,"),
      map("djen", ["data"], 5, "D0", "Data de Disponibilização (D0), base de D1, D2 e do vencimento.", "process_deadlines.availability_date", F.runner, "availabilityDate: c.dataDisponibilizacao!"),
      map("djen", ["tipoCom"], 5, "ATÉ 80 CHARS", "Texto da fonte truncado em 80 caracteres.", "process_deadlines.communication_type", F.deadlines, '(publication.communicationType ?? "").slice(0, 80)'),
      map("djen", ["texto"], 4, "SHA-256", "Só o hash do teor normalizado é gravado; o teor não.", "process_deadlines.text_sha256", F.candidates, 'const textSha256 = createHash("sha256").update(norm).digest("hex")'),
      map("djen", ["texto", "tipoDoc"], 4, "DERIVA REGRA", "Regra, status do candidato, tipo de ato e motivos de revisão, derivados do teor.", "process_deadlines.rule_id", F.deadlines, "const candidate = identifyDeadlineCandidate({"),
      map("djen", ["data"], 4, "CALCULA", "Vencimento sugerido pelo motor determinístico com o Calendário Forense.", "process_deadlines.suggested_due_date", F.deadlines, 'calculateDeadline({ tribunal: "TJDFT", regime: "CIVEL", availabilityDate: candidate.availabilityDate'),
      map("djen", ["polo", "advOab"], 4, "POLO · HMAC", "Polo convertido em enum e ids dos Advogados Monitorados que bateram por HMAC; nomes e OAB não.", "process_deadlines.recipient_evidence", F.deadlines, "matchedAdvocateIds: resolved.matchedAdvocateIds"),
      map("djen", ["texto"], 4, "DERIVA", "Prazo condicionado identificado no teor vira Expectativa de Prazo, sem data presumida.", "deadline_expectations.condition_kind", F.deadlines, "candidate.expectation.conditionKind, candidate.expectation.expectedMarco"),
      map("djen", ["id"], 4, "CONTAGEM", "Publicações lidas na execução (deduplicadas por id).", "deadline_automation_runs.publications_read", F.runner, "progress.publicationsRead += 1"),
      map("datajud", ["sigilo"], 3, "CLASSIFICA", "Nível > 0 = restrito; sem resposta conclusiva = SIGILO_NAO_VERIFICADO e o prazo vai para conferência humana.", "process_deadlines.review_reasons", F.runner, 'if (levels.some((n) => n > 0)) confidentiality = "RESTRICTED"'),
      map("datajud", ["http"], 3, "CONTAGEM", "Processos cujo sigilo não pôde ser verificado (falha ou 429).", "deadline_automation_runs.sigilo_unverified", F.runner, "progress.sigiloUnverified += 1"),
    ],
    discarded: [
      drop("djen", ["destNome", "advNome"], "destinatarios[].nome · advogado.nome", "Participantes só existem em memória e nunca são persistidos; a OAB pesquisada também não.", F.deadlines, "Os participantes só existem em memória: nunca são persistidos"),
      drop("djen", [], "texto (teor completo)", "Usado só em memória para identificar o candidato; fica apenas o hash.", F.candidates, 'const textSha256 = createHash("sha256").update(norm).digest("hex")'),
      drop("datajud", [], "classe, assuntos, movimentos…", "Este fluxo usa do DataJud apenas o nível de sigilo.", F.runner, "res.processos.map((p) => p.nivelSigilo)"),
    ],
  },
  {
    id: "cadastro",
    name: "Nome de referência da OAB no cadastro",
    sources: ["djen"],
    trigger: "Primeira tela do autocadastro, quando a consulta está ligada (modo djen).",
    runsIn: "api",
    tables: ["signup_drafts", "oab_claims", "users"],
    steps: [
      "A pessoa informa a UF e o número da OAB, e o cadastro consulta o DJEN pelas publicações dessa OAB nos últimos 90 dias.",
      "Conta quantas vezes cada nome aparece junto dessa mesma OAB e UF e escolhe o mais frequente.",
      "O nome vai para o rascunho de cadastro, marcado como DJEN_REFERENCE. Isso não valida a inscrição na OAB.",
      "Ao confirmar o e-mail, o nome é copiado para o Pedido de Verificação da OAB e vira o nome exibido do usuário.",
    ],
    diagram: {
      cols: 3,
      nodes: [
        { id: "djen", col: 0, row: 0, kind: "source", title: "DJEN", sub: "90 dias da OAB", step: 1 },
        { id: "reg", col: 1, row: 0, kind: "step", title: "Nome de referência", sub: "mais frequente", step: 2 },
        { id: "draft", col: 2, row: 0, kind: "store", title: "Rascunho de cadastro", sub: "signup_drafts", step: 3 },
        { id: "claim", col: 2, row: 1, kind: "store", title: "Ao confirmar e-mail", sub: "oab_claims · users", focal: true, step: 4 },
      ],
      edges: [
        { from: "djen", to: "reg" },
        { from: "reg", to: "draft" },
        { from: "draft", to: "claim" },
      ],
    },
    mappings: [
      map("djen", ["advNome"], 3, "MAIS FREQUENTE", "Nome que mais aparece para a mesma OAB/UF; referência provisória que não valida a inscrição.", "signup_drafts.reference_name", F.registry, "votes.set(a.nome.trim()"),
      map("djen", ["advNome"], 3, "ORIGEM", "DJEN_REFERENCE quando o nome veio do DJEN; NONE quando não houve nome confiável.", "signup_drafts.name_source", F.auth, 'name ? "DJEN_REFERENCE" : "NONE"'),
      map("djen", ["advNome"], 4, "CÓPIA", "Copiado para o Pedido de Verificação da OAB ao confirmar o e-mail.", "oab_claims.reference_name", F.amig, "d.reference_name, d.name_source) RETURNING id INTO v_claim"),
      map("djen", ["advNome"], 4, "CÓPIA", "Vira o nome exibido; sem nome, usa a parte local do e-mail.", "users.display_name", F.amig, "COALESCE(d.reference_name, split_part(d.email_normalized, '@', 1))"),
    ],
    discarded: [
      drop("djen", ["advOab"], "advogado.numero_oab · uf_oab", "Usados só para filtrar os advogados com a mesma OAB/UF; não são gravados a partir do DJEN.", F.registry, "normalizeOab(a.oab) === oab && normalizeUf(a.uf) === uf"),
    ],
  },
  {
    id: "laboratorio",
    name: "Laboratório de integrações",
    sources: ["datajud", "djen", "jurisprudencia"],
    trigger: "Consultas manuais de diagnóstico (LEGAL_LAB_ENABLED); desligado por padrão.",
    runsIn: "api",
    tables: [],
    steps: [
      "Alguém do time abre o laboratório e preenche uma consulta manual.",
      "O laboratório chama a fonte escolhida com o dado informado.",
      "A resposta aparece na tela. Nada é gravado.",
    ],
    diagram: {
      cols: 3,
      rowPitch: 132,
      nodes: [
        { id: "datajud", col: 0, row: 0, kind: "source", title: "DataJud", sub: "por nº do processo", step: 2 },
        { id: "djen", col: 0, row: 1, kind: "source", title: "DJEN", sub: "OAB · nome · processo", step: 2 },
        { id: "juris", col: 0, row: 2, kind: "source", title: "Jurisprudência TJDFT", sub: "palavras-chave", step: 2 },
        { id: "ctrl", col: 1, row: 1, kind: "step", title: "Laboratório", sub: "consulta manual", step: 1 },
        { id: "out", col: 2, row: 1, kind: "discard", title: "Resposta na tela", sub: "nada é gravado", focal: true, step: 3 },
      ],
      edges: [
        { from: "datajud", to: "ctrl" },
        { from: "djen", to: "ctrl" },
        { from: "juris", to: "ctrl" },
        { from: "ctrl", to: "out" },
      ],
    },
    mappings: [],
    discarded: [
      drop("datajud", [], "resposta completa", "Devolvida ao usuário do laboratório; nenhum INSERT no caminho.", F.lab, "this.datajud.searchByNumber(body.numeroProcesso as string)"),
      drop("djen", [], "resposta completa", "Devolvida ao usuário do laboratório; nenhum INSERT no caminho.", F.lab, "this.djen.search(body)"),
      drop("jurisprudencia", [], "resposta completa", "Devolvida ao usuário do laboratório; nenhum INSERT no caminho.", F.lab, "this.jurisprudencia.search(body)"),
      drop("djen", [], "caderno diário (pacote compactado)", "Baixado e conferido por SHA-256, mas não interpretado nem gravado: contém dados pessoais de terceiros.", F.djen, "não persistir sem decisão de LGPD"),
    ],
  },
];

// ---------------------------------------------------------------- ciclo de vida e visibilidade (páginas de domínio)

const L = {
  links: "apps/api/src/modules/deadlines/links.service.ts",
  pmig: "apps/api/src/database/migrations/prazos-migration.ts",
  lmig: "apps/api/src/database/migrations/prazos-links-migration.ts",
  authm: "apps/api/src/database/migrations/auth-migration.ts",
  oabm: "apps/api/src/database/migrations/auth-oab-confirmada-migration.ts",
  core: "apps/api/src/database/migrations/index.ts",
  runs: "apps/api/src/modules/legal-integrations/collection/collection-runs.repository.ts",
  autom: "apps/api/src/modules/deadlines-automation/automation.service.ts",
  verif: "apps/api/src/modules/platform/auth/verification.service.ts",
  authc: "apps/api/src/modules/platform/auth/auth.controller.ts",
  auths: "apps/api/src/modules/platform/auth/auth.service.ts",
  identc: "apps/api/src/modules/platform/identity/identity.controller.ts",
  idents: "apps/api/src/modules/platform/identity/identity.service.ts",
  idem: "apps/api/src/modules/platform/idempotency/idempotency.service.ts",
};

/**
 * Ciclo de vida de cada domínio, desenhado no mesmo formato numerado da Origem dos dados.
 * Nós: kind step (quem age), state (estado), review (espera ou revisão), final, unused (permitido no schema e nunca usado),
 * other (registro criado em outro domínio). `value` = valor gravado; o build confere contra o CHECK de `checkColumn`.
 * Arestas: contínuas = a regra está no banco (gatilho ou função app_private); `code: true` = só o código TypeScript decide.
 * `fs/ts` = lado de saída/chegada, `fo/tO` = deslocamento a partir do centro, `via` = coordenada do desvio.
 */
export const lifecycles = {
  prazos: {
    title: "Ciclo de vida do prazo",
    subject: "process_deadlines.status",
    checkColumn: "process_deadlines.status",
    intro: "Os estados de um prazo e quem pode mudar de um para outro. O gatilho process_deadlines_guard recusa qualquer transição fora destas.",
    steps: [
      "A ingestão cria o prazo como Prazo Sugerido (SUGGESTED) quando cálculo, sigilo e destinatário estão verificados; senão, ele já nasce pendente de revisão.",
      "Um Prazo Sugerido volta para revisão quando um recálculo encontra pendência.",
      "Antes da decisão, a pessoa confirma o vencimento (CONFIRMED), corrige a data (CORRECTED) ou descarta o prazo (DISMISSED).",
      "Um prazo confirmado ainda pode ser corrigido.",
      "Cancelar (CANCELLED) vale para qualquer estado que não seja final. DISMISSED e CANCELLED são finais: o banco recusa qualquer mudança depois.",
      "Prazo lançado à mão já nasce CORRECTED. Toda mudança gera uma revisão imutável em process_deadline_revisions.",
    ],
    diagram: {
      cols: 3, colPitch: 330, rowPitch: 200, x0: 44, y0: 56,
      groups: [{ id: "antes", col: 1, rows: [0, 1], title: "AGUARDANDO DECISÃO" }],
      nodes: [
        { id: "ing", col: 0, row: 0, kind: "step", title: "Ingestão", sub: "publicação do DJEN", step: 1 },
        { id: "sug", col: 1, row: 0, kind: "state", title: "Prazo Sugerido", value: "SUGGESTED" },
        { id: "pen", col: 1, row: 1, kind: "review", title: "Pendente de revisão", value: "PENDING_REVIEW", step: 2 },
        { id: "conf", col: 2, row: 0, kind: "state", title: "Prazo Confirmado", value: "CONFIRMED", step: 3, focal: true },
        { id: "corr", col: 2, row: 1, kind: "state", title: "Prazo corrigido", value: "CORRECTED", step: 4 },
        { id: "dis", col: 1, row: 2, kind: "final", title: "Descartado", value: "DISMISSED" },
        { id: "can", col: 2, row: 2, kind: "final", title: "Cancelado", value: "CANCELLED", step: 5 },
      ],
      edges: [
        { from: "ing", to: "sug", fs: "right", ts: "left", label: "VERIFICADO", code: true },
        { from: "ing", to: "pen", fs: "right", fo: 30, ts: "left", code: true },
        { from: "sug", to: "pen", fs: "bottom", ts: "top", label: "RECÁLCULO" },
        { from: "antes", to: "conf", fs: "right", fo: -92, ts: "left", label: "CONFIRMA" },
        { from: "antes", to: "corr", fs: "right", fo: 108, ts: "left", label: "CORRIGE" },
        { from: "antes", to: "dis", fs: "bottom", ts: "top", label: "DESCARTA" },
        { from: "conf", to: "corr", fs: "bottom", ts: "top" },
        { from: "corr", to: "can", fs: "bottom", fo: 50, ts: "top", tO: 50 },
        { from: "antes", to: "can", fs: "bottom", fo: 70, ts: "top", tO: -50, via: 432, label: "CANCELA" },
        { from: "conf", to: "can", fs: "right", ts: "right", via: 960 },
      ],
    },
    evidence: [
      [L.pmig, "transição de prazo % -> % não permitida"],
      [F.deadlines, 'calc?.validationStatus === "SUGGESTED" && !sigiloPendente'],
      [F.deadlines, 'recipientOk && !sigiloPendente ? "SUGGESTED" : "PENDING_REVIEW"'],
      [F.deadlines, "'MANUAL','HUMAN_MANUAL','CORRECTED'"],
    ],
  },
  coleta: {
    title: "Ciclo de vida da Execução de Coleta",
    subject: "collection_runs.status",
    checkColumn: "collection_runs.status",
    intro: "Como uma Execução de Coleta anda do pedido ao fim. Todas as mudanças são feitas por funções app_private chamadas pelo worker.",
    steps: [
      "Ao pedir a coleta, a execução nasce na fila (QUEUED).",
      "Um worker pega a execução (RUNNING). Se ele para antes de terminar a descoberta, a execução volta para a fila.",
      "Limite da fonte ou credencial recusada pausam a execução (PAUSED). Ela volta a rodar quando o tempo de espera passa ou quando alguém retoma.",
      "Quando todos os itens terminam: COMPLETED, ou COMPLETED_WITH_GAPS se algum item ficou incompleto ou falhou.",
      "Um erro que impede continuar encerra a execução como FAILED.",
      "CANCELLED existe no schema, mas nenhuma função ou código coloca a execução nesse estado.",
    ],
    diagram: {
      cols: 3, colPitch: 330, rowPitch: 200, x0: 44, y0: 40,
      nodes: [
        { id: "q", col: 0, row: 0, kind: "state", title: "Na fila", value: "QUEUED", step: 1 },
        { id: "r", col: 1, row: 0, kind: "state", title: "Executando", value: "RUNNING", step: 2, focal: true },
        { id: "p", col: 2, row: 0, kind: "review", title: "Pausada", value: "PAUSED", step: 3 },
        { id: "ok", col: 0, row: 1, kind: "final", title: "Concluída", value: "COMPLETED", step: 4 },
        { id: "gaps", col: 1, row: 1, kind: "final", title: "Concluída com lacunas", value: "COMPLETED_WITH_GAPS" },
        { id: "fail", col: 2, row: 1, kind: "final", title: "Falhou", value: "FAILED", step: 5 },
        { id: "canc", col: 0, row: 2, kind: "unused", title: "Cancelada", value: "CANCELLED", step: 6 },
      ],
      edges: [
        { from: "q", to: "r", fs: "right", fo: -20, ts: "left", tO: -20, label: "WORKER PEGA" },
        { from: "r", to: "q", fs: "left", fo: 20, ts: "right", tO: 20, label: "DEVOLVE" },
        { from: "r", to: "p", fs: "right", fo: -20, ts: "left", tO: -20, label: "PAUSA" },
        { from: "p", to: "r", fs: "left", fo: 20, ts: "right", tO: 20, label: "RETOMA" },
        { from: "r", to: "ok", fs: "bottom", fo: -60, ts: "top" },
        { from: "r", to: "gaps", fs: "bottom", ts: "top", label: "TERMINA" },
        { from: "r", to: "fail", fs: "bottom", fo: 60, ts: "top" },
      ],
    },
    evidence: [
      [F.cmig, "CREATE OR REPLACE FUNCTION app_private.claim_collection_run"],
      [F.cmig, "CREATE OR REPLACE FUNCTION app_private.release_collection_run"],
      [F.cmig, "CREATE OR REPLACE FUNCTION app_private.pause_collection_run"],
      [F.cmig, "CREATE OR REPLACE FUNCTION app_private.fail_collection_run"],
      [F.cmig, "CASE WHEN v_gaps THEN 'COMPLETED_WITH_GAPS' ELSE 'COMPLETED' END"],
      [L.runs, 'if (row.status !== "PAUSED") return "NOT_RESUMABLE"'],
    ],
  },
  oab: {
    title: "Ciclo de vida do Pedido de Verificação da OAB",
    subject: "oab_claims.status",
    checkColumn: "oab_claims.status",
    intro: "Do cadastro à decisão do revisor. Todas as mudanças são feitas por funções app_private.",
    steps: [
      "Ao confirmar o e-mail, o cadastro cria o Pedido de Verificação da OAB com a declaração de titularidade.",
      "O pedido aguarda um revisor da plataforma (PENDING_IDENTITY_VERIFICATION), que registra evidências e decide.",
      "Aprovado: VERIFIED. O perfil vira solo_lawyer e a OAB passa a ser um Advogado Monitorado.",
      "Rejeitado: REJECTED. O número da OAB cifrado é apagado e o perfil volta a pendente.",
      "Quando outra identidade é aprovada para a mesma inscrição, os pedidos pendentes dela viram REVOKED, também sem o número cifrado.",
    ],
    diagram: {
      cols: 3, colPitch: 330, rowPitch: 200, x0: 44, y0: 40,
      nodes: [
        { id: "cad", col: 0, row: 0, kind: "step", title: "Cadastro confirmado", sub: "auth_register", step: 1 },
        { id: "pend", col: 1, row: 0, kind: "review", title: "Aguardando revisor", value: "PENDING_IDENTITY_VERIFICATION", step: 2 },
        { id: "ver", col: 2, row: 0, kind: "state", title: "OAB verificada", value: "VERIFIED", step: 3, focal: true },
        { id: "rej", col: 1, row: 1, kind: "final", title: "Rejeitado", value: "REJECTED", step: 4 },
        { id: "rev", col: 2, row: 1, kind: "final", title: "Revogado", value: "REVOKED", step: 5 },
      ],
      edges: [
        { from: "cad", to: "pend", fs: "right", ts: "left", label: "CRIA" },
        { from: "pend", to: "ver", fs: "right", ts: "left", label: "APROVA" },
        { from: "pend", to: "rej", fs: "bottom", ts: "top", label: "REJEITA" },
        { from: "pend", to: "rev", fs: "bottom", fo: 70, ts: "top", label: "OUTRA APROVADA" },
      ],
    },
    evidence: [
      [F.amig, "INSERT INTO oab_declarations (claim_id, text_version, text_sha256)"],
      [F.amig, "SET status = 'VERIFIED', decided_at = now() WHERE id = c.id"],
      [F.amig, "SET status = 'REJECTED', decided_at = now(), oab_ciphertext = NULL"],
      [F.amig, "SET status = 'REVOKED', decided_at = now(), oab_ciphertext = NULL"],
    ],
  },
  escritorios: {
    title: "Ciclo do perfil de acesso",
    subject: "memberships.profile_id → access_profiles.code",
    intro: "O perfil (access_profiles.code) para o qual o Vínculo de acesso aponta define o que a pessoa pode fazer. Todas as trocas são feitas por funções app_private.",
    steps: [
      "No cadastro, o espaço individual nasce com três perfis de acesso, e a pessoa entra como onboarding_pending.",
      "Ao confirmar o e-mail: solo_lawyer se ninguém verificou essa OAB antes; senão, declared_lawyer (só leitura e simulação).",
      "Quando o revisor aprova a OAB, o perfil vira solo_lawyer.",
      "Pedido rejeitado ou revogado: o perfil volta para onboarding_pending.",
    ],
    diagram: {
      cols: 3, colPitch: 350, rowPitch: 200, x0: 30, y0: 96, bottom: 96,
      nodes: [
        { id: "decl", col: 0, row: 0, kind: "review", title: "OAB autodeclarada", sub: "declared_lawyer", step: 2 },
        { id: "pend", col: 1, row: 0, kind: "state", title: "Cadastro pendente", sub: "onboarding_pending", step: 1 },
        { id: "solo", col: 2, row: 0, kind: "state", title: "Advogado individual", sub: "solo_lawyer", step: 3, focal: true },
      ],
      edges: [
        { from: "pend", to: "decl", fs: "left", ts: "right", label: "OAB JÁ TOMADA" },
        { from: "pend", to: "solo", fs: "right", ts: "left", label: "OAB LIVRE" },
        { from: "decl", to: "solo", fs: "bottom", ts: "bottom", via: 252, label: "REVISOR APROVA" },
        { from: "solo", to: "pend", fs: "top", fo: -50, ts: "top", tO: 50, via: 56, label: "REJEITA/REVOGA" },
        { from: "decl", to: "pend", fs: "top", fo: 50, ts: "top", tO: -50, via: 56 },
      ],
    },
    evidence: [
      [F.amig, "INSERT INTO tenants (slug, name) VALUES (p_slug, 'Espaço individual')"],
      [L.oabm, "CASE WHEN v_taken THEN 'declared_lawyer' ELSE 'solo_lawyer' END"],
      [F.amig, "code = 'solo_lawyer') WHERE user_id = c.user_id"],
      [F.amig, "UPDATE memberships SET profile_id = v_pending"],
    ],
  },
  identidade: {
    title: "Ciclo do cadastro e da sessão",
    subject: "signup_drafts → identities → auth_sessions",
    intro: "Do rascunho de cadastro à sessão autenticada. Cada passo é uma função app_private.",
    steps: [
      "A pessoa preenche o cadastro. O rascunho guarda e-mail, hash da senha e a OAB (cifrada e em HMAC), com prazo para expirar.",
      "Ao abrir o link do e-mail, o rascunho vira Identidade Global, e o rascunho é apagado.",
      "Na mesma operação nascem o espaço individual, o usuário e o Pedido de Verificação da OAB (outros domínios).",
      "Cada entrada abre uma Sessão autenticada. Sair ou redefinir a senha revoga as sessões; os links de e-mail valem uma vez só.",
    ],
    diagram: {
      cols: 3, colPitch: 330, rowPitch: 200, x0: 44, y0: 40,
      nodes: [
        { id: "draft", col: 0, row: 0, kind: "store", title: "Rascunho de cadastro", sub: "signup_drafts", step: 1 },
        { id: "conf", col: 1, row: 0, kind: "step", title: "Confirma o e-mail", sub: "link de uso único", step: 2 },
        { id: "ident", col: 2, row: 0, kind: "store", title: "Identidade Global", sub: "identities", focal: true },
        { id: "outros", col: 1, row: 1, kind: "other", title: "Espaço individual", sub: "tenants · users · oab_claims", step: 3 },
        { id: "sess", col: 2, row: 1, kind: "store", title: "Sessão autenticada", sub: "auth_sessions", step: 4 },
      ],
      edges: [
        { from: "draft", to: "conf", fs: "right", ts: "left", label: "E-MAIL" },
        { from: "conf", to: "ident", fs: "right", ts: "left", label: "CRIA" },
        { from: "conf", to: "outros", fs: "bottom", ts: "top", label: "CRIA" },
        { from: "ident", to: "sess", fs: "bottom", ts: "top", label: "ENTRA" },
      ],
    },
    evidence: [
      [F.amig, "DELETE FROM signup_drafts WHERE id = d.id"],
      [F.amig, "INSERT INTO tenants (slug, name) VALUES (p_slug, 'Espaço individual')"],
      [L.authm, "INSERT INTO auth_sessions (jti"],
      [F.amig, "revoked_reason = 'PASSWORD_RESET'"],
    ],
  },
  representacao: {
    title: "Ciclo de vida do Vínculo de Representação",
    subject: "process_representations.status",
    checkColumn: "process_representations.status",
    intro: "Um vínculo é uma declaração humana: não se altera, só se substitui ou encerra. O gatilho process_representations_guard garante isso.",
    steps: [
      "Alguém do escritório declara o polo que um Advogado Monitorado representa no processo. O vínculo nasce ativo (ACTIVE).",
      "Para corrigir, cria-se um vínculo novo e o antigo vira SUPERSEDED: o banco não deixa alterar uma declaração.",
      "Encerrar o vínculo, ou desativar o advogado, deixa-o WITHDRAWN.",
      "SUPERSEDED e WITHDRAWN são finais: o banco recusa qualquer mudança depois.",
    ],
    diagram: {
      cols: 3, colPitch: 330, rowPitch: 200, x0: 44, y0: 40,
      nodes: [
        { id: "decl", col: 0, row: 0, kind: "step", title: "Declaração humana", sub: "polo do advogado", step: 1 },
        { id: "act", col: 1, row: 0, kind: "state", title: "Vínculo ativo", value: "ACTIVE", focal: true },
        { id: "sup", col: 2, row: 0, kind: "final", title: "Substituído", value: "SUPERSEDED", step: 2 },
        { id: "deact", col: 0, row: 1, kind: "step", title: "Advogado desativado", sub: "monitored_advocates" },
        { id: "wd", col: 1, row: 1, kind: "final", title: "Encerrado", value: "WITHDRAWN", step: 3 },
      ],
      edges: [
        { from: "decl", to: "act", fs: "right", ts: "left", label: "DECLARA" },
        { from: "act", to: "sup", fs: "right", ts: "left", label: "CORRIGE" },
        { from: "act", to: "wd", fs: "bottom", ts: "top", label: "ENCERRA" },
        { from: "deact", to: "wd", fs: "right", ts: "left", label: "DESATIVA" },
      ],
    },
    evidence: [
      [L.lmig, "vínculo encerrado é final"],
      [L.lmig, "declaração de vínculo é imutável; corrija criando uma nova"],
      [L.links, "status='SUPERSEDED'"],
      [L.links, "end_reason='ADVOGADO_DESATIVADO'"],
    ],
  },
  plataforma: {
    title: "Ciclo de vida do evento de saída (outbox)",
    subject: "outbox_events.status",
    checkColumn: "outbox_events.status",
    intro: "Como um evento de saída é entregue pelo worker. Todas as mudanças são feitas por funções app_private.",
    steps: [
      "O evento de saída nasce pendente (PENDING).",
      "O worker pega um lote de eventos e os marca como PROCESSING, com prazo de posse.",
      "Deu certo: PUBLISHED.",
      "Falhou: volta para PENDING para nova tentativa. Na 8ª tentativa com falha, fica FAILED_PERMANENT.",
    ],
    diagram: {
      cols: 3, colPitch: 330, rowPitch: 200, x0: 44, y0: 40,
      nodes: [
        { id: "pend", col: 0, row: 0, kind: "state", title: "Pendente", value: "PENDING", step: 1 },
        { id: "proc", col: 1, row: 0, kind: "state", title: "Em processamento", value: "PROCESSING", step: 2, focal: true },
        { id: "pub", col: 2, row: 0, kind: "final", title: "Publicado", value: "PUBLISHED", step: 3 },
        { id: "fail", col: 1, row: 1, kind: "final", title: "Falha definitiva", value: "FAILED_PERMANENT", step: 4 },
      ],
      edges: [
        { from: "pend", to: "proc", fs: "right", fo: -20, ts: "left", tO: -20, label: "WORKER PEGA" },
        { from: "proc", to: "pend", fs: "left", fo: 20, ts: "right", tO: 20, label: "FALHOU" },
        { from: "proc", to: "pub", fs: "right", ts: "left", label: "CONCLUI" },
        { from: "proc", to: "fail", fs: "bottom", ts: "top", label: "8ª FALHA" },
      ],
    },
    evidence: [
      [L.core, "SET status = 'PROCESSING'"],
      [L.core, "SET status = 'PUBLISHED'"],
      [L.core, "CASE WHEN attempt_count >= 8 THEN 'FAILED_PERMANENT' ELSE 'PENDING' END"],
    ],
  },
};

/**
 * Quem vê cada coluna do diagrama, rastreado nas respostas da API (só o que tem evidência).
 * user = o usuário do escritório vê (conforme o perfil) · masked = vê só uma máscara · reviewer = só o revisor da plataforma
 * · never = nunca sai da API (lido só no servidor, ou não lido). Coluna fora destas listas = não rastreada.
 */
export const visibility = {
  tenants: { user: ["id", "slug", "name"], evidence: [[L.identc, "tenantSlug: session.tenantSlug"], [L.authc, "nome: w.tenant_name"]] },
  users: { user: ["id", "email", "display_name"], evidence: [[L.identc, "SELECT id, email, display_name FROM users"]] },
  access_profiles: { user: ["code"], evidence: [[L.authc, "perfil: w.profile_code"]] },
  memberships: { user: ["id"], evidence: [[L.authc, "id: w.membership_id"]] },
  profile_capabilities: { user: ["capability"], evidence: [[L.authc, "capacidades: principal.capabilities"]] },
  identities: { never: ["password_hash"], evidence: [[L.idents, "row.password_hash"]] },
  oab_claims: {
    user: ["uf", "reference_name", "name_source"], masked: ["oab_hint"], reviewer: ["id", "status", "oab_ciphertext"], never: ["global_hmac"],
    evidence: [[L.auths, "oabFinal: `••${r.oab_hint}`"], [L.verif, "numeroOab: oab,"]],
  },
  oab_declarations: { user: ["text_version", "declared_at"], evidence: [[L.auths, "declaracao: { versao: r.declared_version"]] },
  oab_verification_evidence: { reviewer: ["id", "kind", "payload"], evidence: [[L.verif, "situacao: e.payload.situacao ?? null"]] },
  collection_runs: {
    user: ["id", "status", "mode", "origin", "discovery_done", "started_at", "finished_at"], never: ["requested_by", "query", "query_fingerprint", "correlation_id"],
    evidence: [[L.runs, "export function toRunView(r: RunRow): RunView"]],
  },
  collection_items: {
    user: ["process_number", "status", "attempts", "anomaly"], never: ["id", "run_id", "last_failure_code", "last_http_status", "finished_at"],
    evidence: [[L.runs, "numeroProcesso: r.process_number"]],
  },
  tracked_processes: {
    user: ["process_number", "datajud_quality", "movement_count", "collected_at"], never: ["id", "last_publication_at", "snapshot", "sigilo_level", "origin_run_id"],
    evidence: [[L.runs, "t.datajud_quality AS q, t.movement_count AS mv"], [F.deadlines, "SELECT sigilo_level FROM tracked_processes"]],
  },
  process_deadlines: {
    user: ["id", "publication_ref", "rule_id", "origin", "candidate_status", "status", "availability_date", "suggested_due_date", "due_date", "due_date_source", "decided_by", "needs_review", "recipient_class"],
    masked: ["process_number"],
    evidence: [[F.deadlines, "processo: { mascara: maskProcessNumber(r.process_number) }"]],
  },
  process_deadline_revisions: {
    user: ["revision_no", "action", "actor_kind", "actor_user_id", "from_status", "to_status", "due_date", "justification"], never: ["id", "deadline_id"],
    evidence: [[F.deadlines, "SELECT revision_no, action, actor_kind, actor_user_id"]],
  },
  deadline_expectations: {
    user: ["condition_kind", "expected_marco", "status", "condition_status"], never: ["id", "deadline_id", "process_number", "event_date", "confirmed_by", "condition_confirmed_by"],
    evidence: [[F.deadlines, "SELECT condition_kind, expected_marco, status, marco_event_kind, condition_status FROM deadline_expectations"]],
  },
  deadline_automation_runs: {
    user: ["id", "status", "stage", "processes_found", "deadlines_created", "sigilo_unverified", "failure_code"], never: ["requested_by", "uf"],
    evidence: [[L.autom, "export const toRunView = (r: RunRow) => ({"]],
  },
  monitored_advocates: {
    user: ["id", "uf", "status"], masked: ["oab_hint"], never: ["identity_hmac", "key_id", "created_by", "deactivated_by", "deactivated_at"],
    evidence: [[L.links, "oabHint: `••${r.oab_hint}`"]],
  },
  process_representations: {
    user: ["id", "advocate_id", "pole", "status"], masked: ["process_number"], never: ["supersedes_id", "declared_by", "ended_by", "end_reason"],
    evidence: [[L.links, "processo: { mascara: maskProcessNumber(r.process_number) }, advogadoId: r.advocate_id"]],
  },
  audit_events: {
    user: ["id", "action", "entity", "entity_id", "result", "correlation_id", "created_at"], never: ["tenant_id", "actor_user_id", "origin", "before_state", "after_state"],
    evidence: [[L.identc, "SELECT id, action, entity, entity_id, result, correlation_id, created_at"]],
  },
  idempotency_keys: { never: ["request_hash"], evidence: [[L.idem, "row.request_hash"]] },
};
