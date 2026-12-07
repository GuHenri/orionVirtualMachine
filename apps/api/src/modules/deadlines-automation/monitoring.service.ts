import { ForbiddenException, HttpException, Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import type { Confidentiality } from "@juridico-ia/domain";
import { structuredLog } from "@juridico-ia/observability";
import type { Principal } from "@juridico-ia/security";
import type pg from "pg";
import { withTenantTx } from "../../database/pool";
import { confidentialityFromLevels, toIngestInput } from "./automation.runner";
import { normalizeOab, normalizeUf } from "../deadlines/advocate-identity";
import type { DeadlinesService } from "../deadlines/deadlines.service";
import type { AdvocateLinksService } from "../deadlines/links.service";
import { DatajudClient } from "../legal-integrations/datajud.client";
import { DjenClient, type DjenCommunication } from "../legal-integrations/djen.client";
import type { PublicationNotificationPayload } from "../notifications/notification-events";
import { insertAudit } from "../platform/audit/audit.repository";
import { insertOutbox } from "../platform/outbox/outbox.repository";
import type { AuthService } from "../platform/auth/auth.service";
import type { MonitoringRuntimeConfig } from "./monitoring.config";
import { djenWindow, isDue, mergeConfidentiality } from "./monitoring.core";

type TenantRow = { tenant_id: string; enabled_by: string; identity_id: string; djen_last_run_at: Date | null; djen_last_ok_at: Date | null };
type StateRow = TenantRow & {
  enabled: boolean; datajud_last_run_at: Date | null; djen_status: string | null; datajud_status: string | null;
};

const MIN = 60_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Monitoramento contínuo de processos: DJEN a cada poucos minutos e DataJud a cada algumas horas, com gatilho DJEN → DataJud.
 * Reaproveita sem alterar os clientes DJEN/DataJud, o `ingest` de prazos e a cifra da OAB do cadastro.
 *
 * - Relógio no BANCO: a última tentativa de cada fonte é gravada. O laço (e a abertura do site) só compara com a hora atual; se o
 *   sistema ficou desligado, a primeira conferência já encontra tudo vencido e a janela do DJEN cobre o período parado.
 * - Sem duplicação: cada consulta é RESERVADA por UPDATE condicional (vale entre instâncias); `ingest` é idempotente por publicação e
 *   o aviso tem chave única (escritório, usuário, publicação). Uma consulta por vez por fonte neste processo, com espaço entre as do DataJud.
 * - Publicação nova → aviso gravado NA HORA; o pedido de atualização antecipada do processo no DataJud só marca prioridade e o ciclo
 *   do DataJud cuida disso depois, de forma assíncrona (nunca atrasa o aviso).
 * - A OAB é aberta em memória a cada rodada, por conta com monitoramento LIGADO (pelo titular ou, com `autoEnable`, na primeira vez em
 *   que a conta abre o sistema). Nunca é gravada, devolvida ou registrada em log.
 */
@Injectable()
export class ProcessMonitoringService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private djenRunning: Promise<void> | null = null;
  private datajudRunning: Promise<void> | null = null;
  private alertsRunning: Promise<void> | null = null;
  private lastDatajudCallAt = 0;
  private datajudBackoffUntil = 0;

  constructor(
    @Inject("PG_POOL") private readonly pool: pg.Pool,
    @Inject("AUTH_SERVICE") private readonly auth: AuthService,
    @Inject("DEADLINE_LINKS_SERVICE") private readonly links: AdvocateLinksService,
    @Inject("DEADLINES_SERVICE") private readonly deadlines: DeadlinesService,
    @Inject(DjenClient) private readonly djen: DjenClient,
    @Inject(DatajudClient) private readonly datajud: DatajudClient,
    @Inject("MONITORING_RUNTIME") private readonly cfg: MonitoringRuntimeConfig,
  ) {}

  get available(): boolean {
    return this.cfg.enabled;
  }

  // ───────────── ciclo de vida ─────────────

  /** Ao subir, confere o relógio já na hora (recupera o atraso de quando ficou desligado) e depois a cada `tickMs`. */
  onApplicationBootstrap(): void {
    if (!this.cfg.enabled) return;
    this.nudge();
    this.timer = setInterval(() => this.nudge(), this.cfg.tickMs);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.idle();
  }

  async idle(): Promise<void> {
    await Promise.allSettled([this.djenRunning, this.datajudRunning, this.alertsRunning]);
  }

  /** Dispara a conferência das fontes e dos vencimentos sem esperar. Cada fonte tem no máximo uma rodada por vez neste processo. */
  nudge(): void {
    if (!this.cfg.enabled || this.stopped) return;
    void this.runDjenCycle();
    void this.runDatajudCycle();
    void this.runAlertsCycle();
  }

  /** Avisos de prazo perto do vencimento, para os escritórios monitorados. Não consulta fonte externa. */
  runAlertsCycle(now: Date = new Date()): Promise<void> {
    if (this.alertsRunning) return this.alertsRunning;
    const p = this.alertsCycle(now)
      .catch(() => structuredLog("error", "process_monitoring.alerts_cycle_failed", {}))
      .finally(() => {
        this.alertsRunning = null;
      });
    this.alertsRunning = p;
    return p;
  }

  private async alertsCycle(now: Date): Promise<void> {
    for (const { tenant_id } of await this.enabledTenants<{ tenant_id: string }>(`tenant_id`)) {
      if (this.stopped) return;
      const publicos = await withTenantTx(this.pool, tenant_id, (c) => c.query<{ process_number: string }>(`SELECT process_number FROM monitored_processes WHERE tenant_id=$1 AND confidentiality='PUBLIC'`, [tenant_id]));
      await this.deadlines.emitDueAlerts(tenant_id, new Set(publicos.rows.map((r) => r.process_number)), now);
    }
  }

  runDjenCycle(now: Date = new Date()): Promise<void> {
    if (this.djenRunning) return this.djenRunning;
    const p = this.djenCycle(now)
      .catch(() => structuredLog("error", "process_monitoring.djen_cycle_failed", {}))
      .finally(() => {
        this.djenRunning = null;
      });
    this.djenRunning = p;
    return p;
  }

  runDatajudCycle(now: Date = new Date()): Promise<void> {
    if (this.datajudRunning) return this.datajudRunning;
    const p = this.datajudCycle(now)
      .catch(() => structuredLog("error", "process_monitoring.datajud_cycle_failed", {}))
      .finally(() => {
        this.datajudRunning = null;
      });
    this.datajudRunning = p;
    return p;
  }

  // ───────────── DJEN ─────────────

  private async djenCycle(now: Date): Promise<void> {
    const rows = await this.enabledTenants<TenantRow>(`tenant_id, enabled_by, identity_id, djen_last_run_at, djen_last_ok_at`);
    for (const row of rows) {
      if (this.stopped) return;
      if (!isDue(row.djen_last_run_at, now, this.cfg.djenIntervalMs)) continue;
      // Reserva atômica: só uma instância pega; e só se ninguém concluiu uma rodada desde que lemos (djen_last_run_at igual).
      const claimed = await withTenantTx(this.pool, row.tenant_id, (c) =>
        c.query(
          `UPDATE process_monitoring SET djen_claimed_until=$2, updated_at=now()
            WHERE tenant_id=$1 AND enabled AND (djen_claimed_until IS NULL OR djen_claimed_until < $3) AND djen_last_run_at IS NOT DISTINCT FROM $4::timestamptz
            RETURNING tenant_id`,
          [row.tenant_id, new Date(now.getTime() + this.cfg.leaseMs), now, row.djen_last_run_at],
        ),
      );
      if (claimed.rowCount !== 1) continue;
      await this.djenForTenant(row, now);
    }
  }

  private async djenForTenant(row: TenantRow, now: Date): Promise<void> {
    const tenantId = row.tenant_id;
    let status = "OK";
    let complete = true;
    let disable = false;
    let novas = 0;
    try {
      const cipher = await this.auth.activeClaimCipher(row.identity_id);
      if (!cipher) {
        // Inscrição rejeitada/revogada ou conta sem e-mail confirmado: o monitoramento para (falha fechada) e o titular é avisado pelo estado.
        status = "OAB_UNAVAILABLE";
        complete = false;
        disable = true;
      } else {
        const oab = this.auth.openVerifiedOab(cipher);
        structuredLog("info", "process_monitoring.oab_opened", { source: "djen" });
        const win = djenWindow(row.djen_last_ok_at, now, { overlapDays: this.cfg.djenOverlapDays, baselineDays: this.cfg.baselineDays });
        const col = await this.djen.collect(
          { numeroOab: oab.numeroOab, ufOab: oab.uf, dataInicio: win.start, dataFim: win.end },
          { itensPorPagina: 100, maxPaginas: 5, pausaMs: this.cfg.djenPauseMs },
        );
        if (col.falha && col.comunicacoes.length === 0) {
          status = "DJEN_UNAVAILABLE";
          complete = false;
          // Fonte (ou relay) fora do ar: observável no log só com estado e código, sem OAB nem tenant.
          structuredLog("warn", "process_monitoring.djen_unavailable", { status, code: col.falha.code });
        } else {
          if (!col.completa) {
            status = "DJEN_INCOMPLETE";
            complete = false;
          }
          const fresh = this.distinct(col.comunicacoes);
          const known = await this.knownConfidentiality(tenantId, fresh.map((c) => c.numeroProcesso!));
          let failed = 0;
          for (const c of fresh) {
            try {
              await this.deadlines.ingest({ kind: "system", tenantId }, toIngestInput(c, c.numeroProcesso!, known.get(c.numeroProcesso!) ?? "UNKNOWN"));
              if (await this.registerPublication(tenantId, row.enabled_by, c, win.baseline, now)) novas += 1;
            } catch {
              failed += 1; // Sem aviso para o que não foi ingerido: a janela repete e o aviso nasce na próxima rodada.
            }
          }
          if (failed > 0) {
            complete = false;
            if (status === "OK") status = "INGEST_PARTIAL";
          }
        }
      }
    } catch {
      status = "INTERNAL_ERROR";
      complete = false;
      structuredLog("error", "process_monitoring.djen_failed", {});
    }
    await withTenantTx(this.pool, tenantId, async (c) => {
      await c.query(
        `UPDATE process_monitoring SET djen_last_run_at=$2, djen_last_ok_at = CASE WHEN $3::boolean THEN $2::timestamptz ELSE djen_last_ok_at END,
                djen_status=$4, djen_claimed_until=NULL, enabled = enabled AND NOT $5::boolean, updated_at=now() WHERE tenant_id=$1`,
        [tenantId, now, complete, status, disable],
      );
      if (novas > 0 || disable) {
        await insertAudit(c, {
          tenantId, actorUserId: row.enabled_by, action: disable ? "process_monitoring.stopped" : "process_monitoring.publications_detected",
          entity: "process_monitoring", entityId: tenantId, result: "SUCCESS", origin: "worker", metadata: disable ? { motivo: status } : { novas },
        });
      }
    });
    // Atualização antecipada: sem esperar o aviso (já gravado), pede a rodada do DataJud, que atende os processos com prioridade.
    if (novas > 0) void this.runDatajudCycle();
  }

  private distinct(comms: DjenCommunication[]): DjenCommunication[] {
    const seen = new Set<number>();
    const out: DjenCommunication[] = [];
    for (const c of comms) {
      if (c.id === null || !c.numeroProcesso || !c.dataDisponibilizacao || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
    }
    return out;
  }

  private async knownConfidentiality(tenantId: string, numbers: string[]): Promise<Map<string, Confidentiality>> {
    if (numbers.length === 0) return new Map();
    const r = await withTenantTx(this.pool, tenantId, (c) =>
      c.query<{ process_number: string; confidentiality: Confidentiality }>(`SELECT process_number, confidentiality FROM monitored_processes WHERE tenant_id=$1 AND process_number = ANY($2::text[])`, [tenantId, numbers]),
    );
    return new Map(r.rows.map((x) => [x.process_number, x.confidentiality]));
  }

  /**
   * Grava o aviso (chave única = deduplicação) e registra o processo em UMA transação. Devolve true só quando a publicação é nova para o
   * usuário e a rodada não é a linha de base. Na linha de base o aviso nasce já lido: serve só de registro do que existia.
   */
  private async registerPublication(tenantId: string, userId: string, c: DjenCommunication, baseline: boolean, now: Date): Promise<boolean> {
    return withTenantTx(this.pool, tenantId, async (client) => {
      const ins = await client.query(
        `INSERT INTO process_notifications (tenant_id, user_id, kind, publication_ref, process_number, availability_date, read_at)
         VALUES ($1,$2,'NEW_PUBLICATION',$3,$4,$5,$6) ON CONFLICT (tenant_id, user_id, kind, publication_ref) DO NOTHING RETURNING id`,
        [tenantId, userId, String(c.id), c.numeroProcesso, c.dataDisponibilizacao, baseline ? now : null],
      );
      const notify = ins.rowCount === 1 && !baseline;
      if (notify) {
        // Mesmo commit do aviso: leva a publicação nova à central de notificações (o worker distribui).
        const known = await client.query(`SELECT 1 FROM monitored_processes WHERE tenant_id=$1 AND process_number=$2 AND confidentiality='PUBLIC'`, [tenantId, c.numeroProcesso]);
        const payload: PublicationNotificationPayload = { deadlineId: null, level: null, dueDate: null, processRef: known.rowCount ? c.numeroProcesso : null, audienceUserIds: [userId] };
        await insertOutbox(client, { tenantId, eventType: "publication.new", payload });
      }
      await client.query(
        `INSERT INTO monitored_processes (tenant_id, process_number, last_publication_date, datajud_priority) VALUES ($1,$2,$3,$4)
         ON CONFLICT (tenant_id, process_number) DO UPDATE SET
           last_publication_date = GREATEST(monitored_processes.last_publication_date, EXCLUDED.last_publication_date),
           datajud_priority = monitored_processes.datajud_priority OR EXCLUDED.datajud_priority, updated_at=now()`,
        [tenantId, c.numeroProcesso, c.dataDisponibilizacao, notify],
      );
      return notify;
    });
  }

  // ───────────── DataJud ─────────────

  private async datajudCycle(now: Date): Promise<void> {
    if (now.getTime() < this.datajudBackoffUntil) return;
    const tenants = await this.enabledTenants<{ tenant_id: string }>(`tenant_id`);
    for (const t of tenants) {
      if (this.stopped || now.getTime() < this.datajudBackoffUntil) return;
      await this.datajudForTenant(t.tenant_id, now);
    }
  }

  private async datajudForTenant(tenantId: string, now: Date): Promise<void> {
    const dueBefore = new Date(now.getTime() - this.cfg.datajudIntervalMs);
    const claimed = await withTenantTx(this.pool, tenantId, (c) =>
      c.query<{ process_number: string; confidentiality: Confidentiality }>(
        `WITH due AS (
           SELECT process_number FROM monitored_processes
            WHERE tenant_id=$1 AND (datajud_claimed_until IS NULL OR datajud_claimed_until < $2)
              AND (datajud_priority OR ((datajud_checked_at IS NULL OR datajud_checked_at <= $3) AND process_number IN (
                    SELECT process_number FROM monitored_processes WHERE tenant_id=$1 ORDER BY last_publication_date DESC NULLS LAST, process_number LIMIT $5)))
            ORDER BY datajud_priority DESC, datajud_checked_at NULLS FIRST, process_number
            LIMIT $4 FOR UPDATE SKIP LOCKED)
         UPDATE monitored_processes m SET datajud_claimed_until=$6 FROM due WHERE m.tenant_id=$1 AND m.process_number=due.process_number
         RETURNING m.process_number, m.confidentiality`,
        [tenantId, now, dueBefore, this.cfg.datajudBatch, this.cfg.maxProcesses, new Date(now.getTime() + this.cfg.leaseMs)],
      ),
    );
    if (claimed.rows.length === 0) return;

    let status = "OK";
    const pending = claimed.rows.map((r) => r.process_number);
    const retryAt = () => new Date(Date.now() + this.cfg.datajudBackoffMs);
    for (const row of claimed.rows) {
      if (this.stopped) break;
      const wait = this.lastDatajudCallAt + this.cfg.datajudPaceMs - Date.now();
      if (wait > 0) await sleep(wait);
      let outcome: "OK" | "RATE_LIMITED" | "FAILED" = "OK";
      let observed: Confidentiality = "UNKNOWN";
      try {
        const res = await this.datajud.searchByNumber(row.process_number);
        if (res.upstream.httpStatus === 429 || res.upstream.failure?.code === "RATE_LIMITED") outcome = "RATE_LIMITED";
        else if (res.upstream.failure) outcome = "FAILED";
        else observed = confidentialityFromLevels(res.processos.map((p) => p.nivelSigilo));
      } catch {
        outcome = "FAILED";
      }
      this.lastDatajudCallAt = Date.now();
      pending.splice(pending.indexOf(row.process_number), 1);
      if (outcome === "OK") {
        await withTenantTx(this.pool, tenantId, (c) =>
          c.query(
            `UPDATE monitored_processes SET confidentiality=$3, datajud_checked_at=$4, datajud_priority=false, datajud_claimed_until=NULL, updated_at=now() WHERE tenant_id=$1 AND process_number=$2`,
            [tenantId, row.process_number, mergeConfidentiality(row.confidentiality, observed), new Date()],
          ),
        );
        continue;
      }
      // Falha ou limite de taxa: o processo só volta depois da espera (não é marcado como consultado) e o DataJud descansa.
      status = outcome === "RATE_LIMITED" ? "DATAJUD_RATE_LIMITED" : "DATAJUD_UNAVAILABLE";
      this.datajudBackoffUntil = retryAt().getTime();
      await this.releaseClaims(tenantId, [row.process_number], retryAt());
      break;
    }
    // Sobras (parada por limite, falha ou encerramento): voltam a ficar disponíveis só depois da espera, sem insistir.
    if (pending.length > 0) await this.releaseClaims(tenantId, pending, status === "OK" ? null : retryAt());
    await withTenantTx(this.pool, tenantId, (c) =>
      c.query(`UPDATE process_monitoring SET datajud_last_run_at=$2, datajud_status=$3, updated_at=now() WHERE tenant_id=$1`, [tenantId, now, status]),
    );
  }

  private async releaseClaims(tenantId: string, numbers: string[], until: Date | null): Promise<void> {
    await withTenantTx(this.pool, tenantId, (c) =>
      c.query(`UPDATE monitored_processes SET datajud_claimed_until=$3 WHERE tenant_id=$1 AND process_number = ANY($2::text[])`, [tenantId, numbers, until]),
    );
  }

  // ───────────── operações do titular (opt-in, estado, avisos) ─────────────

  async enable(principal: Principal): Promise<ReturnType<ProcessMonitoringService["status"]>> {
    this.assertAvailable();
    await this.activate(principal, false);
    return this.status(principal);
  }

  /** Ativação automática: só para escritório que NUNCA teve o monitoramento. Pausa do titular e parada por inscrição são respeitadas. */
  private async activateIfNeverSet(principal: Principal): Promise<void> {
    const existing = await withTenantTx(this.pool, principal.tenantId, (c) => c.query(`SELECT 1 FROM process_monitoring WHERE tenant_id=$1`, [principal.tenantId]));
    if (existing.rowCount) return;
    try {
      await this.activate(principal, true);
    } catch (err) {
      // Conta sem inscrição ativa (ou recusa de negócio): o estado continua respondendo, com o monitoramento desligado.
      if (!(err instanceof HttpException)) throw err;
    }
  }

  private async activate(principal: Principal, automatic: boolean): Promise<void> {
    const identityId = await this.auth.identityOfUser(principal.userId);
    const cipher = identityId ? await this.auth.activeClaimCipher(identityId) : null;
    if (!identityId || !cipher) throw new ForbiddenException({ code: "NO_ACTIVE_OAB", message: "Não há inscrição OAB ativa para esta conta." });
    const oab = this.auth.openVerifiedOab(cipher);
    const uf = normalizeUf(oab.uf);
    const num = normalizeOab(oab.numeroOab);
    if (!uf || !num) throw new ForbiddenException({ code: "NO_ACTIVE_OAB", message: "Não há inscrição OAB ativa para esta conta." });
    try {
      await this.links.declareAdvocate(principal, { uf, numeroOab: num });
    } catch (err) {
      const code = err instanceof HttpException ? (err.getResponse() as { code?: string }).code : undefined;
      if (code !== "ALREADY_EXISTS") throw err;
    }
    await withTenantTx(this.pool, principal.tenantId, async (c) => {
      // Religar mantém `djen_last_ok_at`: a janela cobre o período em que ficou desligado, sem perder publicação.
      // A ativação automática nunca sobrescreve uma linha existente (duas aberturas simultâneas ativam uma vez só).
      const conflict = automatic
        ? "DO NOTHING"
        : "DO UPDATE SET enabled=true, enabled_by=EXCLUDED.enabled_by, identity_id=EXCLUDED.identity_id, enabled_at=now(), djen_last_run_at=NULL, djen_claimed_until=NULL, updated_at=now()";
      const r = await c.query(
        `INSERT INTO process_monitoring (tenant_id, enabled_by, identity_id) VALUES ($1,$2,$3) ON CONFLICT (tenant_id) ${conflict}`,
        [principal.tenantId, principal.userId, identityId],
      );
      if (r.rowCount !== 1) return;
      await insertAudit(c, { tenantId: principal.tenantId, actorUserId: principal.userId, action: "process_monitoring.enabled", entity: "process_monitoring", entityId: principal.tenantId, result: "SUCCESS", origin: "api", metadata: automatic ? { automatico: true } : {} });
    });
    this.nudge();
  }

  async disable(principal: Principal): Promise<ReturnType<ProcessMonitoringService["status"]>> {
    this.assertAvailable();
    await withTenantTx(this.pool, principal.tenantId, async (c) => {
      const r = await c.query(`UPDATE process_monitoring SET enabled=false, updated_at=now() WHERE tenant_id=$1 AND enabled RETURNING tenant_id`, [principal.tenantId]);
      if (r.rowCount === 1) {
        await insertAudit(c, { tenantId: principal.tenantId, actorUserId: principal.userId, action: "process_monitoring.disabled", entity: "process_monitoring", entityId: principal.tenantId, result: "SUCCESS", origin: "api", metadata: {} });
      }
    });
    return this.status(principal);
  }

  /** Atualização manual: pede o DJEN agora e o DataJud dos processos mais recentes. No máximo uma por minuto. */
  async refreshNow(principal: Principal): Promise<{ iniciada: boolean }> {
    this.assertAvailable();
    const started = await withTenantTx(this.pool, principal.tenantId, async (c) => {
      const r = await c.query(
        `UPDATE process_monitoring SET djen_last_run_at=NULL, updated_at=now()
          WHERE tenant_id=$1 AND enabled AND (djen_last_run_at IS NULL OR djen_last_run_at < now() - interval '60 seconds') RETURNING tenant_id`,
        [principal.tenantId],
      );
      if (r.rowCount !== 1) return false;
      await c.query(
        `UPDATE monitored_processes SET datajud_priority=true WHERE tenant_id=$1 AND process_number IN (
           SELECT process_number FROM monitored_processes WHERE tenant_id=$1 ORDER BY last_publication_date DESC NULLS LAST, process_number LIMIT $2)`,
        [principal.tenantId, this.cfg.maxProcesses],
      );
      return true;
    });
    if (started) this.nudge();
    return { iniciada: started };
  }

  /** Estado do monitoramento. Abrir o site também confere o relógio (recupera atraso) sem esperar o próximo ciclo do servidor. */
  async status(principal: Principal) {
    const base = { disponivel: this.cfg.enabled, intervalos: { djenMinutos: Math.round(this.cfg.djenIntervalMs / MIN), datajudMinutos: Math.round(this.cfg.datajudIntervalMs / MIN) } };
    if (!this.cfg.enabled) return { ...base, ativo: false, djen: null, datajud: null, processosMonitorados: 0, naoLidas: 0 };
    if (this.cfg.autoEnable) await this.activateIfNeverSet(principal);
    const out = await withTenantTx(this.pool, principal.tenantId, async (c) => {
      const s = (await c.query<StateRow>(`SELECT enabled, djen_last_run_at, djen_last_ok_at, datajud_last_run_at, djen_status, datajud_status FROM process_monitoring WHERE tenant_id=$1`, [principal.tenantId])).rows[0];
      const n = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM monitored_processes WHERE tenant_id=$1`, [principal.tenantId])).rows[0]!.n;
      const u = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM process_notifications WHERE tenant_id=$1 AND user_id=$2 AND read_at IS NULL`, [principal.tenantId, principal.userId])).rows[0]!.n;
      return { s, n, u };
    });
    if (out.s?.enabled) this.nudge();
    const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;
    return {
      ...base,
      ativo: out.s?.enabled ?? false,
      djen: out.s ? { ultimaConsultaEm: iso(out.s.djen_last_run_at), ultimaVarreduraCompletaEm: iso(out.s.djen_last_ok_at), estado: out.s.djen_status } : null,
      datajud: out.s ? { ultimaRodadaEm: iso(out.s.datajud_last_run_at), estado: out.s.datajud_status } : null,
      processosMonitorados: out.n,
      naoLidas: out.u,
    };
  }

  async notifications(principal: Principal) {
    const r = await withTenantTx(this.pool, principal.tenantId, (c) =>
      c.query<{ id: string; process_number: string; availability_date: string | Date; created_at: Date; read_at: Date | null }>(
        `SELECT id, process_number, availability_date, created_at, read_at FROM process_notifications
          WHERE tenant_id=$1 AND user_id=$2 AND read_at IS NULL ORDER BY created_at DESC LIMIT 20`,
        [principal.tenantId, principal.userId],
      ),
    );
    return {
      itens: r.rows.map((x) => ({
        id: x.id,
        tipo: "NEW_PUBLICATION" as const,
        processo: x.process_number,
        disponibilizadaEm: typeof x.availability_date === "string" ? x.availability_date : x.availability_date.toISOString().slice(0, 10),
        criadaEm: x.created_at.toISOString(),
      })),
    };
  }

  async markRead(principal: Principal, ids: string[] | null): Promise<{ atualizadas: number }> {
    const r = await withTenantTx(this.pool, principal.tenantId, (c) =>
      c.query(`UPDATE process_notifications SET read_at=now() WHERE tenant_id=$1 AND user_id=$2 AND read_at IS NULL AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))`, [principal.tenantId, principal.userId, ids]),
    );
    return { atualizadas: r.rowCount ?? 0 };
  }

  // ───────────── apoio ─────────────

  private assertAvailable(): void {
    if (!this.cfg.enabled) throw new ForbiddenException({ code: "MONITORING_DISABLED", message: "Monitoramento contínuo desabilitado (PROCESS_MONITORING_ENABLED e pré-requisitos do módulo)." });
  }

  /** Lista os escritórios com monitoramento ligado, sem sessão: leitura liberada só pelo escopo de sistema desta tabela. */
  private async enabledTenants<T>(columns: string): Promise<T[]> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.system_scope', 'process_monitoring', true)");
      const r = await client.query<T & object>(`SELECT ${columns} FROM process_monitoring WHERE enabled = true ORDER BY tenant_id`);
      await client.query("COMMIT");
      return r.rows as T[];
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        /* ignore */
      }
      throw err;
    } finally {
      client.release();
    }
  }
}
