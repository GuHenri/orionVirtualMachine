import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { startPersistentScratchPostgres } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { CollectionOrchestrator } from "../src/modules/legal-integrations/collection/collection.orchestrator";
import { CollectionRunsRepository } from "../src/modules/legal-integrations/collection/collection-runs.repository";
import { datajudHit, datajudResult } from "../src/modules/legal-integrations/collection/collection.fixtures";
import { PgCollectionWorkStore } from "../src/modules/legal-integrations/collection/pg-collection.store";

/**
 * Banco descartável PERSISTENTE (apenas para validações locais longas): uma interrupção do processo não perde os
 * resultados conclusivos nem o estado da execução, e a retomada usa o número CNJ normalizado. Sem rede.
 */
const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const cnj = (seq: number) => `${String(seq).padStart(7, "0")}002026807${"0001"}`;
const base = mkdtempSync(path.join(os.tmpdir(), "juridico-persist-test-"));
const dir = path.join(base, "pgdata");

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("persistência do banco descartável e retomada após interrupção", () => {
  it("resultados conclusivos e estado da execução sobrevivem à parada do banco; a retomada consulta só o que falta", async () => {
    const calls = new Map<string, number>();
    const source = {
      async searchByNumber(n: string) {
        calls.set(n, (calls.get(n) ?? 0) + 1);
        return datajudResult({ processos: [datajudHit({ numeroProcesso: n })], numero: n });
      },
    };
    const discovery = {
      fetchPage: async () => ({ processes: [1, 2, 3, 4, 5].map((i) => ({ numero: cnj(i), ultimaPublicacao: "2026-11-01" })), descartados: 0, totalNaFonte: 5, totalTruncado: false, proximaPagina: null, janelaEsgotada: false, failure: null }),
    };
    const cfg = { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 };
    const clock = { now: () => Date.now(), sleep: async () => undefined };

    // ---- 1ª sessão: descobre e consulta 2 de 5, depois o banco é parado (interrupção)
    let db = await startPersistentScratchPostgres(dir);
    expect(db.reused).toBe(false);
    await runMigrations(db.ownerUrl);
    let owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    await owner.query(`INSERT INTO tenants (id, slug, name) VALUES ($1,'p','P')`, [TENANT]);
    let appPool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
    let wpool = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
    const { run } = await new CollectionRunsRepository(appPool).start({ tenantId: TENANT, userId: undefined as unknown as string }, { numeroOab: "00000", ufOab: "DF", modo: "FULL", itensPorPagina: 100 });
    const o1 = new CollectionOrchestrator({ store: new PgCollectionWorkStore(wpool), workerId: "s1", clock, datajud: source, discovery, config: cfg });
    await o1.runOnce(); // descoberta
    await o1.runOnce();
    await o1.runOnce();
    const before = (await owner.query(`SELECT process_number, md5(snapshot::text) h FROM tracked_processes WHERE snapshot IS NOT NULL ORDER BY 1`)).rows;
    expect(before).toHaveLength(2);
    await Promise.allSettled([owner.end(), appPool.end(), wpool.end()]);
    await db.stop();

    // ---- 2ª sessão: mesmo diretório; tudo continua lá
    db = await startPersistentScratchPostgres(dir);
    expect(db.reused).toBe(true);
    await runMigrations(db.ownerUrl); // idempotente
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = new pg.Pool({ connectionString: db.appUrl, max: 2 });
    wpool = new pg.Pool({ connectionString: db.workerUrl, max: 2 });
    const after = (await owner.query(`SELECT process_number, md5(snapshot::text) h FROM tracked_processes WHERE snapshot IS NOT NULL ORDER BY 1`)).rows;
    expect(after).toEqual(before); // resultados conclusivos intactos
    expect((await owner.query(`SELECT status FROM collection_runs WHERE id=$1`, [run.id])).rows[0].status).toBe("RUNNING");

    // o worker novo retoma a MESMA execução (sem repetir a descoberta nem as consultas já feitas)
    const o2 = new CollectionOrchestrator({ store: new PgCollectionWorkStore(wpool), workerId: "s2", clock, datajud: source, discovery: { fetchPage: async () => { throw new Error("descoberta nao deve repetir"); } }, config: cfg });
    await o2.runUntilIdle();
    expect(calls.size).toBe(5);
    expect([...calls.values()].every((c) => c === 1)).toBe(true);
    expect((await owner.query(`SELECT status FROM collection_runs WHERE id=$1`, [run.id])).rows[0].status).toBe("COMPLETED");
    await Promise.allSettled([owner.end(), appPool.end(), wpool.end()]);
    await db.stop();
    expect(existsSync(`${dir}.creds.json`)).toBe(true);
  }, 240_000);
});
