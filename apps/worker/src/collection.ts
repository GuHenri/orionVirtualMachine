import type pg from "pg";
import { structuredLog } from "@juridico-ia/observability";
import { loadCollectionConfig } from "../../api/src/modules/legal-integrations/collection/collection.config";
import {
  CollectionOrchestrator,
  type LogFn,
  type ProcessDetailSource,
} from "../../api/src/modules/legal-integrations/collection/collection.orchestrator";
import type { ProcessDiscoverySource } from "../../api/src/modules/legal-integrations/collection/collection.ports";
import { DjenDiscoverySource } from "../../api/src/modules/legal-integrations/collection/discovery.djen";
import { PgCollectionWorkStore } from "../../api/src/modules/legal-integrations/collection/pg-collection.store";
import { DatajudClient, LabNotConfiguredError } from "../../api/src/modules/legal-integrations/datajud.client";
import { DjenClient } from "../../api/src/modules/legal-integrations/djen.client";
import { loadLabConfig } from "../../api/src/modules/legal-integrations/lab.config";

export type CollectionLoopOptions = {
  orchestrator: Pick<CollectionOrchestrator, "runOnce">;
  isRunning: () => boolean;
  idleMs: number;
  /** Espera após erro inesperado (rede do banco, por exemplo), para não girar em falso. */
  errorBackoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: LogFn;
};

/** Espera em fatias curtas: um pedido de parada (SIGTERM) interrompe a espera em até meio segundo. */
async function sleepWhile(ms: number, isRunning: () => boolean): Promise<void> {
  const end = Date.now() + ms;
  while (isRunning() && Date.now() < end) {
    await new Promise((r) => setTimeout(r, Math.min(500, Math.max(0, end - Date.now()))));
  }
}

/**
 * Laço da coleta. A unidade em andamento termina (e é registrada) antes de parar: uma consulta ao DataJud já
 * paga não é descartada. Sem trabalho elegível, dorme `idleMs`.
 */
export async function runCollectionLoop(o: CollectionLoopOptions): Promise<void> {
  const log = o.log ?? (() => undefined);
  const sleep = o.sleep ?? ((ms: number) => sleepWhile(ms, o.isRunning));
  while (o.isRunning()) {
    try {
      const unit = await o.orchestrator.runOnce();
      if (unit === "idle") await sleep(o.idleMs);
    } catch (err) {
      if (err instanceof LabNotConfiguredError) {
        log("error", "collection.loop.stopped", { reason: "DATAJUD_API_KEY ausente" });
        return;
      }
      log("error", "collection.loop.error", { kind: err instanceof Error ? err.name : "unknown" });
      await sleep(o.errorBackoffMs ?? 30_000);
    }
  }
}

const log: LogFn = (level, event, meta) => structuredLog(level, event, meta);

/** Chave do lock consultivo de sessão: no máximo UM laço de coleta ativo por banco (concorrência global de 1 requisição). */
const LEADER_LOCK = [20_261_117, 1] as const;

export type Leadership = { lost: () => boolean; release: () => Promise<void> };

/**
 * Tenta tornar este processo o único worker de coleta do banco. `pg_try_advisory_lock` não exige privilégio em tabela
 * nem migration (funciona com a role juridico_worker). O lock pertence à SESSÃO: se o processo cair ou a conexão for
 * encerrada, o banco o libera e outro worker assume. Devolve null se outro worker já é o líder.
 */
export async function tryAcquireCollectionLeadership(pool: pg.Pool): Promise<Leadership | null> {
  const client = await pool.connect();
  let lost = false;
  const onGone = () => {
    lost = true;
  };
  client.on("error", onGone);
  client.on("end", onGone);
  try {
    const r = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1::int, $2::int) AS ok", [...LEADER_LOCK]);
    if (!r.rows[0]?.ok) {
      client.removeListener("error", onGone);
      client.removeListener("end", onGone);
      client.release();
      return null;
    }
  } catch {
    client.removeListener("end", onGone);
    client.release(true);
    return null;
  }
  return {
    lost: () => lost,
    async release() {
      try {
        if (!lost) await client.query("SELECT pg_advisory_unlock($1::int, $2::int)", [...LEADER_LOCK]);
      } catch {
        lost = true;
      } finally {
        client.removeListener("end", onGone);
        client.removeListener("error", onGone); // o cliente volta ao pool: sem listeners acumulando entre mandatos
        client.release(lost ? true : undefined);
      }
    },
  };
}

export type CollectionDeps = {
  pool: pg.Pool;
  env?: NodeJS.ProcessEnv;
  isRunning: () => boolean;
  workerId: string;
  /** Espera do worker em standby entre tentativas de assumir a liderança. Padrão 10 s. */
  standbyMs?: number;
  /** Substituíveis em teste; em produção são os clientes reais das fontes públicas. */
  datajud?: ProcessDetailSource;
  discovery?: ProcessDiscoverySource;
};

/**
 * Inicia a coleta processual quando `WORKER_COLLECTION` está ligada (padrão: desligada). Sem a chave do DataJud
 * não há o que consultar: registra o erro e devolve, sem derrubar o worker.
 */
export async function startCollection(deps: CollectionDeps): Promise<void> {
  const env = deps.env ?? process.env;
  const runtime = loadCollectionConfig(env);
  if (!runtime.workerEnabled) return;
  const lab = loadLabConfig(env);
  if (!lab.datajudApiKey && !deps.datajud) {
    log("error", "collection.disabled", { reason: "DATAJUD_API_KEY ausente" });
    return;
  }
  // Um único líder por banco; os demais ficam em standby e assumem se o líder cair (o banco libera o lock da sessão).
  const datajud = deps.datajud ?? new DatajudClient(lab);
  const discovery = deps.discovery ?? new DjenDiscoverySource(new DjenClient(lab));
  let announcedStandby = false;
  while (deps.isRunning()) {
    const lead = await tryAcquireCollectionLeadership(deps.pool);
    if (!lead) {
      if (!announcedStandby) log("info", "collection.standby", { workerId: deps.workerId });
      announcedStandby = true;
      await sleepWhile(deps.standbyMs ?? 10_000, deps.isRunning);
      continue;
    }
    announcedStandby = false;
    const running = () => deps.isRunning() && !lead.lost();
    const orchestrator = new CollectionOrchestrator({
      store: new PgCollectionWorkStore(deps.pool),
      datajud,
      discovery,
      workerId: deps.workerId,
      config: runtime.collection,
      log,
      isStopping: () => !running(),
    });
    log("info", "collection.started", { workerId: deps.workerId });
    let fatal = false;
    try {
      await runCollectionLoop({ orchestrator, isRunning: running, idleMs: runtime.idleMs, log });
      // o laço só termina com o processo ainda ativo e a liderança intacta em erro fatal (ex.: chave ausente)
      fatal = running();
    } finally {
      const wasLost = lead.lost();
      await lead.release();
      log(wasLost ? "warn" : "info", wasLost ? "collection.leadership.lost" : "collection.stopped", { workerId: deps.workerId });
    }
    if (fatal) return;
  }
}
