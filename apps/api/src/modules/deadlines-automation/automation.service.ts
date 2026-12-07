import { ConflictException, HttpException, Inject, Injectable, OnModuleDestroy } from "@nestjs/common";
import { structuredLog } from "@juridico-ia/observability";
import type { Principal } from "@juridico-ia/security";
import type pg from "pg";
import { withTenantTx } from "../../database/pool";
import { normalizeOab, normalizeUf } from "../deadlines/advocate-identity";
import type { DeadlinesService } from "../deadlines/deadlines.service";
import type { AdvocateLinksService } from "../deadlines/links.service";
import { DatajudClient, type DatajudResult } from "../legal-integrations/datajud.client";
import { classifyDatajudResult, decideSnapshot } from "../legal-integrations/collection/collection-policy";
import type { SnapshotQuality } from "../legal-integrations/collection/collection.types";
import { DjenClient } from "../legal-integrations/djen.client";
import { insertAudit } from "../platform/audit/audit.repository";
import type { AutomationRuntimeConfig } from "./automation.config";
import { runAutomation, type RunnerProgress } from "./automation.runner";

type RunRow = {
  id: string; status: "RUNNING" | "COMPLETED" | "PARTIAL" | "FAILED" | "INTERRUPTED"; stage: "DISCOVERY" | "ANALYSIS" | "DONE";
  processes_found: number; processes_done: number; publications_read: number; deadlines_created: number; not_persisted: number;
  sigilo_unverified: number; failure_code: string | null; started_at: Date; updated_at: Date; finished_at: Date | null;
};
const COLS = `id, status, stage, processes_found, processes_done, publications_read, deadlines_created, not_persisted, sigilo_unverified, failure_code, started_at, updated_at, finished_at`;

/** Andamento da execução: só contadores e estado (nunca OAB, número de processo, nome ou teor). */
export const toRunView = (r: RunRow) => ({
  id: r.id,
  status: r.status,
  etapa: r.stage,
  processosEncontrados: r.processes_found,
  processosAnalisados: r.processes_done,
  publicacoesLidas: r.publications_read,
  prazosCriados: r.deadlines_created,
  semIndicioDePrazo: r.not_persisted,
  sigiloNaoVerificado: r.sigilo_unverified,
  codigoDaFalha: r.failure_code,
  iniciadoEm: r.started_at.toISOString(),
  atualizadoEm: r.updated_at.toISOString(),
  finalizadoEm: r.finished_at?.toISOString() ?? null,
  aviso: "Sugestões informativas e pendentes de revisão: nenhum prazo é confirmado automaticamente.",
});
export type AutomationRunView = ReturnType<typeof toRunView>;

@Injectable()
export class DeadlinesAutomationService implements OnModuleDestroy {
  /** Execuções vivas neste processo. A OAB só existe dentro do fechamento de cada uma. */
  private readonly active = new Map<string, Promise<void>>();

  constructor(
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject("DEADLINE_LINKS_SERVICE") private readonly links: AdvocateLinksService,
    @Inject("DEADLINES_SERVICE") private readonly deadlines: DeadlinesService,
    @Inject(DjenClient) private readonly djen: DjenClient,
    @Inject(DatajudClient) private readonly datajud: DatajudClient,
    @Inject("AUTOMATION_RUNTIME") private readonly config: AutomationRuntimeConfig,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.idle();
  }

  /** Aguarda as execuções em curso (encerramento ordenado e testes). */
  async idle(): Promise<void> {
    await Promise.allSettled([...this.active.values()]);
  }

  async start(principal: Principal, input: { uf: string; numeroOab: string }): Promise<AutomationRunView> {
    const uf = normalizeUf(input.uf);
    const oab = normalizeOab(input.numeroOab);
    if (!uf || !oab) throw new ConflictException({ code: "VALIDATION_ERROR", message: "UF ou OAB inválida." });
    if (this.active.size > 0) throw new ConflictException({ code: "AUTOMATION_BUSY", message: "Há uma consulta automática em andamento; aguarde a conclusão." });

    // Cadastro do advogado monitorado (identidade por HMAC). Já cadastrado não é erro: o fluxo segue e a ingestão é idempotente.
    try {
      await this.links.declareAdvocate(principal, { uf, numeroOab: oab });
    } catch (err) {
      const code = err instanceof HttpException ? (err.getResponse() as { code?: string }).code : undefined;
      if (code !== "ALREADY_EXISTS") throw err;
    }

    const row = await withTenantTx(this.pool, principal.tenantId, async (client) => {
      // Execução "RUNNING" sem processo vivo (API reiniciada) fica INTERRUPTED e libera o escritório.
      await client.query(`UPDATE deadline_automation_runs SET status='INTERRUPTED', finished_at=now(), updated_at=now() WHERE tenant_id=$1 AND status='RUNNING'`, [principal.tenantId]);
      try {
        const ins = await client.query<RunRow>(`INSERT INTO deadline_automation_runs (tenant_id, requested_by, uf) VALUES ($1,$2,$3) RETURNING ${COLS}`, [principal.tenantId, principal.userId, uf]);
        const created = ins.rows[0]!;
        await insertAudit(client, { tenantId: principal.tenantId, actorUserId: principal.userId, action: "deadline.automation.started", entity: "deadline_automation_run", entityId: created.id, result: "SUCCESS", origin: "api", metadata: { uf } });
        return created;
      } catch (err) {
        if ((err as { code?: string }).code === "23505") throw new ConflictException({ code: "AUTOMATION_RUNNING", message: "Já existe uma consulta automática em andamento neste escritório." });
        throw err;
      }
    });

    const task = this.execute(principal, row.id, uf, oab).finally(() => this.active.delete(row.id));
    this.active.set(row.id, task);
    return toRunView(row);
  }

  async list(principal: Principal): Promise<{ itens: AutomationRunView[] }> {
    return withTenantTx(this.pool, principal.tenantId, async (client) => {
      const live = [...this.active.keys()];
      // Sem processo vivo, uma execução marcada RUNNING foi interrompida (reinício da API).
      await client.query(`UPDATE deadline_automation_runs SET status='INTERRUPTED', finished_at=now(), updated_at=now() WHERE tenant_id=$1 AND status='RUNNING' AND NOT (id = ANY($2::uuid[]))`, [principal.tenantId, live]);
      const r = await client.query<RunRow>(`SELECT ${COLS} FROM deadline_automation_runs WHERE tenant_id=$1 ORDER BY started_at DESC LIMIT 5`, [principal.tenantId]);
      return { itens: r.rows.map(toRunView) };
    });
  }

  /**
   * Guarda o resultado do DataJud que a execução JÁ consultou (D-041), com as mesmas regras da Coleta Processual:
   * redação RF09 de registro sigiloso (`classifyDatajudResult`) e nunca piorar um resultado conclusivo (`decideSnapshot`).
   * Resposta incompleta ou falha não grava nada (o sigilo segue não verificado).
   */
  private async rememberDatajud(tenantId: string, processNumber: string, result: DatajudResult, lastPublication: string): Promise<void> {
    const outcome = classifyDatajudResult(result);
    if (outcome.status === "INCOMPLETE" || outcome.status === "FAILED_PERMANENT") return;
    await withTenantTx(this.pool, tenantId, async (client) => {
      const prev = (
        await client.query<{ quality: SnapshotQuality; movement_count: number; source_updated_at: string | null }>(
          `SELECT datajud_quality AS quality, movement_count, source_updated_at FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`,
          [tenantId, processNumber],
        )
      ).rows[0];
      const decision = decideSnapshot(prev ? { quality: prev.quality, movementCount: prev.movement_count, sourceUpdatedAt: prev.source_updated_at } : null, outcome);
      await client.query(`SELECT app_private.remember_datajud_result($1, $2, $3::jsonb, $4, $5::date)`, [
        processNumber,
        decision.action,
        outcome.candidate ? JSON.stringify(outcome.candidate) : null,
        outcome.status === "CONCLUSIVE_NOT_FOUND",
        /^\d{4}-\d{2}-\d{2}/.test(lastPublication) ? lastPublication.slice(0, 10) : null,
      ]);
    });
  }

  private async execute(principal: Principal, runId: string, uf: string, oab: string): Promise<void> {
    const tenantId = principal.tenantId;
    const system = { kind: "system" as const, tenantId };
    const save = (p: RunnerProgress) =>
      withTenantTx(this.pool, tenantId, (c) =>
        c.query(
          `UPDATE deadline_automation_runs SET stage=$3, processes_found=$4, processes_done=$5, publications_read=$6, deadlines_created=$7, not_persisted=$8, sigilo_unverified=$9, updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='RUNNING'`,
          [runId, tenantId, p.stage, p.processesFound, p.processesDone, p.publicationsRead, p.deadlinesCreated, p.notPersisted, p.sigiloUnverified],
        ),
      ).then(() => undefined);
    let status: "COMPLETED" | "PARTIAL" | "FAILED" = "FAILED";
    let failureCode: string | null = "INTERNAL_ERROR";
    let progress: RunnerProgress | null = null;
    try {
      const out = await runAutomation({ uf, oab }, {
        djen: this.djen,
        datajud: this.datajud,
        ingest: (input) => this.deadlines.ingest(system, input),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        now: () => new Date(),
        limits: { maxProcesses: this.config.maxProcesses, windowDays: this.config.windowDays, maxWindows: this.config.maxWindows, datajudIntervalMs: this.config.datajudIntervalMs, djenPauseMs: this.config.djenPauseMs },
        onProgress: save,
        remember: (numero, result, lastPublication) => this.rememberDatajud(tenantId, numero, result, lastPublication),
      });
      status = out.status;
      failureCode = out.failureCode;
      progress = out.progress;
      // Execução sem sucesso pleno (ex.: DJEN/relay fora do ar) fica observável no log; só identificador, estado e código.
      if (status !== "COMPLETED") structuredLog("warn", "deadline_automation.unsuccessful", { runId, status, failureCode });
    } catch {
      // Nenhum detalhe do erro é registrado: ele poderia carregar dados da consulta. O código genérico basta para o suporte.
      structuredLog("error", "deadline_automation.failed", { runId });
    }
    try {
      await withTenantTx(this.pool, tenantId, async (c) => {
        await c.query(`UPDATE deadline_automation_runs SET status=$3, stage='DONE', failure_code=$4, finished_at=now(), updated_at=now() WHERE id=$1 AND tenant_id=$2 AND status='RUNNING'`, [runId, tenantId, status, failureCode]);
        await insertAudit(c, {
          tenantId, actorUserId: principal.userId, action: "deadline.automation.finished", entity: "deadline_automation_run", entityId: runId, result: status === "FAILED" ? "FAILURE" : "SUCCESS", origin: "worker",
          metadata: { status, processos: progress?.processesDone ?? 0, prazosCriados: progress?.deadlinesCreated ?? 0 },
        });
      });
    } catch {
      structuredLog("error", "deadline_automation.finish_failed", { runId });
    }
  }
}
