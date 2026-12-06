import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { startScratchPostgres, type ScratchDb } from "@juridico-ia/testing";
import { runMigrations } from "../src/database/migrator";
import { CollectionOrchestrator } from "../src/modules/legal-integrations/collection/collection.orchestrator";
import { CollectionRunsRepository } from "../src/modules/legal-integrations/collection/collection-runs.repository";
import { datajudHit, datajudResult, PARTIAL_SHARDS } from "../src/modules/legal-integrations/collection/collection.fixtures";
import { PgCollectionWorkStore } from "../src/modules/legal-integrations/collection/pg-collection.store";
import type { DatajudResult } from "../src/modules/legal-integrations/datajud.client";

/**
 * PRESERVACAO DO RESULTADO CONCLUSIVO (deterministico, SINTETICO).
 * Nenhuma fonte externa e consultada. O snapshot abaixo e uma fixture SINTETICA com a mesma FORMA e o mesmo tamanho
 * (18 movimentos) que a validacao real observou; NAO contem dado real e nao prova quais campos o DataJud preenche.
 * Executa no PostgreSQL descartavel, com a role juridico_worker (sem grants em tabelas), as funcoes SECURITY DEFINER e
 * a RLS reais; cada "reinicio" cria um novo pool, novo store e novo orquestrador com outro workerId.
 */
const NUMERO = "00000000020268070001";
const OAB = { numeroOab: "00000", ufOab: "DF", modo: "FULL" as const, itensPorPagina: 100 as const };

const mov = (i: number) => ({
  codigo: 100 + i,
  nome: `Movimento ${i}`,
  dataHora: `2026-03-${String((i % 27) + 1).padStart(2, "0")}T10:00:00.000Z`,
  complementosTabelados: [{ codigo: 2, descricao: "tipo_de_distribuicao", valor: 1, nome: "sorteio" }],
  orgaoJulgador: { codigo: 7, nome: "Vara Sintetica" },
});
const conclusive = (over: Record<string, unknown> = {}): DatajudResult =>
  datajudResult({
    numero: NUMERO,
    processos: [
      datajudHit({
        numeroProcesso: NUMERO,
        classe: { codigo: 436, nome: "Procedimento Comum" },
        assuntos: [{ codigo: 899, nome: "Obrigacoes" }],
        orgaoJulgador: { codigo: 7, nome: "Vara Sintetica", codigoMunicipioIBGE: 5300108 },
        dataAjuizamento: "2025-01-10T00:00:00.000Z",
        dataHoraUltimaAtualizacao: "2026-10-01T00:00:00.000Z",
        "@timestamp": "2026-10-02T00:00:00.000Z",
        movimentos: Array.from({ length: 18 }, (_, i) => mov(i)),
        ...over,
      }),
    ],
  });

type Scenario = { nome: string; result: DatajudResult; mudaEstado?: boolean };
const SCENARIOS: Scenario[] = [
  { nome: "TIMEOUT", result: datajudResult({ numero: NUMERO, failure: "TIMEOUT" }) },
  { nome: "RATE_LIMITED (429)", result: datajudResult({ numero: NUMERO, failure: "RATE_LIMITED" }) },
  { nome: "BAD_GATEWAY", result: datajudResult({ numero: NUMERO, failure: "BAD_GATEWAY" }) },
  { nome: "UNAUTHORIZED (permanente)", result: datajudResult({ numero: NUMERO, failure: "UNAUTHORIZED" }) },
  { nome: "particao rejeitada sem resultados", result: datajudResult({ numero: NUMERO, processos: [], total: 0, parcial: PARTIAL_SHARDS }) },
  {
    nome: "particao rejeitada com parte dos movimentos",
    result: datajudResult({ numero: NUMERO, processos: [datajudHit({ numeroProcesso: NUMERO, movimentos: [mov(0), mov(1), mov(2)] })], total: 1, parcial: PARTIAL_SHARDS }),
  },
  { nome: "total maior que o recebido (truncado)", result: datajudResult({ numero: NUMERO, total: 5 }) },
  { nome: "fonte responde vazio apos haver dados", result: datajudResult({ numero: NUMERO, processos: [], total: 0 }) },
  { nome: "fonte devolve registro mais antigo", result: conclusive({ dataHoraUltimaAtualizacao: "2026-01-01T00:00:00.000Z" }) },
];

describe("preservacao do resultado conclusivo (sintetico, PostgreSQL descartavel)", () => {
  let db: ScratchDb;
  let owner: pg.Client;
  let appPool: pg.Pool;
  const pools: pg.Pool[] = [];
  const closed: Promise<void>[] = [];

  /** Todo pool do teste passa por aqui, para o encerramento esperar cada conexao fechar de fato. */
  function trackedPool(connectionString: string, max: number) {
    const pool = new pg.Pool({ connectionString, max });
    pool.on("connect", (client) => closed.push(new Promise<void>((done) => client.once("end", () => done()))));
    pools.push(pool);
    return pool;
  }

  beforeAll(async () => {
    db = await startScratchPostgres();
    await runMigrations(db.ownerUrl);
    owner = new pg.Client({ connectionString: db.ownerUrl });
    await owner.connect();
    appPool = trackedPool(db.appUrl, 2);
  }, 180_000);
  afterAll(async () => {
    await Promise.allSettled([owner?.end(), ...pools.map((p) => p.end())]);
    // pool.end() resolve antes de o socket fechar; parar o banco nessa janela gera erro 57P01 sem tratamento
    await Promise.race([Promise.all(closed), new Promise((r) => setTimeout(r, 5_000))]);
    await db?.stop();
  });

  /** "Reinicio do worker": novo pool com a role juridico_worker, novo store, novo orquestrador, novo workerId. */
  function startWorker(datajud: DatajudResult | ((n: string) => Promise<DatajudResult>)) {
    const pool = trackedPool(db.workerUrl, 2);
    let t = 1_700_000_000_000;
    const orchestrator = new CollectionOrchestrator({
      store: new PgCollectionWorkStore(pool),
      workerId: `w-${randomUUID().slice(0, 8)}`,
      clock: { now: () => t, sleep: async (ms) => void (t += ms) },
      random: () => 0.5,
      datajud: { searchByNumber: typeof datajud === "function" ? datajud : async () => datajud },
      discovery: {
        fetchPage: async () => ({ processes: [{ numero: NUMERO, ultimaPublicacao: "2026-11-01" }], descartados: 0, totalNaFonte: 1, totalTruncado: false, proximaPagina: null, janelaEsgotada: false, failure: null }),
      },
      config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 },
    });
    return { orchestrator, pool };
  }

  async function newTenant() {
    const id = randomUUID();
    await owner.query(`INSERT INTO tenants (id, slug, name) VALUES ($1,$2,'T')`, [id, `t-${id.slice(0, 8)}`]);
    return id;
  }
  const state = async (tenant: string) =>
    (await owner.query(
      `SELECT datajud_quality, movement_count, source_updated_at, source_timestamp, sigilo_level, snapshot::text AS snap, md5(snapshot::text) AS h
       FROM tracked_processes WHERE tenant_id=$1 AND process_number=$2`,
      [tenant, NUMERO],
    )).rows[0];
  async function seedConclusive(tenant: string) {
    const repo = new CollectionRunsRepository(appPool);
    await repo.start({ tenantId: tenant, userId: undefined as unknown as string }, OAB);
    await startWorker(conclusive()).orchestrator.runUntilIdle();
    const s = await state(tenant);
    expect(s.datajud_quality).toBe("CONCLUSIVE");
    return s;
  }

  it("grava o snapshot conclusivo com os campos normalizados (fixture sintetica)", async () => {
    const tenant = await newTenant();
    const s = await seedConclusive(tenant);
    expect(s.movement_count).toBe(18);
    const p = JSON.parse(s.snap)[0];
    expect(p.classe).toBe("Procedimento Comum");
    expect(p.classeCodigo).toBe(436);
    expect(p.assuntosDetalhe).toEqual([{ codigo: 899, nome: "Obrigacoes" }]);
    expect(p.orgaoJulgadorCodigo).toBe(7);
    expect(p.orgaoJulgadorCodigoMunicipioIBGE).toBe(5300108);
    expect(p.timestamp).toBe("2026-10-02T00:00:00.000Z");
    expect(p.movimentos).toHaveLength(18);
    expect(p.movimentos[0].complementos[0]).toMatchObject({ codigo: 2, nome: "sorteio" });
    expect(p.movimentos[0].orgaoJulgador).toEqual({ codigo: 7, nome: "Vara Sintetica" });
    expect(p.restritoPorSigilo).toBe(false);
    expect(JSON.stringify(p)).not.toContain('"raw"');
  });

  for (const sc of SCENARIOS) {
    it(`falha posterior apos reinicio do worker nao altera o conclusivo: ${sc.nome}`, async () => {
      const tenant = await newTenant();
      const before = await seedConclusive(tenant);

      // 2a execucao com OUTRO processo worker (reinicio); a fonte agora falha / devolve algo pior
      await new CollectionRunsRepository(appPool).start({ tenantId: tenant, userId: undefined as unknown as string }, OAB);
      await startWorker(sc.result).orchestrator.runUntilIdle();

      const after = await state(tenant);
      expect(after.datajud_quality).toBe("CONCLUSIVE");
      expect(after.h).toBe(before.h); // JSON do snapshot byte a byte identico
      expect(after.movement_count).toBe(before.movement_count);
      expect(after.source_updated_at).toBe(before.source_updated_at);
      expect(after.source_timestamp).toBe(before.source_timestamp);
    });
  }

  it("queda do worker no meio de uma consulta + reinicio + falha: o conclusivo continua identico e o item e retomado", async () => {
    const tenant = await newTenant();
    const before = await seedConclusive(tenant);
    const { run } = await new CollectionRunsRepository(appPool).start({ tenantId: tenant, userId: undefined as unknown as string }, OAB);

    // worker A: descobre, reivindica o item e "morre" sem registrar (lease fica ativo)
    const a = startWorker(async () => {
      throw new Error("nunca chamado: o worker cai antes");
    });
    const storeA = new PgCollectionWorkStore(a.pool);
    const claimedRun = await storeA.claimRun("w-A", 300);
    expect(claimedRun?.runId).toBe(run.id);
    await storeA.recordDiscovery(claimedRun!, "w-A", {
      processes: [{ numero: NUMERO, ultimaPublicacao: "2026-11-01" }],
      state: { paginasConsultadas: 1 },
      done: true,
      refreshHours: 24,
      leaseSeconds: 300,
    });
    const item = await storeA.claimItem("w-A", 60);
    expect(item?.processNumber).toBe(NUMERO);
    expect((await owner.query(`SELECT status FROM collection_items WHERE id=$1`, [item!.itemId])).rows[0].status).toBe("RUNNING");
    await a.pool.end(); // "SIGKILL": conexoes caem, nada e registrado

    // enquanto o lease esta ativo ninguem mais pega o item
    const b0 = startWorker(conclusive());
    expect(await b0.orchestrator.runOnce()).toBe("idle");

    // lease expira; worker B (novo processo) reivindica e a fonte falha
    await owner.query(`UPDATE collection_items SET locked_until = now() - interval '1 second' WHERE id=$1`, [item!.itemId]);
    await startWorker(datajudResult({ numero: NUMERO, failure: "TIMEOUT" })).orchestrator.runUntilIdle();

    const it = (await owner.query(`SELECT status, attempts, last_failure_code FROM collection_items WHERE id=$1`, [item!.itemId])).rows[0];
    expect(it.status).toBe("INCOMPLETE");
    expect(it.last_failure_code).toBe("TIMEOUT");
    const after = await state(tenant);
    expect(after.h).toBe(before.h);
    expect(after.datajud_quality).toBe("CONCLUSIVE");

    // o worker A "zumbi" nao consegue registrar por cima: nao e mais dono do lease
    const zombie = new PgCollectionWorkStore(trackedPool(db.workerUrl, 1));
    await expect(
      zombie.recordOutcome(item!.itemId, "w-A", {
        outcome: { status: "CONCLUSIVE_NOT_FOUND", retryable: false, haltRun: false, reason: null, failureCode: null, httpStatus: 200, candidate: null },
        decision: { action: "REPLACE", reason: "zumbi", anomaly: null },
        retryDelayMs: null,
        durationMs: 1,
        pause: null,
      }),
    ).rejects.toThrow();
    expect((await state(tenant)).h).toBe(before.h);
  });

  it("queda do worker NO MEIO da chamada ao DataJud (fonte simulada): conexoes caem, o lease expira e outro worker retoma sem alterar o conclusivo", async () => {
    const tenant = await newTenant();
    const before = await seedConclusive(tenant);
    await new CollectionRunsRepository(appPool).start({ tenantId: tenant, userId: undefined as unknown as string }, OAB);

    let release!: (r: DatajudResult) => void;
    let inFlight!: () => void;
    const started = new Promise<void>((r) => (inFlight = r));
    const hung = new Promise<DatajudResult>((r) => (release = r));
    const a = startWorker(async () => {
      inFlight(); // a requisicao HTTP "saiu" e nunca volta
      return hung;
    });
    const running = a.orchestrator.runUntilIdle().catch(() => "caiu");
    await started;
    expect((await owner.query(`SELECT status FROM collection_items WHERE tenant_id=$1 AND status='RUNNING'`, [tenant])).rows).toHaveLength(1);
    await a.pool.end(); // "SIGKILL": o processo some com a chamada em andamento
    release(conclusive({ dataHoraUltimaAtualizacao: "2026-01-01T00:00:00.000Z" })); // resposta tardia: ninguem a registra
    await running;

    expect((await state(tenant)).h).toBe(before.h);
    await owner.query(`UPDATE collection_items SET locked_until = now() - interval '1 second' WHERE tenant_id=$1 AND status='RUNNING'`, [tenant]);
    await startWorker(datajudResult({ numero: NUMERO, failure: "TIMEOUT" })).orchestrator.runUntilIdle();
    expect((await owner.query(`SELECT status FROM collection_items WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 1`, [tenant])).rows[0].status).toBe("INCOMPLETE");
    expect((await state(tenant)).h).toBe(before.h);
  });

  it("a mesma fonte sem mudanca apenas confirma (TOUCH): conteudo identico", async () => {
    const tenant = await newTenant();
    const before = await seedConclusive(tenant);
    await new CollectionRunsRepository(appPool).start({ tenantId: tenant, userId: undefined as unknown as string }, OAB);
    await startWorker(conclusive()).orchestrator.runUntilIdle();
    const after = await state(tenant);
    expect(after.h).toBe(before.h);
  });

  it("RLS e privilegios: o worker nao le tabelas e nenhum tenant enxerga o snapshot de outro", async () => {
    const t1 = await newTenant();
    const t2 = await newTenant();
    await seedConclusive(t1);
    const worker = new pg.Client({ connectionString: db.workerUrl });
    await worker.connect();
    await expect(worker.query(`SELECT 1 FROM tracked_processes`)).rejects.toMatchObject({ code: "42501" });
    await expect(worker.query(`SELECT app_private.purge_collection_data($1, now(), now(), now())`, [t1])).rejects.toMatchObject({ code: "42501" });
    await worker.end();

    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    await app.query("BEGIN");
    await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [t2]);
    expect((await app.query(`SELECT count(*)::int n FROM tracked_processes WHERE process_number=$1`, [NUMERO])).rows[0].n).toBe(0);
    await app.query("ROLLBACK");
    await app.end();
  });
});
