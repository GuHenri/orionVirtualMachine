import { ConflictException, ForbiddenException, HttpException, NotFoundException, PayloadTooLargeException } from "@nestjs/common";
import {
  assertAnalysisTransition,
  bridgeDeadlineCandidates,
  buildOrionAnalysisInput,
  DomainError,
  inputChars,
  inputSha256,
  preflight,
  sourceIncompleteResult,
  validateModelAnalysis,
  type ForensicCalendar,
  type OrionProcessData,
  type PreflightResult,
  type ProvisionalCalculation,
  type SnapshotProcess,
} from "@juridico-ia/domain";
import type {
  AnalysisConfidentiality,
  AnalysisContextSelection,
  AnalysisInput,
  AnalysisResult,
  AutomaticAnalysisRequest,
  ProcessPole,
  RegisteredDeadline,
  StoredAnalysisResult,
} from "@juridico-ia/contracts";
import { structuredLog } from "@juridico-ia/observability";
import type { Principal } from "@juridico-ia/security";
import type pg from "pg";
import { withTenantTx } from "../../database/pool";
import { insertAudit } from "../platform/audit/audit.repository";
import { ModelGatewayError, type ModelUsage, type ProcessAnalysisModelPort } from "./gateway/model-gateway.port";
import { PROMPT_VERSION } from "./gateway/prompt";
import type { ListQuery } from "./ai-analysis.schemas";
import { loadAiAnalysisConfig, type AiAnalysisRuntimeConfig } from "./ai-analysis.config";
import { attentionFor, compareAttention } from "./attention";
import { ProviderGate, ProviderGateError } from "./provider-gate";
/**
 * Porta (Seam) para o teor das publicações recentes de um processo, usada quando não há snapshot do DataJud (D-044).
 * Implementada fora do módulo (adaptador DJEN em legal-integrations); o teor só vive em memória (ADR 013).
 */
export type PublicationSource = { recent(processNumber: string): Promise<AnalysisInput["publications"]> };

type Status = "SOURCE_INCOMPLETE" | "REVIEW_REQUIRED" | "APPROVED" | "REJECTED" | "PUBLISHED" | "SUPERSEDED";
type HumanAction = "APPROVED" | "REJECTED" | "PUBLISHED";

type Row = {
  id: string;
  process_number: string;
  status: Status;
  confidentiality: "PUBLIC" | "UNKNOWN";
  input_sha256: string;
  model_id: string;
  prompt_version: string;
  /** Formato atual ou o anterior (análises antigas continuam legíveis). */
  result: StoredAnalysisResult;
  provisional_deadlines: ProvisionalCalculation[];
  /** Tokens desta geração (nomes neutros, como na auditoria); null em análises antigas ou sem chamada ao provedor. */
  usage: StoredUsage | null;
  created_by: string;
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

type StoredUsage = { input: number | null; output: number | null; thinking: number | null; total: number | null };

const COLS = `id, process_number, status, confidentiality, input_sha256, model_id, prompt_version, result, provisional_deadlines, usage,
  created_by, decided_by, decided_at, created_at, updated_at`;

/** Visão pública. Nunca contém o teor do insumo (que não é persistido); o resultado é o já validado. */
export function toView(r: Row) {
  return {
    id: r.id,
    numeroProcesso: r.process_number,
    status: r.status,
    confidencialidade: r.confidentiality,
    origem: "IA" as const,
    /** Todo artefato de IA exige revisão humana; nada aqui é decisão, prazo fatal ou peça publicada pela IA. */
    exigeRevisaoHumana: true as const,
    resultado: r.result,
    prazosProvisorios: r.provisional_deadlines,
    rastreabilidade: { inputSha256: r.input_sha256, modeloId: r.model_id, versaoDoPrompt: r.prompt_version },
    /** Tokens cobrados pelo provedor nesta geração (persistidos; só números). */
    consumo: r.usage ? { promptTokens: r.usage.input, outputTokens: r.usage.output, thinkingTokens: r.usage.thinking, totalTokens: r.usage.total } : null,
    decisao: r.decided_at ? { decididoPor: r.decided_by, decididoEm: r.decided_at.toISOString() } : null,
    criadoPor: r.created_by,
    criadoEm: r.created_at.toISOString(),
    atualizadoEm: r.updated_at.toISOString(),
  };
}

function strictest(claimed: AnalysisConfidentiality, stored: AnalysisConfidentiality): AnalysisConfidentiality {
  // RESTRICTED de qualquer lado prevalece. PUBLIC só com evidência no banco: a alegação do cliente não "limpa" o sigilo.
  if (claimed === "RESTRICTED" || stored === "RESTRICTED") return "RESTRICTED";
  return stored === "PUBLIC" ? "PUBLIC" : "UNKNOWN";
}

/**
 * Consumo para auditoria e log, com nomes neutros: o sanitizador da auditoria descarta chaves com "token" (proteção contra
 * vazamento de credenciais), e aqui são só contagens.
 */
function usageMetadata(u: ModelUsage | null): StoredUsage | null {
  return u ? { input: u.promptTokens, output: u.outputTokens, thinking: u.thinkingTokens, total: u.totalTokens } : null;
}

const GATEWAY_HTTP: Record<string, number> = {
  MODEL_RATE_LIMITED: 429,
  MODEL_TIMEOUT: 504,
  MODEL_UNAVAILABLE: 503,
  MODEL_NOT_CONFIGURED: 503,
  MODEL_INVALID_OUTPUT: 502,
  MODEL_OUTPUT_TRUNCATED: 502,
};

const ACTION_ORDER: Record<string, number> = { URGENTE: 0, ALTA: 1, MEDIA: 2, BAIXA: 3 };

/** Ação de maior prioridade sugerida pela IA (texto já validado contra o schema e a anti-cópia). */
function topAction(actions: { priority: string; description: string }[] | null): { prioridade: string; descricao: string } | null {
  if (!Array.isArray(actions) || actions.length === 0) return null;
  const best = [...actions].sort((a, b) => (ACTION_ORDER[a.priority] ?? 9) - (ACTION_ORDER[b.priority] ?? 9))[0]!;
  return typeof best.description === "string" ? { prioridade: best.priority, descricao: best.description } : null;
}

export class AiAnalysisService {
  private readonly limits: AiAnalysisRuntimeConfig;
  private readonly gate: ProviderGate;

  constructor(
    private readonly pool: pg.Pool,
    private readonly model: ProcessAnalysisModelPort,
    private readonly calendar: ForensicCalendar,
    limits: Partial<AiAnalysisRuntimeConfig> = {},
    private readonly publicationSource?: PublicationSource,
  ) {
    this.limits = { ...loadAiAnalysisConfig({}), ...limits };
    this.gate = new ProviderGate(this.limits);
  }

  /**
   * Gera (ou reaproveita) uma análise. Ordem das proteções, todas ANTES do provedor: sigilo (RF09/ADR 016) → fonte →
   * reaproveitamento de análise idêntica recente → cota diária do escritório → concorrência e vazão desta instância.
   * Uma única chamada ao provedor por análise.
   */
  async generate(principal: Principal, claimed: AnalysisInput, opts: { reuse?: boolean } = {}) {
    const tenantId = principal.tenantId;
    const stored = await withTenantTx(this.pool, tenantId, (client) => this.storedConfidentiality(client, tenantId, claimed.processNumber));
    const confidentiality = strictest(claimed.confidentiality, stored);
    const input: AnalysisInput = { ...claimed, confidentiality };

    const pre = preflight(input);
    if (pre.action === "BLOCK_RESTRICTED") {
      // RF09: falha fechada ANTES de qualquer chamada ao provedor. Auditoria sem teor.
      await withTenantTx(this.pool, tenantId, (client) =>
        insertAudit(client, { tenantId, actorUserId: principal.userId, action: "ai.analysis.denied_sigilo", entity: "process_analysis", result: "DENIED", origin: "human", metadata: { reasons: pre.reasons } }),
      );
      throw new ForbiddenException({ code: "SEGREDO_DE_JUSTICA_BLOQUEADO", message: "Processo sob segredo de justiça: não é enviado a provedor de IA (RF09)." });
    }
    if (pre.action === "BLOCK_UNVERIFIED" && this.limits.allowUnverifiedSigilo) {
      // D-044: exceção local ao ADR 016 ligada por variável. Auditada; o sigilo segue registrado como UNKNOWN na análise.
      await withTenantTx(this.pool, tenantId, (client) =>
        insertAudit(client, { tenantId, actorUserId: principal.userId, action: "ai.analysis.sigilo_unverified_allowed", entity: "process_analysis", result: "SUCCESS", origin: "human", metadata: { reasons: pre.reasons } }),
      );
      return this.continueGenerate(principal, input, preflight({ ...input, confidentiality: "PUBLIC" }), opts);
    }
    if (pre.action === "BLOCK_UNVERIFIED") {
      // ADR 016 (#61): sem evidência de publicidade no cadastro (DataJud), falha fechada como o sigilo. Auditoria sem teor.
      await withTenantTx(this.pool, tenantId, (client) =>
        insertAudit(client, { tenantId, actorUserId: principal.userId, action: "ai.analysis.denied_sigilo", entity: "process_analysis", result: "DENIED", origin: "human", metadata: { reasons: pre.reasons } }),
      );
      throw new ForbiddenException({
        code: "SIGILO_NAO_VERIFICADO",
        message: "Sigilo do processo ainda não verificado no DataJud: não é enviado a provedor de IA até a consulta confirmar que é público (RF09).",
      });
    }

    return this.continueGenerate(principal, input, pre, opts);
  }

  private async continueGenerate(principal: Principal, input: AnalysisInput, pre: PreflightResult, opts: { reuse?: boolean }) {
    const tenantId = principal.tenantId;
    if (pre.action !== "PROCEED" && pre.action !== "SOURCE_INCOMPLETE") throw new Error("preflight bloqueado não pode seguir");
    const hash = inputSha256(input);
    if (pre.action === "SOURCE_INCOMPLETE") return { ...(await this.produce(principal, input, pre, hash)), reaproveitada: false };

    if (opts.reuse !== false && this.limits.cacheHours > 0) {
      const reused = await this.reuse(principal, input, hash);
      if (reused) return reused;
    }
    await this.assertDailyQuota(principal);
    try {
      const { value } = await this.gate.run(`${tenantId}:${hash}`, () => this.produce(principal, input, pre, hash));
      return { ...value, reaproveitada: false };
    } catch (err) {
      if (err instanceof ProviderGateError) {
        structuredLog("warn", "ai-analysis.gate", { code: err.code });
        throw new HttpException(
          { code: err.code, message: "Muitas análises com IA ao mesmo tempo. Tente de novo em instantes.", retryAfterSeconds: err.retryAfterSeconds },
          429,
        );
      }
      throw err;
    }
  }

  /**
   * Análise a partir do que o Orion JÁ tem (sem consultar fontes externas): snapshot do DataJud da coleta, Vínculos de
   * Representação ativos e prazos registrados. O teor de publicação só entra se vier no pedido (o Orion não o guarda).
   */
  async generateFromOrion(principal: Principal, req: AutomaticAnalysisRequest) {
    const tenantId = principal.tenantId;
    const data = await withTenantTx(this.pool, tenantId, (client) => this.loadOrionData(client, tenantId, req));
    if (!data) throw new NotFoundException({ code: "PROCESSO_NAO_ACOMPANHADO", message: "Processo não acompanhado por este escritório." });
    // Sem snapshot do DataJud, o teor vem do DJEN (1 consulta, só em memória). Só para processo que PODE ir à IA:
    // público, ou não verificado com a exceção D-044 ligada. Os demais caem no bloqueio de generate() sem consulta externa.
    const mayGo = data.confidentiality === "PUBLIC" || (data.confidentiality === "UNKNOWN" && this.limits.allowUnverifiedSigilo);
    if (mayGo && !(data.snapshot && data.snapshot.length) && data.publications.length === 0) {
      data.publications = (await this.publicationSource?.recent(req.processNumber)) ?? [];
    }
    const { input, selection } = buildOrionAnalysisInput(data, { maxInputChars: this.limits.maxInputChars, maxMovements: this.limits.maxMovements });
    if (inputChars(input) > this.limits.maxInputChars) {
      throw new PayloadTooLargeException({ code: "CONTEXTO_EXCEDE_LIMITE", message: `O contexto ultrapassa o limite de ${this.limits.maxInputChars} caracteres configurado para a análise com IA.` });
    }
    const out = await this.generate(principal, input, { reuse: !req.novaAnalise });
    return { ...out, contexto: selection };
  }

  /** Processos acompanhados pelo escritório, com o que a análise automática vai usar, e a cota do dia. Sem teor nem partes. */
  async listProcesses(principal: Principal) {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const r = await client.query<{
        process_number: string;
        sigilo_level: number | null;
        datajud_quality: AnalysisContextSelection["datajud"];
        movement_count: number;
        last_publication_at: string | null;
        classe: string | null;
        orgao: string | null;
        poles: ProcessPole[] | null;
        deadlines: number;
        to_review: number;
        analysis_id: string | null;
        analysis_status: string | null;
        analysis_at: Date | null;
        next_due: string | null;
        next_due_confirmed: boolean | null;
        ai_priority: string | null;
        ai_actions: { priority: string; description: string }[] | null;
        today: string;
      }>(
        // Base = todo processo que o Orion já conhece do escritório: os acompanhados (DataJud), os que têm prazo extraído pela
        // consulta automática por OAB e os com representação declarada. Assim o processo aparece mesmo quando o DataJud
        // ainda não respondeu (sigilo NÃO verificado: listado, mas a IA continua bloqueada; RF09/ADR 016).
        `WITH base AS (
           SELECT process_number FROM tracked_processes WHERE tenant_id = $1
           UNION SELECT process_number FROM process_deadlines WHERE tenant_id = $1 AND process_number IS NOT NULL
           UNION SELECT process_number FROM process_representations WHERE tenant_id = $1 AND status = 'ACTIVE')
         SELECT b.process_number, t.sigilo_level, COALESCE(t.datajud_quality, 'NONE') AS datajud_quality, COALESCE(t.movement_count, 0) AS movement_count,
                to_char(COALESCE(t.last_publication_at, (SELECT max(d.availability_date) FROM process_deadlines d
                                                           WHERE d.tenant_id = $1 AND d.process_number = b.process_number)), 'YYYY-MM-DD') AS last_publication_at,
                t.snapshot->0->>'classe' AS classe, t.snapshot->0->>'orgaoJulgador' AS orgao,
                (SELECT array_agg(DISTINCT r.pole ORDER BY r.pole) FROM process_representations r
                  WHERE r.tenant_id = $1 AND r.process_number = b.process_number AND r.status = 'ACTIVE') AS poles,
                (SELECT count(*)::int FROM process_deadlines d
                  WHERE d.tenant_id = $1 AND d.process_number = b.process_number AND d.status IN ('SUGGESTED','PENDING_REVIEW','CONFIRMED','CORRECTED')) AS deadlines,
                (SELECT count(*)::int FROM process_deadlines d
                  WHERE d.tenant_id = $1 AND d.process_number = b.process_number AND d.status IN ('SUGGESTED','PENDING_REVIEW')) AS to_review,
                la.id AS analysis_id, la.status AS analysis_status, la.created_at AS analysis_at,
                nd.due AS next_due, nd.confirmed AS next_due_confirmed,
                CASE WHEN la.status IN ('REVIEW_REQUIRED','APPROVED','PUBLISHED') THEN la.result->'assistedSuggestions'->'triage'->>'priority' END AS ai_priority,
                CASE WHEN la.status IN ('REVIEW_REQUIRED','APPROVED','PUBLISHED') THEN la.result->'assistedSuggestions'->'nextActions' END AS ai_actions,
                to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS today
           FROM base b
           LEFT JOIN tracked_processes t ON t.tenant_id = $1 AND t.process_number = b.process_number
           LEFT JOIN LATERAL (SELECT a.id, a.status, a.created_at, a.result FROM process_analyses a
                               WHERE a.tenant_id = $1 AND a.process_number = b.process_number
                               ORDER BY a.created_at DESC LIMIT 1) la ON true
           LEFT JOIN LATERAL (SELECT to_char(COALESCE(d.due_date, d.suggested_due_date), 'YYYY-MM-DD') AS due, d.due_date IS NOT NULL AS confirmed
                                FROM process_deadlines d
                               WHERE d.tenant_id = $1 AND d.process_number = b.process_number
                                 AND d.status IN ('SUGGESTED','PENDING_REVIEW','CONFIRMED','CORRECTED')
                                 AND COALESCE(d.due_date, d.suggested_due_date) >= (now() AT TIME ZONE 'America/Sao_Paulo')::date - 30
                               ORDER BY COALESCE(d.due_date, d.suggested_due_date) LIMIT 1) nd ON true
          ORDER BY t.last_publication_at DESC NULLS LAST, t.updated_at DESC NULLS LAST, b.process_number
          LIMIT 100`,
        [principal.tenantId],
      );
      const itens = r.rows.map((x) => {
        const sigilo = x.sigilo_level === null ? "NAO_VERIFICADO" : x.sigilo_level === 0 ? "PUBLICO" : "SEGREDO_DE_JUSTICA";
        return {
          numeroProcesso: x.process_number,
          sigilo,
          // RF09: de processo sob sigilo (ou ainda não verificado) não se mostra nem a classe.
          classe: sigilo === "PUBLICO" ? x.classe : null,
          orgaoJulgador: sigilo === "PUBLICO" ? x.orgao : null,
          datajud: x.datajud_quality,
          movimentacoes: x.movement_count,
          ultimaPublicacao: x.last_publication_at,
          polos: x.poles ?? [],
          prazosRegistrados: x.deadlines,
          prazosAConferir: x.to_review,
          ultimaAnalise: x.analysis_id ? { id: x.analysis_id, status: x.analysis_status, criadaEm: x.analysis_at!.toISOString() } : null,
          podeAnalisar: sigilo === "PUBLICO" || (sigilo === "NAO_VERIFICADO" && this.limits.allowUnverifiedSigilo),
          proximoPrazo: x.next_due ? { data: x.next_due, confirmado: x.next_due_confirmed === true } : null,
          // Sugestões da IA só de processo público (RF09) e da última análise ainda válida; sempre sujeitas a revisão.
          acaoSugerida: sigilo === "PUBLICO" ? topAction(x.ai_actions) : null,
          atencao: attentionFor(
            {
              nextDueDate: x.next_due,
              nextDueConfirmed: x.next_due_confirmed === true,
              toReview: x.to_review,
              aiPriority: sigilo === "PUBLICO" ? x.ai_priority : null,
              lastPublication: x.last_publication_at,
            },
            x.today,
          ),
        };
      });
      // Página principal: o mais urgente primeiro (regra determinística em `attention.ts`).
      itens.sort((a, b) => compareAttention({ ...a.atencao, ultimaPublicacao: a.ultimaPublicacao }, { ...b.atencao, ultimaPublicacao: b.ultimaPublicacao }));
      return { itens, cota: await this.quota(client, principal.tenantId) };
    });
  }

  /** Corpo único da geração: no máximo UMA chamada ao provedor, validação, ponte de prazos, persistência e auditoria. */
  private async produce(principal: Principal, input: AnalysisInput, pre: Extract<PreflightResult, { action: "PROCEED" | "SOURCE_INCOMPLETE" }>, hash: string) {
    const tenantId = principal.tenantId;
    const confidentiality = input.confidentiality as "PUBLIC" | "UNKNOWN";
    let result: AnalysisResult;
    let provisional: ProvisionalCalculation[] = [];
    let modelId = "none";
    let promptVersion = PROMPT_VERSION;
    // Tokens efetivamente cobrados (null sem chamada ao provedor). Vão para log, auditoria e resposta; nunca o conteúdo.
    let usage: ModelUsage | null = null;
    const warnings = pre.warnings;

    if (pre.action === "SOURCE_INCOMPLETE") {
      result = sourceIncompleteResult(pre.reasons, warnings, input.representedPole ?? null);
    } else {
      try {
        const response = await this.model.analyze(input);
        modelId = response.modelId;
        promptVersion = response.promptVersion;
        usage = response.usage ?? null;
        const outcome = validateModelAnalysis(response.raw, input, warnings);
        result = outcome.result;
        if (outcome.status === "DRAFT") provisional = bridgeDeadlineCandidates(result, input, this.calendar);
      } catch (err) {
        const code = err instanceof ModelGatewayError ? err.code : err instanceof DomainError ? err.code : "MODEL_FAILURE";
        // Só o status HTTP do provedor (número) entra no log e na auditoria: nunca corpo, URL, teor ou chave (#72).
        const providerStatus = err instanceof ModelGatewayError ? (err.httpStatus ?? null) : null;
        structuredLog("warn", "ai-analysis.provider_error", { code, providerStatus, usage: usageMetadata(usage) });
        await withTenantTx(this.pool, tenantId, (client) =>
          insertAudit(client, { tenantId, actorUserId: principal.userId, action: "ai.analysis.failed", entity: "process_analysis", result: "FAILURE", origin: "ai", metadata: { code, providerStatus, usage: usageMetadata(usage) } }),
        );
        if (err instanceof ModelGatewayError) throw new HttpException({ code: err.code, message: "Provedor de IA indisponível ou resposta inválida." }, GATEWAY_HTTP[err.code] ?? 502);
        if (err instanceof DomainError) throw new HttpException({ code: err.code, message: "Resposta do modelo rejeitada por não obedecer ao schema." }, 502);
        throw err;
      }
    }

    // O sistema (não o modelo) define o estado: DRAFT validado segue para REVIEW_REQUIRED; sem fonte válida fica SOURCE_INCOMPLETE.
    const status: Status = result.status === "SOURCE_INCOMPLETE" ? "SOURCE_INCOMPLETE" : "REVIEW_REQUIRED";
    if (status === "REVIEW_REQUIRED") {
      assertAnalysisTransition({ from: "GENERATING", to: "DRAFT", actor: "system" });
      assertAnalysisTransition({ from: "DRAFT", to: "REVIEW_REQUIRED", actor: "system" });
    }
    const persisted: AnalysisResult = { ...result, status: status === "REVIEW_REQUIRED" ? "REVIEW_REQUIRED" : "SOURCE_INCOMPLETE" };

    return withTenantTx(this.pool, tenantId, async (client) => {
      const ins = await client.query<Row>(
        `INSERT INTO process_analyses (tenant_id, process_number, status, confidentiality, input_sha256, model_id, prompt_version, result, provisional_deadlines, created_by, usage)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING ${COLS}`,
        [tenantId, input.processNumber, status, confidentiality, hash, modelId, promptVersion, JSON.stringify(persisted), JSON.stringify(provisional), principal.userId, usage ? JSON.stringify(usageMetadata(usage)) : null],
      );
      const row = ins.rows[0]!;
      await this.revision(client, tenantId, row.id, { action: status === "REVIEW_REQUIRED" ? "GENERATED" : "SOURCE_INCOMPLETE", actorUserId: null, fromStatus: null, toStatus: status });
      await insertAudit(client, {
        tenantId,
        actorUserId: principal.userId,
        action: "ai.analysis.generated",
        entity: "process_analysis",
        entityId: row.id,
        result: "SUCCESS",
        origin: "ai",
        // Só metadados: nunca teor, prompt, resposta bruta ou chave (D-015/D-018).
        metadata: {
          status,
          modelId,
          templateVersion: promptVersion,
          inputSha256: hash,
          sections: { processSummary: persisted.sections.processSummary.status, assistedSuggestions: persisted.sections.assistedSuggestions.status },
          deadlines: provisional.length,
          usage: usageMetadata(usage),
        },
      });
      if (usage) structuredLog("info", "ai-analysis.usage", { modelId, promptVersion, usage: usageMetadata(usage) });
      return { analise: toView(row), consumo: usage };
    });

  }

  /** Análise idêntica (mesmo escritório, processo, insumo e prompt) gerada há pouco: devolve-a sem nova chamada ao provedor. */
  private async reuse(principal: Principal, input: AnalysisInput, hash: string) {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const row = (
        await client.query<Row>(
          `SELECT ${COLS} FROM process_analyses
            WHERE tenant_id = $1 AND process_number = $2 AND input_sha256 = $3 AND prompt_version = $4 AND model_id <> 'none'
              AND status IN ('REVIEW_REQUIRED','APPROVED','PUBLISHED') AND created_at > now() - make_interval(hours => $5)
            ORDER BY created_at DESC LIMIT 1`,
          [principal.tenantId, input.processNumber, hash, PROMPT_VERSION, this.limits.cacheHours],
        )
      ).rows[0];
      if (!row) return null;
      await insertAudit(client, {
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: "ai.analysis.reused",
        entity: "process_analysis",
        entityId: row.id,
        result: "SUCCESS",
        origin: "human",
        metadata: { inputSha256: hash, templateVersion: row.prompt_version },
      });
      structuredLog("info", "ai-analysis.reused", { promptVersion: row.prompt_version });
      return { analise: toView(row), consumo: null, reaproveitada: true };
    });
  }

  /** Cota diária do escritório (análises com chamada ao provedor e tokens), contada em `process_analyses`. */
  private async assertDailyQuota(principal: Principal): Promise<void> {
    const cota = await withTenantTx(this.pool, principal.tenantId, (client) => this.quota(client, principal.tenantId));
    if (cota.analisesHoje >= cota.limiteDiario || cota.tokensHoje >= cota.limiteDeTokens) {
      await withTenantTx(this.pool, principal.tenantId, (client) =>
        insertAudit(client, { tenantId: principal.tenantId, actorUserId: principal.userId, action: "ai.analysis.quota_denied", entity: "process_analysis", result: "DENIED", origin: "human", metadata: { analises: cota.analisesHoje, total: cota.tokensHoje } }),
      );
      throw new HttpException({ code: "COTA_DIARIA_ESGOTADA", message: "A cota diária de análises com IA deste escritório acabou. Ela renova à meia-noite.", cota }, 429);
    }
  }

  private async quota(client: pg.PoolClient, tenantId: string) {
    const r = await client.query<{ n: number; tokens: string | null }>(
      `SELECT count(*)::int AS n, sum((usage->>'total')::bigint) AS tokens FROM process_analyses
        WHERE tenant_id = $1 AND model_id <> 'none'
          AND created_at >= (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')`,
      [tenantId],
    );
    return {
      analisesHoje: r.rows[0]!.n,
      limiteDiario: this.limits.dailyAnalysesPerTenant,
      tokensHoje: Number(r.rows[0]!.tokens ?? 0),
      limiteDeTokens: this.limits.dailyTokensPerTenant,
    };
  }

  private async loadOrionData(client: pg.PoolClient, tenantId: string, req: AutomaticAnalysisRequest): Promise<OrionProcessData | null> {
    const tracked = (
      await client.query<{ sigilo_level: number | null; datajud_quality: AnalysisContextSelection["datajud"]; snapshot: SnapshotProcess[] | null }>(
        `SELECT sigilo_level, datajud_quality, snapshot FROM tracked_processes WHERE tenant_id = $1 AND process_number = $2`,
        [tenantId, req.processNumber],
      )
    ).rows[0];
    const known =
      tracked ??
      ((
        await client.query(
          `SELECT 1 FROM process_deadlines WHERE tenant_id = $1 AND process_number = $2
            UNION ALL SELECT 1 FROM process_representations WHERE tenant_id = $1 AND process_number = $2 AND status = 'ACTIVE' LIMIT 1`,
          [tenantId, req.processNumber],
        )
      ).rowCount
        ? { sigilo_level: null, datajud_quality: "NONE" as const, snapshot: null }
        : undefined);
    if (!known) return null;
    const poles = (
      await client.query<{ pole: ProcessPole }>(
        `SELECT DISTINCT pole FROM process_representations WHERE tenant_id = $1 AND process_number = $2 AND status = 'ACTIVE' ORDER BY pole`,
        [tenantId, req.processNumber],
      )
    ).rows.map((x) => x.pole);
    const deadlines = (
      await client.query<{ act_kind: string | null; status: RegisteredDeadline["status"]; due_date: string | null; suggested: string | null }>(
        `SELECT act_kind, status, to_char(due_date, 'YYYY-MM-DD') AS due_date, to_char(suggested_due_date, 'YYYY-MM-DD') AS suggested
           FROM process_deadlines
          WHERE tenant_id = $1 AND process_number = $2 AND status IN ('SUGGESTED','PENDING_REVIEW','CONFIRMED','CORRECTED')
          ORDER BY COALESCE(due_date, suggested_due_date) DESC NULLS LAST, created_at DESC LIMIT 10`,
        [tenantId, req.processNumber],
      )
    ).rows.map((d) => ({ actKind: d.act_kind ? d.act_kind.slice(0, 80) : null, status: d.status, dueDate: d.due_date ?? d.suggested, dueDateConfirmed: d.due_date !== null }));
    const level = known.sigilo_level;
    return {
      processNumber: req.processNumber,
      confidentiality: level === null ? "UNKNOWN" : level === 0 ? "PUBLIC" : "RESTRICTED",
      datajudQuality: known.datajud_quality,
      snapshot: known.snapshot,
      representationPoles: poles,
      deadlines,
      publications: req.publications,
    };
  }

  async list(principal: Principal, q: ListQuery) {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const params: unknown[] = [principal.tenantId];
      let where = "tenant_id = $1";
      if (q.processo) { params.push(q.processo); where += ` AND process_number = $${params.length}`; }
      if (q.status) { params.push(q.status); where += ` AND status = $${params.length}`; }
      params.push(q.limite, (q.pagina - 1) * q.limite);
      const rows = await client.query<Row>(`SELECT ${COLS} FROM process_analyses WHERE ${where} ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
      return { itens: rows.rows.map(toView), pagina: q.pagina, limite: q.limite };
    });
  }

  async detail(principal: Principal, id: string) {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const row = (await client.query<Row>(`SELECT ${COLS} FROM process_analyses WHERE id=$1 AND tenant_id=$2`, [id, principal.tenantId])).rows[0];
      if (!row) throw this.notFound();
      const reviews = await client.query<{ revision_no: number; action: string; actor_kind: string; actor_user_id: string | null; from_status: string | null; to_status: string; created_at: Date }>(
        `SELECT revision_no, action, actor_kind, actor_user_id, from_status, to_status, created_at FROM process_analysis_reviews WHERE analysis_id=$1 AND tenant_id=$2 ORDER BY revision_no`,
        [id, principal.tenantId],
      );
      return {
        analise: toView(row),
        trilha: reviews.rows.map((r) => ({ numero: r.revision_no, acao: r.action, ator: r.actor_kind, usuario: r.actor_user_id, de: r.from_status, para: r.to_status, em: r.created_at.toISOString() })),
      };
    });
  }

  reject(principal: Principal, id: string, justification: string) {
    return this.decide(principal, id, "REJECTED", justification);
  }
  approve(principal: Principal, id: string, justification?: string) {
    return this.decide(principal, id, "APPROVED", justification);
  }
  publish(principal: Principal, id: string, justification?: string) {
    return this.decide(principal, id, "PUBLISHED", justification);
  }

  /** Decisão humana auditada. A IA/sistema nunca chega aqui: o ator é sempre o principal autenticado. */
  private async decide(principal: Principal, id: string, to: HumanAction, justification?: string) {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const row = (await client.query<Row>(`SELECT ${COLS} FROM process_analyses WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, principal.tenantId])).rows[0];
      if (!row) throw this.notFound();
      try {
        assertAnalysisTransition({ from: row.status, to, actor: "human", approvedByHuman: true });
      } catch (err) {
        if (err instanceof DomainError) throw new ConflictException({ code: err.code, message: err.message });
        throw err;
      }
      const fresh = (
        await client.query<Row>(`UPDATE process_analyses SET status=$3, decided_by=$4, decided_at=now() WHERE id=$1 AND tenant_id=$2 RETURNING ${COLS}`, [id, principal.tenantId, to, principal.userId])
      ).rows[0]!;
      await this.revision(client, principal.tenantId, id, { action: to, actorUserId: principal.userId, fromStatus: row.status, toStatus: to, justification });
      await insertAudit(client, {
        tenantId: principal.tenantId,
        actorUserId: principal.userId,
        action: `ai.analysis.${to.toLowerCase()}`,
        entity: "process_analysis",
        entityId: id,
        result: "SUCCESS",
        origin: "human",
        metadata: { fromStatus: row.status, toStatus: to },
      });
      return { analise: toView(fresh) };
    });
  }

  private async storedConfidentiality(client: pg.PoolClient, tenantId: string, processNumber: string): Promise<AnalysisConfidentiality> {
    const r = await client.query<{ sigilo_level: number | null }>(`SELECT sigilo_level FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`, [tenantId, processNumber]);
    const level = r.rows[0]?.sigilo_level;
    if (level === undefined || level === null) return "UNKNOWN";
    return level === 0 ? "PUBLIC" : "RESTRICTED";
  }

  private async revision(
    client: pg.PoolClient,
    tenantId: string,
    analysisId: string,
    r: { action: string; actorUserId: string | null; fromStatus: string | null; toStatus: string; justification?: string },
  ): Promise<void> {
    await client.query(
      `INSERT INTO process_analysis_reviews (tenant_id, analysis_id, revision_no, action, actor_kind, actor_user_id, from_status, to_status, justification)
       VALUES ($1,$2,(SELECT COALESCE(MAX(revision_no),0)+1 FROM process_analysis_reviews WHERE analysis_id=$2),$3,$4,$5,$6,$7,$8)`,
      [tenantId, analysisId, r.action, r.actorUserId ? "HUMAN" : "SYSTEM", r.actorUserId, r.fromStatus, r.toStatus, r.justification ?? null],
    );
  }

  private notFound(): NotFoundException {
    return new NotFoundException({ code: "NOT_FOUND", message: "Análise não encontrada." });
  }
}
