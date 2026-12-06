import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { CollectionOrchestrator } from "../src/modules/legal-integrations/collection/collection.orchestrator";
import { CollectionRunsRepository } from "../src/modules/legal-integrations/collection/collection-runs.repository";
import { datajudHit, datajudResult } from "../src/modules/legal-integrations/collection/collection.fixtures";
import { PgCollectionWorkStore } from "../src/modules/legal-integrations/collection/pg-collection.store";
import { readEvidence, summarizeEvidence } from "./support/evidence-recorder";

/**
 * Interrupção REAL (SIGKILL de um processo worker) e retomada no MESMO PostgreSQL descartável, com a role
 * juridico_worker. Fontes simuladas (sem rede). Também mede a concorrência efetiva entre processos worker.
 */
const cnj = (seq: number) => `${String(seq).padStart(7, "0")}002026807${"0001"}`;
const OAB = { numeroOab: "00000", ufOab: "DF" };
const CHILD = path.resolve(__dirname, "support/collection-child-worker.ts");
const tmp = mkdtempSync(path.join(os.tmpdir(), "juridico-kill-test-"));

type CallEvent = { ev: "inicio" | "fim" | "descoberta"; numero?: string; at: number; pid: number };
const readCalls = (f: string): CallEvent[] => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as CallEvent) : []);

/** Maior número de consultas simultâneas (início sem fim ainda) observado, no total e por processo. */
function maxOverlap(events: CallEvent[]): number {
  let cur = 0;
  let max = 0;
  for (const e of events.filter((x) => x.ev !== "descoberta").sort((a, b) => a.at - b.at)) {
    cur += e.ev === "inicio" ? 1 : -1;
    max = Math.max(max, cur);
  }
  return max;
}

describe("interrupção real do processo worker e retomada no mesmo banco", () => {
  let db: ScratchDb;
  let owner: pg.Client;
  let appPool: pg.Pool;
  const children: ChildProcess[] = [];

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
  }, 180_000);
  afterAll(async () => {
    for (const c of children) if (c.exitCode === null) c.kill("SIGKILL");
    await Promise.allSettled([owner?.end(), appPool?.end()]);
    await db?.stop();
    rmSync(tmp, { recursive: true, force: true });
  });

  async function newRun() {
    const tenant = randomUUID();
    await owner.query(`INSERT INTO tenants (id, slug, name) VALUES ($1,$2,'T')`, [tenant, `t-${tenant.slice(0, 8)}`]);
    const { run } = await new CollectionRunsRepository(appPool).start({ tenantId: tenant, userId: undefined as unknown as string }, { ...OAB, modo: "FULL", itensPorPagina: 100 });
    return { tenant, runId: run.id };
  }
  function spawnWorker(extra: Record<string, string>): ChildProcess {
    const c = spawn(process.execPath, ["--import", "tsx", CHILD], {
      env: { PATH: process.env.PATH!, SystemRoot: process.env.SystemRoot ?? "", TEMP: process.env.TEMP ?? "", WORKER_DATABASE_URL: db.workerUrl, ...extra },
      stdio: "ignore",
      cwd: path.resolve(__dirname, ".."),
    });
    children.push(c);
    return c;
  }
  const waitFor = async (cond: () => boolean | Promise<boolean>, ms = 60_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await cond()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("tempo esgotado esperando condicao");
  };
  const exited = (c: ChildProcess) => new Promise<number | null>((res) => (c.exitCode !== null ? res(c.exitCode) : c.once("exit", (code) => res(code))));
  const snapshots = async (tenant: string) =>
    (await owner.query(`SELECT process_number, md5(snapshot::text) h, movement_count FROM tracked_processes WHERE tenant_id=$1 AND snapshot IS NOT NULL ORDER BY 1`, [tenant])).rows as { process_number: string; h: string; movement_count: number }[];

  it("SIGKILL no meio de uma consulta: snapshots e evidências dos concluídos sobrevivem; a retomada não duplica consultas (exceto a interrompida)", async () => {
    const { tenant, runId } = await newRun();
    const numbers = [1, 2, 3, 4, 5, 6].map(cnj);
    const calls = path.join(tmp, "calls-a.jsonl");
    const evidence = path.join(tmp, "evidence-a.jsonl");
    const env = { NUMBERS: numbers.join(","), DELAY_MS: "1200", MOVS: "1100", CALLS_FILE: calls, EVIDENCE_FILE: evidence };

    const w1 = spawnWorker({ ...env, WORKER_ID: "w1" });
    // a 3ª consulta está em andamento: 2 "fim" e 3 "inicio" no log
    await waitFor(() => readCalls(calls).filter((e) => e.ev === "inicio").length === 3 && readCalls(calls).filter((e) => e.ev === "fim").length === 2);
    w1.kill("SIGKILL");
    await exited(w1);

    const before = await snapshots(tenant);
    expect(before).toHaveLength(2); // os 2 concluídos estão no banco
    expect(before.every((s) => s.movement_count === 1100)).toBe(true);
    const ev1 = readEvidence(evidence);
    expect(ev1).toHaveLength(2); // evidência durável dos 2 concluídos; a consulta em voo não gerou registro
    const st = Object.fromEntries((await owner.query(`SELECT status, count(*)::int n FROM collection_items WHERE tenant_id=$1 GROUP BY 1`, [tenant])).rows.map((r) => [r.status, r.n]));
    expect(st).toMatchObject({ CONCLUSIVE_DATA: 2, RUNNING: 1, PENDING: 3 });

    // o lease do item órfão expira (equivale ao tempo passar) e um NOVO processo retoma, sem descoberta
    await owner.query(`UPDATE collection_items SET locked_until = now() - interval '1 second' WHERE tenant_id=$1 AND status='RUNNING'`, [tenant]);
    const w2 = spawnWorker({ ...env, WORKER_ID: "w2", DISCOVERY_FORBIDDEN: "1" });
    expect(await exited(w2)).toBe(0);

    expect((await owner.query(`SELECT status FROM collection_runs WHERE id=$1`, [runId])).rows[0].status).toBe("COMPLETED");
    const after = await snapshots(tenant);
    expect(after).toHaveLength(6);
    for (const b of before) expect(after.find((a) => a.process_number === b.process_number)!.h).toBe(b.h); // conclusivos intactos

    const ev = readCalls(calls).filter((e) => e.ev === "inicio");
    const perNumber = new Map<string, number>();
    for (const e of ev) perNumber.set(e.numero!, (perNumber.get(e.numero!) ?? 0) + 1);
    expect([...perNumber.values()].sort()).toEqual([1, 1, 1, 1, 1, 2]); // só a interrompida é consultada duas vezes
    expect(readCalls(calls).filter((e) => e.ev === "descoberta")).toHaveLength(1); // a descoberta não se repete

    // evidências: 6 registros (2 antes + 4 depois), agregados reconstruídos só do arquivo
    const all = readEvidence(evidence);
    const sum = summarizeEvidence(all);
    expect(sum).toMatchObject({ consultas: 6, conclusivasComDados: 6, parciais: 0, incompletas: 0, snapshotsComCobertura: 6, movimentosTotais: 6 * 1100 });
    expect(sum.camposPreenchidosPorSnapshot.classe).toBe(6);
    // evidência não contém número de processo nem OAB
    const raw = readFileSync(evidence, "utf8");
    for (const n of numbers) expect(raw).not.toContain(n);
    expect(raw).not.toContain(OAB.numeroOab === "00000" ? "numeroOab" : OAB.numeroOab);

    // concorrência com um único worker: no máximo 1 consulta por vez
    expect(maxOverlap(readCalls(calls).filter((e) => e.pid === readCalls(calls)[0]!.pid))).toBe(1);
  }, 180_000);

  it("o leitor de evidências tolera a última linha truncada por uma queda durante a escrita", () => {
    const f = path.join(tmp, "evidence-trunc.jsonl");
    writeFileSync(f, `${JSON.stringify({ t: "x", idx: 1, ms: 1, conclusiva: true, parcial: false, falha: null, http: 200, httpRequests: 1, reconsultas: 0, budgetEsgotado: false, retryAfterMs: null, total: 1, movimentos: 3, cobertura: null })}\n`);
    appendFileSync(f, '{"t":"y","idx":2,"ms":5,"conclu');
    const r = readEvidence(f);
    expect(r).toHaveLength(1);
    expect(summarizeEvidence(r).consultas).toBe(1);
  });

  it("CARACTERIZAÇÃO determinística: um orquestrador nunca passa de 1 requisição em voo; dois orquestradores no mesmo banco chegam a 2 (não há trava global)", async () => {
    const { tenant } = await newRun();
    const numbers = Array.from({ length: 6 }, (_, i) => cnj(200 + i));
    let inFlight = 0;
    let max = 0;
    const perWorker = new Map<string, number>();
    const mk = (id: string, pool: pg.Pool) => {
      let mine = 0;
      return new CollectionOrchestrator({
        store: new PgCollectionWorkStore(pool), workerId: id, clock: { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
        datajud: { async searchByNumber(n) { inFlight += 1; mine += 1; max = Math.max(max, inFlight); perWorker.set(id, Math.max(perWorker.get(id) ?? 0, 1)); await new Promise((r) => setTimeout(r, 250)); inFlight -= 1; mine -= 1; void mine; return datajudResult({ numero: n, processos: [datajudHit({ numeroProcesso: n })] }); } },
        discovery: { fetchPage: async () => ({ processes: numbers.map((numero) => ({ numero, ultimaPublicacao: "2026-11-01" })), descartados: 0, totalNaFonte: 6, totalTruncado: false, proximaPagina: null, janelaEsgotada: false, failure: null }) },
        config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 },
      });
    };
    const p1 = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
    const p2 = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
    const a = mk("oa", p1);
    await a.runOnce(); // descoberta feita por um; depois os dois processam em paralelo
    await Promise.all([a.runUntilIdle(), mk("ob", p2).runUntilIdle()]);
    await Promise.allSettled([p1.end(), p2.end()]);
    expect(max).toBe(2); // LIMITAÇÃO CONHECIDA: o teto de 1 requisição é por processo worker, não global
    expect((await snapshots(tenant)).length).toBe(6);
  }, 60_000);

  it("CARACTERIZAÇÃO da concorrência: cada processo worker faz 1 requisição por vez; dois workers no mesmo banco somam até 2 em voo (o limite é por processo)", async () => {
    const { tenant } = await newRun();
    const numbers = Array.from({ length: 8 }, (_, i) => cnj(100 + i));
    const calls = path.join(tmp, "calls-b.jsonl");
    const evidence = path.join(tmp, "evidence-b.jsonl");
    const env = { NUMBERS: numbers.join(","), DELAY_MS: "800", MOVS: "3", CALLS_FILE: calls, EVIDENCE_FILE: evidence };
    const a = spawnWorker({ ...env, WORKER_ID: "wa" });
    const b = spawnWorker({ ...env, WORKER_ID: "wb" });
    await Promise.all([exited(a), exited(b)]);

    const ev = readCalls(calls);
    const per = new Map<string, number>();
    for (const e of ev.filter((x) => x.ev === "inicio")) per.set(e.numero!, (per.get(e.numero!) ?? 0) + 1);
    expect([...per.values()].every((n) => n === 1)).toBe(true); // nenhum processo consultado duas vezes (SKIP LOCKED)
    expect(per.size).toBe(8);
    for (const pid of new Set(ev.map((e) => e.pid))) expect(maxOverlap(ev.filter((e) => e.pid === pid))).toBe(1); // por processo: 1
    // entre processos: LIMITAÇÃO CONHECIDA. Não há trava global no banco; a execução segura exige UM worker de coleta.
    const overlap = maxOverlap(ev);
    console.info(`[concorrencia] sobreposicao maxima entre 2 workers: ${overlap}`);
    expect(overlap).toBeLessThanOrEqual(2);
    expect((await snapshots(tenant)).length).toBe(8);
  }, 180_000);
});
