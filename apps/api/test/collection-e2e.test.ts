import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { CollectionOrchestrator } from "../src/modules/legal-integrations/collection/collection.orchestrator";
import { CollectionRunsRepository } from "../src/modules/legal-integrations/collection/collection-runs.repository";
import { datajudHit, datajudResult, movimentos, PARTIAL_SHARDS } from "../src/modules/legal-integrations/collection/collection.fixtures";
import type { DiscoveryPage } from "../src/modules/legal-integrations/collection/collection.ports";
import { PgCollectionWorkStore } from "../src/modules/legal-integrations/collection/pg-collection.store";
import type { DatajudResult } from "../src/modules/legal-integrations/datajud.client";

/**
 * ACEITE DOS 78 PROCESSOS: 100% SIMULADO. Nenhuma fonte externa é consultada.
 * O modelo de falhas é uma HIPÓTESE inspirada nas medições reais do relatório de coleta (29/10 e 12/11): períodos de
 * "carga alta" no cluster em que a maioria das consultas falha, correlacionados no tempo. Não é medição do CNJ.
 */
const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TOTAL = 78;
const N = (i: number) => String(i).padStart(20, "0");
const SEED = Number(process.env.COLLECTION_E2E_SEED ?? 78);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Truth = "DATA" | "ABSENT" | "SIGILO";

describe("aceite dos 78 processos (SIMULADO)", () => {
  let db: ScratchDb;
  let owner: pg.Client;
  let appPool: pg.Pool;
  let workerPool: pg.Pool;

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
    workerPool = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
    await owner.query(`INSERT INTO tenants (id, slug, name) VALUES ($1,'a','A')`, [TENANT]);
  }, 180_000);
  afterAll(async () => {
    await Promise.allSettled([owner?.end(), appPool?.end(), workerPool?.end()]);
    await db?.stop();
  });

  async function shiftPg(ms: number) {
    const i = `${ms} milliseconds`;
    for (const sql of [
      "UPDATE collection_runs SET locked_until = locked_until - $1::interval, next_attempt_at = next_attempt_at - $1::interval",
      "UPDATE collection_items SET locked_until = locked_until - $1::interval, next_attempt_at = next_attempt_at - $1::interval",
      "UPDATE tracked_processes SET collected_at = collected_at - $1::interval",
    ]) await owner.query(sql, [i]);
  }

  it("converge para um estado explícito para cada um dos 78, sem presumir disponibilidade e sem degradar resultados", async () => {
    const rng = mulberry32(SEED);
    // "verdade" da fonte: o que o DataJud realmente tem para cada processo
    const truth = new Map<string, Truth>();
    for (let i = 1; i <= TOTAL; i += 1) {
      const r = rng();
      truth.set(N(i), r < 0.62 ? "DATA" : r < 0.94 ? "ABSENT" : "SIGILO");
    }
    const movs = new Map(Array.from(truth.keys()).map((n) => [n, 3 + Math.floor(rng() * 25)]));

    let now = 1_700_000_000_000;
    const clock = { now: () => now, sleep: async (ms: number) => void (now += ms) };
    const attemptsLog: { n: string; ok: boolean; at: number }[] = [];
    const failureKinds: Record<string, number> = {};

    const busyAt = (t: number) => mulberry32(SEED + Math.floor(t / 1_800_000))() < 0.3; // 30% das janelas de 30 min
    const sim = {
      calls: 0,
      async searchByNumber(n: string): Promise<DatajudResult> {
        sim.calls += 1;
        now += 40_000 + Math.floor(rng() * 60_000); // 40–100 s por consulta (faixa medida: 27–178 s)
        const p = busyAt(now) ? 0.7 : 0.15;
        const kind = truth.get(n)!;
        const real = (): DatajudResult =>
          kind === "ABSENT"
            ? datajudResult({ processos: [], total: 0 })
            : datajudResult({ processos: [datajudHit({ numeroProcesso: n, nivelSigilo: kind === "SIGILO" ? 2 : 0, movimentos: movimentos(movs.get(n)!) })] });
        if (rng() >= p) {
          attemptsLog.push({ n, ok: true, at: now });
          return real();
        }
        attemptsLog.push({ n, ok: false, at: now });
        const f = rng();
        const label = f < 0.5 ? "PARTIAL_SHARDS" : f < 0.7 ? "TIMEOUT" : f < 0.85 ? "RATE_LIMITED" : "BAD_GATEWAY";
        failureKinds[label] = (failureKinds[label] ?? 0) + 1;
        if (label === "PARTIAL_SHARDS") {
          // partição rejeitada: devolve parte do que existe (ou nada, que NÃO pode ser lido como ausência)
          const partial = kind === "DATA" && rng() < 0.5 ? [datajudHit({ numeroProcesso: n, movimentos: movimentos(Math.max(1, Math.floor(movs.get(n)! * 0.3))) })] : [];
          return datajudResult({ processos: partial, total: partial.length, parcial: PARTIAL_SHARDS });
        }
        return datajudResult({ failure: label as "TIMEOUT" | "RATE_LIMITED" | "BAD_GATEWAY" });
      },
    };

    const numbers = Array.from({ length: TOTAL }, (_, i) => N(i + 1));
    const pages: DiscoveryPage[] = [0, 1, 2, 3].map((p) => ({
      processes: numbers.slice(p * 20, p * 20 + 20).map((numero) => ({ numero, ultimaPublicacao: "2026-11-01" })),
      descartados: 0, totalNaFonte: TOTAL, totalTruncado: false, proximaPagina: p < 3 ? p + 2 : null, janelaEsgotada: false, failure: null,
    }));
    const orchestrator = new CollectionOrchestrator({
      store: new PgCollectionWorkStore(workerPool),
      workerId: "w-e2e",
      clock,
      random: rng,
      datajud: sim,
      discovery: { fetchPage: async (_q, pagina) => pages[pagina - 1]! },
      config: { datajudMinIntervalMs: 3_000, discoveryMinIntervalMs: 1_500 },
    });
    const runs = new CollectionRunsRepository(appPool);

    const snapshotOf = async () =>
      new Map((await owner.query(`SELECT process_number, datajud_quality q, movement_count m, snapshot FROM tracked_processes`)).rows.map((r) => [r.process_number as string, JSON.stringify([r.q, r.m, r.snapshot])]));

    const rounds: Record<string, unknown>[] = [];
    let prev = new Map<string, string>();
    let degradations = 0;
    for (let round = 1; round <= 5; round += 1) {
      const callsBefore = sim.calls;
      const startedAt = now;
      const { run } = await runs.start({ tenantId: TENANT, userId: undefined as unknown as string }, { numeroOab: "00000", ufOab: "DF", modo: round === 1 ? "FULL" : "INCREMENTAL", itensPorPagina: 100 });
      let status = "";
      for (let step = 0; step < 600; step += 1) {
        await orchestrator.runUntilIdle();
        status = (await owner.query(`SELECT status FROM collection_runs WHERE id=$1`, [run.id])).rows[0].status;
        if (["COMPLETED", "COMPLETED_WITH_GAPS", "FAILED"].includes(status)) break;
        now += 300_000; // o worker dormiu 5 min
        await shiftPg(300_000);
      }
      expect(["COMPLETED", "COMPLETED_WITH_GAPS"]).toContain(status);

      const counts = Object.fromEntries((await owner.query(`SELECT status, count(*)::int n FROM collection_items WHERE run_id=$1 GROUP BY status`, [run.id])).rows.map((r) => [r.status, r.n]));
      const after = await snapshotOf();
      for (const [k, v] of prev) {
        const was = JSON.parse(v)[0] as string;
        const is = JSON.parse(after.get(k) ?? "[]")[0] as string;
        if (was === "CONCLUSIVE" && is !== "CONCLUSIVE") degradations += 1;
        if (was === "CONCLUSIVE" && v !== after.get(k)) degradations += 1; // conteúdo mudou sem a fonte ter mudado
      }
      prev = after;

      const q = (await owner.query(`SELECT datajud_quality q, count(*)::int n FROM tracked_processes GROUP BY 1`)).rows;
      const quality = Object.fromEntries(q.map((r) => [r.q, r.n]));
      const resolved = (quality.CONCLUSIVE ?? 0) + (quality.NOT_FOUND ?? 0);
      rounds.push({ round, modo: round === 1 ? "FULL" : "INCREMENTAL", status, itensNaExecucao: Object.values(counts).reduce((a: number, b) => a + (b as number), 0), statusDosItens: counts, consultasNaRodada: sim.calls - callsBefore, tempoSimuladoMin: Math.round((now - startedAt) / 60_000), resolvidosAcumulado: resolved, coberturaAcumulada: `${((100 * resolved) / TOTAL).toFixed(1)}%` });
      if (!["INCOMPLETE", "FAILED_PERMANENT", "PENDING"].some((s) => (counts[s] ?? 0) > 0)) break;
    }

    // ---- verificação de exatidão contra a "verdade" da fonte simulada
    const final = (await owner.query(`SELECT process_number, datajud_quality q, movement_count m, sigilo_level s FROM tracked_processes ORDER BY 1`)).rows;
    expect(final).toHaveLength(TOTAL);
    let falseAbsent = 0, falseData = 0, sigiloWithMovements = 0, wrongMovementCount = 0;
    for (const r of final) {
      const t = truth.get(r.process_number)!;
      if (t === "DATA" && r.q === "NOT_FOUND") falseAbsent += 1;
      if (t === "ABSENT" && (r.q === "CONCLUSIVE" || r.q === "PARTIAL")) falseData += 1;
      if (t === "SIGILO" && r.m > 0) sigiloWithMovements += 1;
      if (t === "DATA" && r.q === "CONCLUSIVE" && r.m !== movs.get(r.process_number)) wrongMovementCount += 1;
    }
    expect({ falseAbsent, falseData, sigiloWithMovements, wrongMovementCount, degradations }).toEqual({ falseAbsent: 0, falseData: 0, sigiloWithMovements: 0, wrongMovementCount: 0, degradations: 0 });

    // nada some: cada um dos 78 tem um estado explícito na última execução que o tocou
    const last = (await owner.query(`SELECT t.process_number, t.datajud_quality q, t.last_item_status s FROM tracked_processes t`)).rows;
    expect(last.every((r) => r.s !== null)).toBe(true);

    const truthCounts = { comDados: [...truth.values()].filter((v) => v === "DATA").length, ausentesNaFonte: [...truth.values()].filter((v) => v === "ABSENT").length, sigilosos: [...truth.values()].filter((v) => v === "SIGILO").length };
    const quality = Object.fromEntries((await owner.query(`SELECT datajud_quality q, count(*)::int n FROM tracked_processes GROUP BY 1`)).rows.map((r) => [r.q, r.n]));
    const okCalls = attemptsLog.filter((a) => a.ok).length;
    const metrics = {
      AVISO: "SIMULADO: nenhuma fonte externa foi consultada; o modelo de falhas é hipótese, não medição.",
      seed: SEED,
      processosDescobertos: TOTAL,
      verdadeDaFonteSimulada: truthCounts,
      modeloDeFalhas: { janelasDeCargaAlta: "30% (p=0,70 de falha por consulta); demais janelas p=0,15", mix: failureKinds },
      rodadas: rounds,
      estadoFinalPorQualidade: quality,
      cobertura: `${(((quality.CONCLUSIVE ?? 0) + (quality.NOT_FOUND ?? 0)) / TOTAL * 100).toFixed(1)}% (resposta conclusiva da fonte)`,
      completudeDosExistentes: `${(((final.filter((r) => truth.get(r.process_number) === "DATA" && r.q === "CONCLUSIVE").length) / truthCounts.comDados) * 100).toFixed(1)}%`,
      consultasTotais: sim.calls,
      consultasBemSucedidas: okCalls,
      taxaDeSucessoPorConsulta: `${((okCalls / sim.calls) * 100).toFixed(1)}%`,
      consultasPorProcesso: +(sim.calls / TOTAL).toFixed(2),
      degradacoesDeResultadoConclusivo: degradations,
      falsosAusentes: falseAbsent,
      falsosComDados: falseData,
      movimentosDeSigilosoPersistidos: sigiloWithMovements,
      concorrenciaMaxima: 1,
    };
    console.info("METRICAS_E10_SIMULADAS " + JSON.stringify(metrics));
    if (process.env.COLLECTION_METRICS_OUT) writeFileSync(process.env.COLLECTION_METRICS_OUT, JSON.stringify(metrics, null, 2));
    expect(Number.parseFloat(String(metrics.cobertura))).toBeGreaterThan(90);
  }, 180_000);
});
