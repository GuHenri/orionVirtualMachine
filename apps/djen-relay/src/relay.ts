import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { RelayConfig } from "./config";
import { mockDjen, type MockReply } from "./mock";

const ALLOWED_PATHS = new Set(["/api/v1/comunicacao", "/api/v1/comunicacao/tribunal"]);
/** Somente os parâmetros que o DjenClient envia (OpenAPI da fonte v1.0.4). */
const ALLOWED_QUERY = new Set([
  "pagina", "itensPorPagina", "numeroOab", "ufOab", "nomeAdvogado", "numeroProcesso",
  "dataDisponibilizacaoInicio", "dataDisponibilizacaoFim", "meio", "siglaTribunal",
]);
const PASS_HEADERS = ["retry-after", "x-ratelimit-limit", "x-ratelimit-remaining"];

export type Upstream = (path: string, query: URLSearchParams) => Promise<MockReply>;

function realUpstream(cfg: RelayConfig, fetchImpl: typeof fetch = fetch): Upstream {
  return async (path, query) => {
    const rel = path.replace(/^\/api\/v1/, "");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    try {
      const res = await fetchImpl(`${cfg.realBaseUrl}${rel}?${query.toString()}`, { headers: { accept: "application/json" }, signal: controller.signal });
      const text = await res.text();
      const headers: Record<string, string> = {};
      for (const h of PASS_HEADERS) { const v = res.headers.get(h); if (v !== null) headers[h] = v; }
      let body: unknown = text;
      try { body = text ? JSON.parse(text) : undefined; } catch { /* repassa texto bruto: o DjenClient classifica INVALID_JSON */ }
      return { status: res.status, headers, body };
    } finally {
      clearTimeout(timer);
    }
  };
}

export function createUpstream(cfg: RelayConfig, fetchImpl?: typeof fetch): Upstream {
  return cfg.upstream === "real" ? realUpstream(cfg, fetchImpl) : async (p, q) => mockDjen(p, q);
}

/** Janela deslizante simples: protege a fonte mesmo que o Azure (api + worker) consulte ao mesmo tempo. */
class Window {
  private hits: number[] = [];
  constructor(private readonly limit: number, private readonly ms: number, private readonly now: () => number) {}
  take(): number | null {
    const t = this.now();
    this.hits = this.hits.filter((h) => t - h < this.ms);
    if (this.hits.length >= this.limit) return Math.ceil((this.hits[0]! + this.ms - t) / 1000);
    this.hits.push(t);
    return null;
  }
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = typeof body === "string" ? body : JSON.stringify(body ?? {});
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(text);
}

export function createRelay(cfg: RelayConfig, upstream: Upstream = createUpstream(cfg), now: () => number = Date.now): Server {
  const win = new Window(cfg.windowLimit, cfg.windowMs, now);
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://relay.local");
      if (url.pathname === "/health") return send(res, 200, { ok: true, upstream: cfg.upstream });
      if (req.method !== "GET") return send(res, 405, { message: "Método não permitido." }, { allow: "GET" });
      if (!ALLOWED_PATHS.has(url.pathname)) return send(res, 404, { message: "Rota fora da lista permitida." });
      const query = new URLSearchParams();
      for (const [k, v] of url.searchParams) {
        if (!ALLOWED_QUERY.has(k)) return send(res, 400, { message: `Parâmetro não permitido: ${k}.` });
        query.set(k, v);
      }
      // O relay atende só o TJDFT (mesmo escopo do DjenClient): qualquer outra sigla é recusada, nunca repassada.
      if (url.pathname.endsWith("/comunicacao") && query.get("siglaTribunal") !== "TJDFT") return send(res, 400, { message: "Somente siglaTribunal=TJDFT." });
      const wait = win.take();
      if (wait !== null) return send(res, 429, { message: "Relay: janela de requisições esgotada." }, { "retry-after": String(wait), "x-ratelimit-remaining": "0" });
      try {
        const r = await upstream(url.pathname, query);
        send(res, r.status, r.body, r.headers);
      } catch (err) {
        const aborted = err instanceof Error && err.name === "AbortError";
        send(res, aborted ? 504 : 502, { message: aborted ? "Tempo limite na fonte." : "Falha ao contatar a fonte." });
      }
    })();
  });
}
