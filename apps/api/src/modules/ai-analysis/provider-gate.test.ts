import { describe, expect, it } from "vitest";
import { ProviderGate, ProviderGateError } from "./provider-gate";

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

describe("portão das chamadas ao provedor", () => {
  it("mesmo pedido em andamento: uma única chamada, os dois recebem o mesmo resultado", async () => {
    const gate = new ProviderGate({ maxConcurrent: 2, callsPerMinute: 10 });
    const d = deferred<string>();
    let calls = 0;
    const task = () => {
      calls += 1;
      return d.promise;
    };
    const a = gate.run("t:h", task);
    const b = gate.run("t:h", task);
    d.resolve("ok");
    expect(await a).toEqual({ value: "ok", joined: false });
    expect(await b).toEqual({ value: "ok", joined: true });
    expect(calls).toBe(1);
  });

  it("acima da concorrência: recusa sem chamar e libera quando termina", async () => {
    const gate = new ProviderGate({ maxConcurrent: 1, callsPerMinute: 10 });
    const d = deferred<number>();
    const first = gate.run("a", () => d.promise);
    await expect(gate.run("b", async () => 2)).rejects.toMatchObject({ code: "LIMITE_DE_CONCORRENCIA" });
    d.resolve(1);
    await first;
    await expect(gate.run("b", async () => 2)).resolves.toEqual({ value: 2, joined: false });
  });

  it("acima da vazão por minuto: recusa com o tempo de espera; falhas também contam", async () => {
    let now = 0;
    const gate = new ProviderGate({ maxConcurrent: 5, callsPerMinute: 2 }, () => now);
    await gate.run("a", async () => 1);
    await expect(gate.run("b", async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    now = 20_000;
    const err = await gate.run("c", async () => 3).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderGateError);
    expect(err).toMatchObject({ code: "LIMITE_POR_MINUTO", retryAfterSeconds: 40 });
    now = 60_001;
    await expect(gate.run("c", async () => 3)).resolves.toMatchObject({ value: 3 });
  });
});
