import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { DjenClient } from "../../api/src/modules/legal-integrations/djen.client";
import type { LabConfig } from "../../api/src/modules/legal-integrations/lab.config";
import { loadRelayConfig, type RelayConfig } from "../src/config";
import { createRelay, createUpstream } from "../src/relay";

const base: RelayConfig = { ...loadRelayConfig({}), port: 0, host: "127.0.0.1" };
const servers: Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); });

async function start(cfg: RelayConfig = base, upstream = createUpstream(cfg)): Promise<string> {
  const s = createRelay(cfg, upstream);
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
const lab = (origin: string): LabConfig => ({
  enabled: true, datajudUrl: "x", datajudTimeoutMs: 1000, jurisprudenciaUrl: "x", jurisprudenciaTimeoutMs: 1000,
  djenUrl: `${origin}/api/v1/comunicacao`, djenTimeoutMs: 5000, maxRetries: 0,
});

describe("djen-relay com o DjenClient real e o DJEN simulado", () => {
  it("coleta paginada por OAB devolve tudo, deduplicado e completo", async () => {
    const c = new DjenClient(lab(await start()));
    const r = await c.collect({ numeroOab: "12345", ufOab: "DF" }, { pausaMs: 0 });
    expect(r.completa).toBe(true);
    expect(r.coletadas).toBe(23);
    expect(r.paginasConsultadas).toBe(5);
    expect(r.comunicacoes[0]!.advogados[0]).toMatchObject({ oab: "12345", uf: "DF" });
    expect(r.comunicacoes.every((x) => x.tribunal === "TJDFT")).toBe(true);
  });

  it("página de 100 (cadastro OAB) cabe em uma requisição", async () => {
    const r = await new DjenClient(lab(await start())).collect({ numeroOab: "12345", ufOab: "DF" }, { itensPorPagina: 100, maxPaginas: 1, pausaMs: 0 });
    expect(r.coletadas).toBe(23);
    expect(r.completa).toBe(true);
  });

  it("repassa 403 (restrição geográfica) como FORBIDDEN, sem mascarar", async () => {
    const r = await new DjenClient(lab(await start())).search({ numeroOab: "40300", ufOab: "DF" });
    expect(r.upstream.failure?.code).toBe("FORBIDDEN");
  });

  it("repassa 429 com Retry-After da fonte", async () => {
    const r = await new DjenClient(lab(await start())).search({ numeroOab: "42900", ufOab: "DF" });
    expect(r.upstream.failure?.code).toBe("RATE_LIMITED");
    expect(r.upstream.retryAfterMs).toBe(60_000);
  });

  it("OAB sem resultados e rota do último envio funcionam", async () => {
    const c = new DjenClient(lab(await start()));
    expect((await c.search({ numeroOab: "99999", ufOab: "DF" })).comunicacoes).toHaveLength(0);
    expect((await c.ultimoEnvio()).dataUltimoEnvio).toBe("05/12/2026");
  });

  it("janela própria do relay devolve 429 antes de tocar a fonte", async () => {
    let calls = 0;
    const origin = await start({ ...base, windowLimit: 2 }, async () => { calls += 1; return { status: 200, headers: {}, body: { count: 0, items: [] } }; });
    const c = new DjenClient(lab(origin));
    await c.search({ numeroOab: "1", ufOab: "DF" });
    await c.search({ numeroOab: "1", ufOab: "DF" });
    const r = await c.search({ numeroOab: "1", ufOab: "DF" });
    expect(r.upstream.failure?.code).toBe("RATE_LIMITED");
    expect(calls).toBe(2);
  });

  it("recusa rota, método, parâmetro e tribunal fora da lista", async () => {
    const o = await start();
    expect((await fetch(`${o}/api/v1/outra`)).status).toBe(404);
    expect((await fetch(`${o}/api/v1/comunicacao?siglaTribunal=TJDFT&x=1`)).status).toBe(400);
    expect((await fetch(`${o}/api/v1/comunicacao?siglaTribunal=TJSP&numeroOab=1&ufOab=SP`)).status).toBe(400);
    expect((await fetch(`${o}/api/v1/comunicacao`, { method: "POST" })).status).toBe(405);
    expect((await fetch(`${o}/health`)).status).toBe(200);
  });
});

describe("modo real", () => {
  it("não liga sem DJEN_REAL_ACK", () => {
    expect(() => loadRelayConfig({ DJEN_UPSTREAM: "real" })).toThrow(/DJEN_REAL_ACK/);
    expect(loadRelayConfig({ DJEN_UPSTREAM: "real", DJEN_REAL_ACK: "ok" }).upstream).toBe("real");
    expect(loadRelayConfig({}).upstream).toBe("mock");
  });

  it("repassa status, cabeçalhos de taxa e corpo da fonte", async () => {
    const seen: string[] = [];
    const fake = (async (u: string) => {
      seen.push(u);
      return new Response(JSON.stringify({ count: 0, items: [] }), { status: 429, headers: { "retry-after": "60", "x-ratelimit-limit": "20", "x-ratelimit-remaining": "0" } });
    }) as unknown as typeof fetch;
    const cfg = loadRelayConfig({ DJEN_UPSTREAM: "real", DJEN_REAL_ACK: "ok" });
    const o = await start({ ...cfg, port: 0, host: "127.0.0.1" }, createUpstream(cfg, fake));
    const res = await fetch(`${o}/api/v1/comunicacao?siglaTribunal=TJDFT&numeroOab=1&ufOab=DF`);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(seen[0]).toBe("https://comunicaapi.pje.jus.br/api/v1/comunicacao?siglaTribunal=TJDFT&numeroOab=1&ufOab=DF");
  });
});
