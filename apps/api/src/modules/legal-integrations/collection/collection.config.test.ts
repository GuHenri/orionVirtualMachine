import { describe, expect, it } from "vitest";
import { loadCollectionConfig } from "./collection.config";
import { DEFAULT_COLLECTION_CONFIG } from "./collection.orchestrator";

const env = (e: Record<string, string>) => e as NodeJS.ProcessEnv;

describe("loadCollectionConfig", () => {
  it("tudo desligado e com valores conservadores por padrão", () => {
    const c = loadCollectionConfig(env({}));
    expect([c.workerEnabled, c.apiEnabled]).toEqual([false, false]);
    expect(c.collection).toEqual(DEFAULT_COLLECTION_CONFIG);
    expect(c.idleMs).toBe(5_000);
  });

  it("os interruptores só ligam com valor explícito", () => {
    expect(loadCollectionConfig(env({ WORKER_COLLECTION: "1" })).workerEnabled).toBe(true);
    expect(loadCollectionConfig(env({ WORKER_COLLECTION: "true" })).workerEnabled).toBe(true);
    expect(loadCollectionConfig(env({ WORKER_COLLECTION: "yes" })).workerEnabled).toBe(false);
    expect(loadCollectionConfig(env({ COLLECTION_ENABLED: "true" })).apiEnabled).toBe(true);
    expect(loadCollectionConfig(env({ COLLECTION_ENABLED: "1" })).apiEnabled).toBe(false);
  });

  it("aplica o intervalo, o disjuntor e as tentativas configurados", () => {
    const c = loadCollectionConfig(
      env({ DATAJUD_MIN_INTERVAL_MS: "10000", COLLECTION_BREAKER_THRESHOLD: "5", COLLECTION_BREAKER_COOLDOWN_MS: "60000", COLLECTION_ITEM_MAX_ATTEMPTS: "2", COLLECTION_REFRESH_HOURS: "48" }),
    );
    expect(c.collection.datajudMinIntervalMs).toBe(10_000);
    expect(c.collection.breaker).toMatchObject({ failureThreshold: 5, cooldownMs: 60_000 });
    expect(c.collection.itemRetry.maxAttempts).toBe(2);
    expect(c.collection.refreshHours).toBe(48);
  });

  it("teto do disjuntor nunca fica abaixo do tempo base", () => {
    const c = loadCollectionConfig(env({ COLLECTION_BREAKER_COOLDOWN_MS: "600000", COLLECTION_BREAKER_MAX_COOLDOWN_MS: "1000" }));
    expect(c.collection.breaker.maxCooldownMs).toBe(600_000);
  });

  it.each([
    ["DATAJUD_MIN_INTERVAL_MS", "-1"],
    ["DATAJUD_MIN_INTERVAL_MS", "abc"],
    ["COLLECTION_BREAKER_THRESHOLD", "0"],
    ["COLLECTION_ITEM_MAX_ATTEMPTS", "99"],
    ["COLLECTION_IDLE_MS", "10"],
  ])("rejeita %s=%s na partida", (k, v) => {
    expect(() => loadCollectionConfig(env({ [k]: v }))).toThrow();
  });
});
