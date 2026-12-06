import { randomUUID } from "node:crypto";
import { ConflictException, ForbiddenException, HttpException, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import {
  assessDeadlineAlert,
  assertReviewTransition,
  calculateDeadline,
  CALC_VERSION,
  canConfirmSystemCalculation,
  decideAutomaticRecalculation,
  DomainError,
  identifyDeadlineCandidate,
  RULE_CATALOG_VERSION,
  assessRecipient,
  poleFromDjenCode,
  type InformativeNotice,
  type Pole,
  type CalculationResult,
  type Confidentiality,
  type DeadlineReviewStatus,
  type DueDateSource,
  type ForensicCalendar,
  type PublicationInput,
} from "@juridico-ia/domain";
import { maskProcessNumber, type Principal } from "@juridico-ia/security";
import type pg from "pg";
import { withTenantTx } from "../../database/pool";
import { insertAudit } from "../platform/audit/audit.repository";
import { insertOutbox } from "../platform/outbox/outbox.repository";
import type { DeadlineNotificationPayload } from "../notifications/notification-events";
import type { ListQuery, SimulateInput } from "./deadlines.schemas";
import type { AdvocateLinksService } from "./links.service";

type Row = {
  id: string; publication_ref: string; process_number: string; rule_id: string; origin: "EXTRACTED" | "HUMAN_MANUAL";
  candidate_status: string | null; status: DeadlineReviewStatus; availability_date: string | null; communication_type: string | null;
  review_reasons: string[]; calc_validation_status: CalculationResult["validationStatus"] | null; suggested_due_date: string | null;
  calc: CalculationResult | null; calc_version: string | null; calendar_version: string | null; due_date: string | null;
  due_date_source: DueDateSource | null; decided_by: string | null; decided_at: Date | null; decision_basis: string | null;
  needs_review: boolean; needs_review_reason: string | null; created_at: Date; updated_at: Date; extractor_version: string | null;
  recipient_class: string | null; recipient_evidence: Record<string, unknown> | null; act_kind: string | null; rule_catalog_version: string | null;
  notices: (InformativeNotice & { potentialWindow?: unknown })[] | null;
};

export type SystemActor = { kind: "system"; tenantId: string };
type Human = Principal;
const isSystem = (a: SystemActor | Human): a is SystemActor => "kind" in a && a.kind === "system";

const COLS = `id, publication_ref, process_number, rule_id, origin, candidate_status, status, availability_date::text AS availability_date,
  communication_type, review_reasons, calc_validation_status, suggested_due_date::text AS suggested_due_date, calc, calc_version,
  calendar_version, due_date::text AS due_date, due_date_source, decided_by, decided_at, decision_basis, needs_review,
  needs_review_reason, created_at, updated_at, extractor_version, recipient_class, recipient_evidence, act_kind, rule_catalog_version, notices`;

/** Como o vencimento deve ser apresentado: um cálculo não revisado NUNCA é prazo fatal. */
function dueDateKind(r: Row): "SUGGESTION_NOT_REVIEWED" | "LAWYER_CONFIRMED_SYSTEM_CALCULATION" | "LAWYER_MANUAL_ENTRY" | "NONE" {
  if (r.status === "CONFIRMED") return "LAWYER_CONFIRMED_SYSTEM_CALCULATION";
  if (r.status === "CORRECTED") return "LAWYER_MANUAL_ENTRY";
  return r.suggested_due_date ? "SUGGESTION_NOT_REVIEWED" : "NONE";
}

/** CNJ (20 dígitos): mantém só ano, segmento, tribunal e unidade de origem ("•••••••-••.2026.8.07.0001"); demais, só os 4 últimos. */
// A máscara vive em @juridico-ia/security (compartilhada com a central de notificações sem depender deste módulo).
export { maskProcessNumber };

export function toView(r: Row, calendarVersion: string, now: Date, detail = false) {
  const effective = r.due_date ?? r.suggested_due_date;
  return {
    id: r.id,
    publicacaoRef: r.publication_ref,
    // Minimização: o número CNJ completo NÃO sai da API de prazos (id opaco + máscara bastam para a conferência).
    processo: { mascara: maskProcessNumber(r.process_number) },
    regra: r.rule_id,
    origem: r.origin,
    candidato: r.candidate_status,
    status: r.status,
    disponibilizacao: r.availability_date,
    tipoComunicacao: r.communication_type,
    motivosDeRevisao: r.review_reasons,
    calculo: { validacao: r.calc_validation_status, vencimentoSugerido: r.suggested_due_date, versaoCalculo: r.calc_version, versaoCalendario: r.calendar_version, definitivo: false as const },
    decisao: r.decided_at ? { vencimento: r.due_date, origemDoVencimento: r.due_date_source, decididoPor: r.decided_by, decididoEm: r.decided_at.toISOString(), fundamento: r.decision_basis } : null,
    natureza: dueDateKind(r),
    tipoDeAto: r.act_kind,
    destinatario: { classe: r.recipient_class, aviso: "CONFIRMED significa apenas evidências consistentes de destinatário; não comprova habilitação nem confirma o prazo." },
    possuiAvisoInformativo: (r.notices?.length ?? 0) > 0,
    exigeRevisao: r.needs_review,
    motivoDaRevisao: r.needs_review_reason,
    alerta: assessDeadlineAlert(
      { status: r.status, effectiveDueDate: effective, dueDateSource: r.due_date_source, calendarVersion: r.calendar_version, needsReview: r.needs_review, needsReviewReason: r.needs_review_reason },
      now,
      calendarVersion,
    ),
    criadoEm: r.created_at.toISOString(),
    atualizadoEm: r.updated_at.toISOString(),
    ...(detail ? { calculoCompleto: r.calc, versaoExtrator: r.extractor_version, evidenciasDestinatario: r.recipient_evidence, versaoCatalogo: r.rule_catalog_version, avisosInformativos: r.notices ?? [] } : {}),
  };
}

/** Publicação + participantes brutos (polos e advogados da fonte). Os participantes só existem em memória: nunca são persistidos. */
export type IngestInput = PublicationInput & { participants?: { recipientPoles: string[]; advocates: { uf: string; oab: string }[] } };

export type IngestResult = { persisted: boolean; id: string | null; created: boolean; action: "CREATED" | "UNCHANGED" | "SUGGESTION_REPLACED" | "FLAGGED_FOR_REVIEW" | "NOT_PERSISTED" };

export class DeadlinesService {
  constructor(
    private readonly pool: pg.Pool,
    private readonly calendar: ForensicCalendar,
    private readonly now: () => Date = () => new Date(),
    private readonly links: AdvocateLinksService | null = null,
  ) {}

  // ---------- consultas puras ----------
  describeCalendar(year: number) {
    return { ...this.calendar.describe(), ano: year, coberto: this.calendar.hasCoverage(year), provisorio: this.calendar.isProvisional(year), eventos: this.calendar.eventsInYear(year) };
  }

  simulate(input: SimulateInput) {
    return calculateDeadline({ tribunal: "TJDFT", ...input }, this.calendar);
  }

  // ---------- avisos de vencimento ----------
  /**
   * Emite no outbox os avisos de prazo IMPORTANTE: até 3 dias, até 48 h, no dia e vencido há no máximo 7 dias (vencidos antigos,
   * vindos da carga inicial, não inundam a caixa). Uma vez por prazo, faixa e data. Vale também para prazo ainda não confirmado.
   * O número do processo só vai para os comprovadamente públicos.
   */
  async emitDueAlerts(tenantId: string, publicProcesses: ReadonlySet<string>, now: Date = this.now()): Promise<number> {
    return withTenantTx(this.pool, tenantId, async (client) => {
      // Trava por escritório: duas instâncias não emitem o mesmo aviso ao mesmo tempo.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`deadline-due-alerts:${tenantId}`]);
      const rows = (await client.query<Row>(`SELECT ${COLS} FROM process_deadlines WHERE tenant_id=$1 AND status IN ('SUGGESTED','PENDING_REVIEW','CONFIRMED','CORRECTED') AND COALESCE(due_date, suggested_due_date) BETWEEN $2::date - 8 AND $2::date + 4`, [tenantId, now.toISOString().slice(0, 10)])).rows;
      let emitted = 0;
      for (const r of rows) {
        const dueDate = r.due_date ?? r.suggested_due_date;
        const alert = assessDeadlineAlert({ status: r.status, effectiveDueDate: dueDate, dueDateSource: r.due_date_source, calendarVersion: r.calendar_version, needsReview: false, needsReviewReason: null }, now, this.calendar.version);
        const eventType = alert.events[0];
        if (!eventType || (alert.daysUntilDue ?? 0) < -7) continue;
        const sent = await client.query(`SELECT 1 FROM outbox_events WHERE tenant_id=$1 AND event_type=$2 AND payload->>'deadlineId'=$3 AND payload->>'level'=$4 AND payload->>'dueDate'=$5 LIMIT 1`, [tenantId, eventType, r.id, alert.level, dueDate]);
        if (sent.rowCount) continue;
        const payload: DeadlineNotificationPayload = { deadlineId: r.id, level: alert.level, dueDate, processRef: publicProcesses.has(r.process_number) ? r.process_number : null, audienceUserIds: [] };
        await insertOutbox(client, { tenantId, eventType, payload });
        emitted += 1;
      }
      return emitted;
    });
  }

  // ---------- ingestão de candidatos (porta: recebe a comunicação já obtida; não consulta DJEN) ----------
  async ingest(actor: SystemActor | Human, publication: IngestInput): Promise<IngestResult> {
    const tenantId = actor.tenantId;
    return withTenantTx(this.pool, tenantId, async (client) => {
      const confidentiality = await this.confidentialityOf(client, tenantId, publication.processNumber);
      // Destinatário: a OAB e os polos vêm da publicação (só em memória) e são comparados com as identidades monitoradas do tenant.
      const { participants, ...pub } = publication;
      let resolved: { matched: boolean | null; declaredPole: Pole | null; poleConflict: boolean; matchedAdvocateIds: string[] } = { matched: null, declaredPole: null, poleConflict: false, matchedAdvocateIds: [] };
      if (participants && this.links) resolved = await this.links.resolveForPublication(client, tenantId, pub.processNumber, participants.advocates);
      const candidate = identifyDeadlineCandidate({
        ...pub,
        confidentiality: pub.confidentiality ?? confidentiality,
        ...(participants ? { recipientPoles: pub.recipientPoles ?? participants.recipientPoles } : {}),
        ...(participants ? { monitoredAdvocateMatched: pub.monitoredAdvocateMatched ?? resolved.matched, declaredPole: pub.declaredPole ?? resolved.declaredPole } : {}),
      });
      if (resolved.poleConflict) candidate.reviewReasons.push("VINCULOS_DIVERGENTES_PARA_O_PROCESSO");
      // Aviso recursal: janela potencial só quando o catálogo permite; fica no detalhe, nunca vira vencimento sugerido.
      const notices = candidate.notices.map((n) => {
        if (!n.windowAllowed || n.quantity === null) return n;
        const w = calculateDeadline({ tribunal: "TJDFT", regime: "CIVEL", channel: "DIARIO_ELETRONICO", availabilityDate: candidate.availabilityDate, quantity: n.quantity, unit: "DIAS_UTEIS" }, this.calendar);
        return { ...n, potentialWindow: { informative: true, validationStatus: w.validationStatus, dueDate: w.suggestedDueDate, alternatives: w.alternatives, warnings: w.warnings } };
      });
      if (candidate.status === "NO_DEADLINE_IDENTIFIED") return { persisted: false, id: null, created: false, action: "NOT_PERSISTED" };
      const calc = candidate.proposedCalculation
        ? calculateDeadline({ tribunal: "TJDFT", regime: "CIVEL", availabilityDate: candidate.availabilityDate, ...candidate.proposedCalculation }, this.calendar)
        : null;
      // Sigilo não verificado (RF09) nunca fica como sugestão "limpa": permanece pendente de conferência humana.
      const sigiloPendente = candidate.reviewReasons.includes("SIGILO_NAO_VERIFICADO");
      // SUGGESTED exige cálculo sem pendência, sigilo verificado E evidências consistentes de destinatário.
      const status: DeadlineReviewStatus = calc?.validationStatus === "SUGGESTED" && !sigiloPendente && candidate.recipient.class === "CONFIRMED" ? "SUGGESTED" : "PENDING_REVIEW";
      const ins = await client.query<Row>(
        `INSERT INTO process_deadlines (tenant_id, publication_ref, process_number, rule_id, origin, candidate_status, status, availability_date,
           communication_type, text_sha256, extractor_version, review_reasons, calc_validation_status, suggested_due_date, calc, calc_version, calendar_version,
           act_kind, recipient_class, recipient_evidence, rule_catalog_version, notices)
         VALUES ($1,$2,$3,$4,'EXTRACTED',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
         ON CONFLICT (tenant_id, publication_ref, process_number, rule_id) DO NOTHING
         RETURNING ${COLS}`,
        [tenantId, candidate.publicationRef, candidate.processNumber, candidate.ruleId, candidate.status, status, candidate.availabilityDate,
          (publication.communicationType ?? "").slice(0, 80) || null, candidate.textSha256, candidate.extractorVersion, candidate.reviewReasons,
          calc?.validationStatus ?? null, calc?.suggestedDueDate ?? null, calc ? JSON.stringify(calc) : null, calc ? CALC_VERSION : null, calc?.calendarVersion ?? null,
          candidate.act, candidate.recipient.class,
          // Só enums e ids (nunca nomes, OAB ou teor): permitem a RECLASSIFICAÇÃO explícita quando o polo é declarado depois da ingestão.
          JSON.stringify({ ...candidate.recipient.evidence, reasons: candidate.recipient.reasons, recipientPoles: [...new Set((pub.recipientPoles ?? participants?.recipientPoles ?? []).map(poleFromDjenCode).filter((p): p is Pole => p !== null))], matchedAdvocateIds: resolved.matchedAdvocateIds }), RULE_CATALOG_VERSION, notices.length ? JSON.stringify(notices) : null],
      );
      if (ins.rows[0]) {
        const row = ins.rows[0];
        await this.revision(client, tenantId, row.id, { action: "SUGGESTED", actor, fromStatus: null, toStatus: status, dueDate: row.suggested_due_date, previousDueDate: null, calc: row });
        await this.audit(client, actor, "deadline.candidate.created", row.id, { toStatus: status, candidateStatus: candidate.status, ruleId: candidate.ruleId, recipientClass: candidate.recipient.class });
        // ADR 017: avisa quem confirma prazos que há um prazo aguardando revisão. Mesmo commit da criação (outbox).
        // Payload mínimo: sem teor/partes/OAB; o número só vai quando o processo é comprovadamente público.
        const notice: DeadlineNotificationPayload = {
          deadlineId: row.id,
          level: null,
          dueDate: row.suggested_due_date,
          processRef: (pub.confidentiality ?? confidentiality) === "PUBLIC" ? row.process_number : null,
          audienceUserIds: [],
        };
        await insertOutbox(client, { tenantId, eventType: "deadline.review_required", payload: notice });
        if (candidate.expectation) {
          // Prazo condicionado: registra a EXPECTATIVA (o prazo ainda não começou). Nenhuma data é presumida.
          await client.query(
            `INSERT INTO deadline_expectations (tenant_id, deadline_id, process_number, condition_kind, expected_marco) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
            [tenantId, row.id, candidate.processNumber, candidate.expectation.conditionKind, candidate.expectation.expectedMarco],
          );
          await this.audit(client, actor, "deadline.expectation.registered", row.id, { conditionKind: candidate.expectation.conditionKind, expectedMarco: candidate.expectation.expectedMarco });
        }
        return { persisted: true, id: row.id, created: true, action: "CREATED" };
      }
      const existing = (await client.query<Row>(`SELECT ${COLS} FROM process_deadlines WHERE tenant_id=$1 AND publication_ref=$2 AND process_number=$3 AND rule_id=$4 FOR UPDATE`, [tenantId, candidate.publicationRef, candidate.processNumber, candidate.ruleId])).rows[0]!;
      const action = calc ? await this.applyRecalculation(client, actor, existing, calc) : "UNCHANGED";
      return { persisted: true, id: existing.id, created: false, action };
    });
  }

  /** Reavalia prazos não finalizados com o calendário/motor atuais (ex.: calendário republicado). Confirmados só ganham indicação de revisão. */
  async reevaluateAll(actor: SystemActor): Promise<{ examined: number; replaced: number; flagged: number; skipped: number }> {
    return withTenantTx(this.pool, actor.tenantId, async (client) => {
      const rows = (await client.query<Row>(`SELECT ${COLS} FROM process_deadlines WHERE tenant_id=$1 AND origin='EXTRACTED' AND status IN ('SUGGESTED','PENDING_REVIEW','CONFIRMED') AND calc IS NOT NULL ORDER BY created_at FOR UPDATE`, [actor.tenantId])).rows;
      let replaced = 0;
      let flagged = 0;
      let skipped = 0;
      for (const row of rows) {
        const calc = this.recalculate(row);
        if (!calc) {
          skipped += 1; // dado incompleto (sem data de disponibilização): não derruba a reavaliação das demais linhas
          continue;
        }
        const r = await this.applyRecalculation(client, actor, row, calc);
        if (r === "SUGGESTION_REPLACED") replaced += 1;
        if (r === "FLAGGED_FOR_REVIEW") flagged += 1;
      }
      return { examined: rows.length, replaced, flagged, skipped };
    });
  }

  /**
   * Recalcula a partir do que foi gravado. O cálculo guardado não registra canal nem regime: o extrator só produz
   * DIARIO_ELETRONICO/CIVEL (candidates.ts). Ao suportar outro canal, grave-o no cálculo antes de mudar aqui.
   * Sem cálculo ou sem data de disponibilização não há recálculo possível (null), nunca exceção por asserção.
   */
  private recalculate(row: Row): CalculationResult | null {
    if (!row.calc || !row.availability_date) return null;
    return calculateDeadline({ tribunal: "TJDFT", regime: "CIVEL", channel: "DIARIO_ELETRONICO", availabilityDate: row.availability_date, quantity: row.calc.quantity, unit: row.calc.unit }, this.calendar);
  }

  private async applyRecalculation(client: pg.PoolClient, actor: SystemActor | Human, row: Row, calc: CalculationResult): Promise<IngestResult["action"]> {
    if (row.calendar_version === calc.calendarVersion && row.calc_version === CALC_VERSION) return "UNCHANGED";
    const decision = decideAutomaticRecalculation(
      { status: row.status, suggestedDueDate: row.suggested_due_date, calendarVersion: row.calendar_version, dueDate: row.due_date },
      { suggestedDueDate: calc.suggestedDueDate, calendarVersion: calc.calendarVersion },
    );
    if (decision.action === "NOOP") return "UNCHANGED";
    if (decision.action === "REPLACE_SUGGESTION") {
      // Recálculo NUNCA promove: só mantém SUGGESTED o que já era SUGGESTED (destinatário confirmado e sigilo verificado);
      // PENDING_REVIEW continua pendente (a máquina de estados do banco também proíbe PENDING_REVIEW -> SUGGESTED).
      const recipientOk = row.recipient_class === null || row.recipient_class === "CONFIRMED";
      const sigiloPendente = row.review_reasons.includes("SIGILO_NAO_VERIFICADO");
      const status: DeadlineReviewStatus = row.status === "SUGGESTED" && calc.validationStatus === "SUGGESTED" && recipientOk && !sigiloPendente ? "SUGGESTED" : "PENDING_REVIEW";
      await client.query(
        `UPDATE process_deadlines SET status=$2, calc_validation_status=$3, suggested_due_date=$4, calc=$5, calc_version=$6, calendar_version=$7
         WHERE id=$1 AND tenant_id=$8`,
        [row.id, status, calc.validationStatus, calc.suggestedDueDate, JSON.stringify(calc), CALC_VERSION, calc.calendarVersion, actor.tenantId],
      );
      await this.revision(client, actor.tenantId, row.id, { action: "RECALCULATED", actor, fromStatus: row.status, toStatus: status, dueDate: calc.suggestedDueDate, previousDueDate: row.suggested_due_date, calc: { calc_version: CALC_VERSION, calendar_version: calc.calendarVersion } });
      await this.audit(client, actor, "deadline.recalculated", row.id, { fromStatus: row.status, toStatus: status, calendarVersion: calc.calendarVersion });
      return "SUGGESTION_REPLACED";
    }
    // Prazo confirmado/corrigido: NÃO altera o vencimento adotado, só sinaliza e registra o novo resultado do sistema.
    if (row.needs_review && row.needs_review_reason === decision.reason) return "UNCHANGED";
    await client.query(`UPDATE process_deadlines SET needs_review=true, needs_review_reason=$2 WHERE id=$1 AND tenant_id=$3`, [row.id, decision.reason, actor.tenantId]);
    await this.revision(client, actor.tenantId, row.id, { action: "FLAGGED_FOR_REVIEW", actor, fromStatus: row.status, toStatus: row.status, dueDate: calc.suggestedDueDate, previousDueDate: row.due_date, justification: decision.reason, calc: { calc_version: CALC_VERSION, calendar_version: calc.calendarVersion } });
    await this.audit(client, actor, "deadline.flagged_for_review", row.id, { status: row.status, reason: decision.reason, calendarVersion: calc.calendarVersion });
    return "FLAGGED_FOR_REVIEW";
  }

  // ---------- leitura ----------
  async list(principal: Principal, q: ListQuery) {
    const where: string[] = ["tenant_id = $1"];
    const params: unknown[] = [principal.tenantId];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (q.status?.length) add("status = ANY(?)", q.status);
    if (q.candidato) add("candidate_status = ?", q.candidato);
    if (q.de) add("COALESCE(due_date, suggested_due_date) >= ?::date", q.de);
    if (q.ate) add("COALESCE(due_date, suggested_due_date) <= ?::date", q.ate);
    if (q.processo) add("process_number = ?", q.processo);
    if (q.revisao) add("needs_review = ?", q.revisao === "true");
    params.push(q.limite, (q.pagina - 1) * q.limite);
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const rows = (await client.query<Row>(`SELECT ${COLS} FROM process_deadlines WHERE ${where.join(" AND ")} ORDER BY COALESCE(due_date, suggested_due_date) NULLS LAST, created_at, id LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
      const now = this.now();
      return { itens: rows.map((r) => toView(r, this.calendar.version, now)), pagina: q.pagina, limite: q.limite };
    });
  }

  async alerts(principal: Principal) {
    const now = this.now();
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const rows = (await client.query<Row>(`SELECT ${COLS} FROM process_deadlines WHERE tenant_id=$1 AND status IN ('SUGGESTED','PENDING_REVIEW','CONFIRMED','CORRECTED') ORDER BY COALESCE(due_date, suggested_due_date) NULLS LAST LIMIT 500`, [principal.tenantId])).rows;
      return { geradoEm: now.toISOString(), versaoCalendario: this.calendar.version, itens: rows.map((r) => toView(r, this.calendar.version, now)).filter((v) => v.alerta.level !== "NORMAL" || v.alerta.flags.length > 0) };
    });
  }

  async detail(principal: Principal, id: string) {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const row = (await client.query<Row>(`SELECT ${COLS} FROM process_deadlines WHERE id=$1 AND tenant_id=$2`, [id, principal.tenantId])).rows[0];
      if (!row) throw this.notFound();
      const revs = (await client.query(`SELECT revision_no, action, actor_kind, actor_user_id, from_status, to_status, due_date::text AS due_date, previous_due_date::text AS previous_due_date, justification, calc_version, calendar_version, created_at FROM process_deadline_revisions WHERE deadline_id=$1 AND tenant_id=$2 ORDER BY revision_no`, [id, principal.tenantId])).rows;
      const e = (await client.query<{ condition_kind: string; expected_marco: string; status: string; marco_event_kind: string | null; condition_status: string }>(`SELECT condition_kind, expected_marco, status, marco_event_kind, condition_status FROM deadline_expectations WHERE deadline_id=$1 AND tenant_id=$2`, [id, principal.tenantId])).rows[0];
      const expectativa = e ? { condicao: { tipo: e.condition_kind, estado: e.condition_status, iniciaContagem: false }, marco: { esperado: e.expected_marco, tipoDoEvento: e.marco_event_kind, estado: e.status }, prazoIniciado: false, aviso: "A condição (ex.: cálculo apresentado ou juntado) NÃO inicia a contagem. O prazo só conta do marco esperado (ex.: a intimação posterior realizada), com data e evidência próprias e confirmação humana." } : null;
      return { prazo: toView(row, this.calendar.version, this.now(), true), revisoes: revs, expectativa };
    });
  }

  /**
   * RECLASSIFICAÇÃO EXPLÍCITA do destinatário (D-027). Quando o polo é declarado ou corrigido DEPOIS da publicação ter sido ingerida,
   * a classe guardada fica defasada. Esta operação, disparada por pessoa com `representation:manage`, reavalia SÓ a classe do
   * destinatário a partir da evidência guardada (polos e ids, sem nomes/OAB) e dos vínculos atuais. Garantias:
   *  - NUNCA promove o status (PENDING_REVIEW continua pendente; a máquina de estados do banco também proíbe a promoção);
   *  - só REBAIXA: um prazo SUGGESTED cuja classe deixa de ser CONFIRMED volta para PENDING_REVIEW;
   *  - nunca confirma prazo, nunca mexe em prazo já decidido por pessoa (CONFIRMED/CORRECTED/DISMISSED/CANCELLED);
   *  - sem evidência guardada suficiente, não adivinha: informa e não altera;
   *  - auditoria sem número completo de processo e sem OAB.
   */
  async reclassifyRecipients(principal: Principal, processNumber: string): Promise<{ examinados: number; alterados: number; rebaixados: number; semEvidencia: number }> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const tr = await client.query<{ sigilo_level: number | null }>(`SELECT sigilo_level FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`, [principal.tenantId, processNumber]);
      const level = tr.rows[0]?.sigilo_level;
      if (level !== undefined && level !== null && level > 0) throw new ForbiddenException({ code: "SIGILO_RESTRICTED", message: "Processo sob segredo de justiça: reclassificação não permitida (RF09)." });
      const rows = (await client.query<Row>(`SELECT ${COLS} FROM process_deadlines WHERE tenant_id=$1 AND process_number=$2 AND origin='EXTRACTED' AND status IN ('SUGGESTED','PENDING_REVIEW') ORDER BY created_at FOR UPDATE`, [principal.tenantId, processNumber])).rows;
      let alterados = 0;
      let rebaixados = 0;
      let semEvidencia = 0;
      for (const row of rows) {
        const ev = row.recipient_evidence as { recipientPoles?: Pole[]; matchedAdvocateIds?: string[]; textAddressee?: "ATIVO" | "PASSIVO" | "COMUM" | "DESCONHECIDO"; reasons?: string[] } | null;
        if (!ev || !Array.isArray(ev.recipientPoles) || !Array.isArray(ev.matchedAdvocateIds) || ev.matchedAdvocateIds.length === 0 || !ev.textAddressee) { semEvidencia += 1; continue; }
        const active = (await client.query<{ id: string }>(`SELECT id FROM monitored_advocates WHERE tenant_id=$1 AND status='ACTIVE' AND id = ANY($2::uuid[])`, [principal.tenantId, ev.matchedAdvocateIds])).rows.map((r) => r.id);
        const poles = active.length
          ? [...new Set((await client.query<{ pole: Pole }>(`SELECT pole FROM process_representations WHERE tenant_id=$1 AND process_number=$2 AND status='ACTIVE' AND advocate_id = ANY($3::uuid[])`, [principal.tenantId, processNumber, active])).rows.map((r) => r.pole))]
          : [];
        const assessment = assessRecipient({ identityMatched: active.length > 0, recipientPoles: ev.recipientPoles, textAddressee: ev.textAddressee, declaredPole: poles.length === 1 ? poles[0]! : null });
        const reasons = [...assessment.reasons, ...(poles.length > 1 ? ["VINCULOS_DIVERGENTES_PARA_O_PROCESSO"] : [])];
        const cls = poles.length > 1 ? "CONFLICTING" : assessment.class;
        if (cls === row.recipient_class && JSON.stringify(reasons) === JSON.stringify(ev.reasons ?? [])) continue;
        const demote = row.status === "SUGGESTED" && cls !== "CONFIRMED";
        const nextStatus: DeadlineReviewStatus = demote ? "PENDING_REVIEW" : row.status;
        const kept = row.review_reasons.filter((r) => !r.startsWith("DESTINATARIO") && r !== "VINCULOS_DIVERGENTES_PARA_O_PROCESSO");
        const nextReasons = [...new Set([...kept, ...(cls !== "CONFIRMED" ? ["DESTINATARIO_NAO_CONFIRMADO", `DESTINATARIO:${cls}`] : []), ...(poles.length > 1 ? ["VINCULOS_DIVERGENTES_PARA_O_PROCESSO"] : [])])];
        await client.query(
          `UPDATE process_deadlines SET recipient_class=$3, status=$4, review_reasons=$5, recipient_evidence=$6 WHERE id=$1 AND tenant_id=$2`,
          [row.id, principal.tenantId, cls, nextStatus, nextReasons, JSON.stringify({ ...ev, ...assessment.evidence, reasons, reclassifiedAt: this.now().toISOString() })],
        );
        await this.audit(client, principal, "deadline.recipient.reclassified", row.id, { de: row.recipient_class, para: cls, statusDe: row.status, statusPara: nextStatus });
        alterados += 1;
        if (demote) rebaixados += 1;
      }
      return { examinados: rows.length, alterados, rebaixados, semEvidencia };
    });
  }

  // ---------- ações humanas ----------
  async confirm(principal: Principal, id: string, basis: string | undefined) {
    return this.mutate(principal, id, async (client, row) => {
      if (row.status !== "SUGGESTED" && row.status !== "PENDING_REVIEW") throw this.conflict("ALREADY_DECIDED", `Prazo em estado ${row.status} não pode ser confirmado.`);
      const verdict = canConfirmSystemCalculation(row.calc ? { validationStatus: row.calc_validation_status!, suggestedDueDate: row.suggested_due_date } : null);
      if (!verdict.ok) {
        throw this.conflict("CALC_NOT_VALIDATED", "O cálculo do sistema não está validado (calendário não comprovado, regra fora do escopo ou revisão pendente). Use a correção para registrar o vencimento manualmente, com justificativa.", { motivo: verdict.reason });
      }
      if (row.needs_review) throw this.conflict("REVIEW_REQUIRED", "O prazo exige revisão antes da confirmação.");
      // Sigilo não verificado (RF09): falha fechada. O cálculo do sistema não pode ser confirmado enquanto o sigilo não for verificado.
      if (row.review_reasons.includes("SIGILO_NAO_VERIFICADO")) {
        throw this.conflict("SIGILO_NOT_VERIFIED", "O sigilo do processo não foi verificado: o cálculo do sistema não pode ser confirmado (RF09). Verifique o sigilo ou registre a decisão manualmente com justificativa.");
      }
      // Calendário atualizado desde o cálculo: recalcula antes de confirmar; se mudou, o advogado precisa ver o novo resultado.
      if (row.calendar_version !== this.calendar.version || row.calc_version !== CALC_VERSION) {
        const fresh = this.recalculate(row);
        if (!fresh) throw this.conflict("CALC_NOT_VALIDATED", "O prazo não tem dados suficientes para recalcular (data de disponibilização ausente). Use a correção para registrar o vencimento manualmente, com justificativa.");
        if (fresh.suggestedDueDate !== row.suggested_due_date || fresh.validationStatus !== "SUGGESTED") {
          throw this.conflict("CALCULATION_STALE", "O calendário foi atualizado e o vencimento sugerido mudou; releia o prazo antes de confirmar.", { novoVencimentoSugerido: fresh.suggestedDueDate });
        }
      }
      assertReviewTransition(row.status, "CONFIRMED");
      const text = basis ?? "Cálculo do sistema conferido pelo advogado.";
      await client.query(`UPDATE process_deadlines SET status='CONFIRMED', due_date=suggested_due_date, due_date_source='SYSTEM_CALCULATED', decided_by=$2, decided_at=now(), decision_basis=$3 WHERE id=$1 AND tenant_id=$4`, [id, principal.userId, text, principal.tenantId]);
      await this.revision(client, principal.tenantId, id, { action: "CONFIRMED", actor: principal, fromStatus: row.status, toStatus: "CONFIRMED", dueDate: row.suggested_due_date, previousDueDate: row.suggested_due_date, justification: text, calc: row });
      await this.audit(client, principal, "deadline.confirmed", id, { fromStatus: row.status, toStatus: "CONFIRMED", dueDateSource: "SYSTEM_CALCULATED", calcVersion: row.calc_version, calendarVersion: row.calendar_version });
    });
  }

  async correct(principal: Principal, id: string, dueDate: string, justification: string) {
    return this.mutate(principal, id, async (client, row) => {
      if (row.status === "DISMISSED" || row.status === "CANCELLED") throw this.conflict("ALREADY_DECIDED", `Prazo em estado ${row.status} não pode ser corrigido.`);
      if (row.availability_date && dueDate < row.availability_date) throw new UnprocessableEntityException({ code: "VALIDATION_ERROR", message: "O vencimento não pode ser anterior à disponibilização." });
      assertReviewTransition(row.status, "CORRECTED");
      const previous = row.due_date ?? row.suggested_due_date;
      const prevDecidedAt = row.decided_at;
      await client.query(`UPDATE process_deadlines SET status='CORRECTED', due_date=$2, due_date_source='HUMAN_MANUAL', decided_by=$3, decided_at=GREATEST(now(), COALESCE($5::timestamptz, now()) + interval '1 microsecond'), decision_basis=$4, needs_review=false, needs_review_reason=NULL WHERE id=$1 AND tenant_id=$6`, [id, dueDate, principal.userId, justification, prevDecidedAt, principal.tenantId]);
      await this.revision(client, principal.tenantId, id, { action: "CORRECTED", actor: principal, fromStatus: row.status, toStatus: "CORRECTED", dueDate, previousDueDate: previous, justification, calc: row });
      await this.audit(client, principal, "deadline.corrected", id, { fromStatus: row.status, toStatus: "CORRECTED", dueDateSource: "HUMAN_MANUAL" });
      return { avisos: this.manualDateWarnings(dueDate) };
    });
  }

  async dismiss(principal: Principal, id: string, justification: string) {
    return this.mutate(principal, id, async (client, row) => {
      assertReviewTransition(row.status, "DISMISSED");
      await client.query(`UPDATE process_deadlines SET status='DISMISSED', decided_by=$2, decided_at=now(), decision_basis=$3, needs_review=false, needs_review_reason=NULL WHERE id=$1 AND tenant_id=$4`, [id, principal.userId, justification, principal.tenantId]);
      await this.revision(client, principal.tenantId, id, { action: "DISMISSED", actor: principal, fromStatus: row.status, toStatus: "DISMISSED", dueDate: null, previousDueDate: row.suggested_due_date, justification, calc: row });
      await this.audit(client, principal, "deadline.dismissed", id, { fromStatus: row.status, toStatus: "DISMISSED" });
    });
  }

  /** Registro manual de vencimento (sem candidato prévio): origem HUMAN, fundamento obrigatório, nunca "validado pelo sistema". */
  async registerManual(principal: Principal, input: { numeroProcesso: string; vencimento: string; justificativa: string; publicacaoRef?: string; disponibilizacao?: string }) {
    // Falha fechada (RF09): a negação é auditada em transação própria, pois a de registro não chega a existir.
    const restricted = await withTenantTx(this.pool, principal.tenantId, (client) => this.confidentialityOf(client, principal.tenantId, input.numeroProcesso).then((c) => c === "RESTRICTED"));
    if (restricted) {
      await withTenantTx(this.pool, principal.tenantId, (client) => insertAudit(client, { tenantId: principal.tenantId, actorUserId: principal.userId, action: "deadline.manual.denied_sigilo", entity: "process_deadline", result: "DENIED", origin: "api", metadata: {} }));
      throw new ForbiddenException({ code: "SIGILO_RESTRICTED", message: "Processo sob segredo de justiça: não há autorização por processo neste módulo (RF09)." });
    }
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      if (input.disponibilizacao && input.vencimento < input.disponibilizacao) throw new UnprocessableEntityException({ code: "VALIDATION_ERROR", message: "O vencimento não pode ser anterior à disponibilização." });
      const ref = input.publicacaoRef ?? `manual:${randomUUID()}`;
      const ins = await client.query<Row>(
        `INSERT INTO process_deadlines (tenant_id, publication_ref, process_number, rule_id, origin, status, availability_date, due_date, due_date_source, decided_by, decided_at, decision_basis)
         VALUES ($1,$2,$3,'MANUAL','HUMAN_MANUAL','CORRECTED',$4,$5,'HUMAN_MANUAL',$6,now(),$7)
         ON CONFLICT (tenant_id, publication_ref, process_number, rule_id) DO NOTHING RETURNING ${COLS}`,
        [principal.tenantId, ref, input.numeroProcesso, input.disponibilizacao ?? null, input.vencimento, principal.userId, input.justificativa],
      );
      const row = ins.rows[0];
      if (!row) throw this.conflict("ALREADY_EXISTS", "Já existe registro manual para esta publicação e processo; use a correção.");
      await this.revision(client, principal.tenantId, row.id, { action: "MANUAL_REGISTERED", actor: principal, fromStatus: null, toStatus: "CORRECTED", dueDate: input.vencimento, previousDueDate: null, justification: input.justificativa, calc: row });
      await this.audit(client, principal, "deadline.manual_registered", row.id, { toStatus: "CORRECTED", dueDateSource: "HUMAN_MANUAL" });
      return { prazo: toView(row, this.calendar.version, this.now()), avisos: this.manualDateWarnings(input.vencimento) };
    });
  }

  // ---------- auxiliares ----------
  private manualDateWarnings(dueDate: string): string[] {
    const out = ["Vencimento informado manualmente pelo advogado: não é um cálculo validado pelo sistema."];
    try {
      const f = this.calendar.dayFacts(dueDate, "CLOSED");
      if (f.noExpediente) out.push("A data informada não é dia de expediente no calendário forense considerado.");
      if (f.unverifiedEventIds.length > 0) out.push("A data tem efeito de calendário não comprovado.");
    } catch {
      out.push("Sem calendário forense validado para o ano da data informada.");
    }
    return out;
  }

  private async confidentialityOf(client: pg.PoolClient, tenantId: string, processNumber: string): Promise<Confidentiality> {
    const r = await client.query<{ sigilo_level: number | null }>(`SELECT sigilo_level FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`, [tenantId, processNumber]);
    const level = r.rows[0]?.sigilo_level;
    if (level === undefined || level === null) return "UNKNOWN";
    return level === 0 ? "PUBLIC" : "RESTRICTED";
  }

  private async mutate(principal: Principal, id: string, fn: (client: pg.PoolClient, row: Row) => Promise<object | void>): Promise<{ prazo: ReturnType<typeof toView> } & Record<string, unknown>> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const row = (await client.query<Row>(`SELECT ${COLS} FROM process_deadlines WHERE id=$1 AND tenant_id=$2 FOR UPDATE`, [id, principal.tenantId])).rows[0];
      if (!row) throw this.notFound();
      try {
        const extra = await fn(client, row);
        const fresh = (await client.query<Row>(`SELECT ${COLS} FROM process_deadlines WHERE id=$1 AND tenant_id=$2`, [id, principal.tenantId])).rows[0]!;
        return { prazo: toView(fresh, this.calendar.version, this.now()), ...(extra ?? {}) };
      } catch (err) {
        if (err instanceof DomainError) throw this.conflict(err.code, err.message);
        throw err;
      }
    });
  }

  private async revision(
    client: pg.PoolClient,
    tenantId: string,
    deadlineId: string,
    r: { action: string; actor: SystemActor | Human; fromStatus: string | null; toStatus: string; dueDate: string | null; previousDueDate: string | null; justification?: string; calc: { calc_version?: string | null; calendar_version?: string | null } },
  ): Promise<void> {
    const human = isSystem(r.actor) ? null : r.actor;
    await client.query(
      `INSERT INTO process_deadline_revisions (tenant_id, deadline_id, revision_no, action, actor_kind, actor_user_id, from_status, to_status, due_date, previous_due_date, justification, calc_version, calendar_version)
       VALUES ($1,$2,(SELECT COALESCE(MAX(revision_no),0)+1 FROM process_deadline_revisions WHERE deadline_id=$2),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [tenantId, deadlineId, r.action, human ? "HUMAN" : "SYSTEM", human?.userId ?? null, r.fromStatus, r.toStatus, r.dueDate, r.previousDueDate, r.justification ?? null, r.calc.calc_version ?? null, r.calc.calendar_version ?? null],
    );
  }

  private async audit(client: pg.PoolClient, actor: SystemActor | Human, action: string, id: string, metadata: Record<string, unknown>): Promise<void> {
    const human = isSystem(actor) ? null : actor;
    await insertAudit(client, { tenantId: actor.tenantId, actorUserId: human?.userId ?? null, action, entity: "process_deadline", entityId: id, result: "SUCCESS", origin: human ? "api" : "system", metadata });
  }

  private notFound(): NotFoundException {
    return new NotFoundException({ code: "NOT_FOUND", message: "Prazo não encontrado." });
  }

  private conflict(code: string, message: string, extra: Record<string, unknown> = {}): HttpException {
    return new ConflictException({ code, message, ...extra });
  }
}

