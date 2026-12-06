// Worker de TESTE em processo separado (para SIGKILL real). Sem rede: DataJud e DJEN simulados. Usa a role juridico_worker.
import { appendFileSync } from "node:fs";
import pg from "pg";
import { CollectionOrchestrator } from "../../src/modules/legal-integrations/collection/collection.orchestrator";
import { datajudHit, datajudResult, movimentos } from "../../src/modules/legal-integrations/collection/collection.fixtures";
import { PgCollectionWorkStore } from "../../src/modules/legal-integrations/collection/pg-collection.store";
import { appendEvidence } from "./evidence-recorder";
import { snapshotFieldCoverage } from "./snapshot-field-coverage";

const env = process.env;
const NUMBERS = (env.NUMBERS ?? "").split(",").filter(Boolean);
const DELAY = Number(env.DELAY_MS ?? 500);
const MOVS = Number(env.MOVS ?? 5);
const calls = (o: object) => appendFileSync(env.CALLS_FILE!, `${JSON.stringify({ ...o, at: Date.now(), pid: process.pid })}\n`);
let idx = 0;

const pool = new pg.Pool({ connectionString: env.WORKER_DATABASE_URL, max: 2 });
pool.on("error", () => undefined);
const orchestrator = new CollectionOrchestrator({
  store: new PgCollectionWorkStore(pool),
  workerId: env.WORKER_ID ?? `child-${process.pid}`,
  datajud: {
    async searchByNumber(numero) {
      calls({ ev: "inicio", numero });
      const t0 = Date.now();
      await new Promise((r) => setTimeout(r, DELAY));
      const result = datajudResult({ numero, processos: [datajudHit({ numeroProcesso: numero, movimentos: movimentos(MOVS) })] });
      // evidência anonimizada, durável, ANTES de devolver o resultado ao orquestrador
      appendEvidence(env.EVIDENCE_FILE!, {
        t: new Date().toISOString(), idx: ++idx, ms: Date.now() - t0, conclusiva: true, parcial: false, falha: null, http: 200,
        httpRequests: 1, reconsultas: 0, budgetEsgotado: false, retryAfterMs: null, total: result.total, movimentos: MOVS,
        cobertura: snapshotFieldCoverage(result.processos),
      });
      calls({ ev: "fim", numero });
      return result;
    },
  },
  discovery: {
    fetchPage: async () => {
      if (env.DISCOVERY_FORBIDDEN === "1") throw new Error("descoberta nao deve repetir");
      calls({ ev: "descoberta" });
      return { processes: NUMBERS.map((numero) => ({ numero, ultimaPublicacao: "2026-11-01" })), descartados: 0, totalNaFonte: NUMBERS.length, totalTruncado: false, proximaPagina: null, janelaEsgotada: false, failure: null };
    },
  },
  config: { datajudMinIntervalMs: 0, discoveryMinIntervalMs: 0 },
});

orchestrator
  .runUntilIdle()
  .then(() => pool.end())
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
