export type UpstreamFailureCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR"
  | "BAD_GATEWAY"
  | "UNAVAILABLE"
  | "GATEWAY_TIMEOUT"
  | "TIMEOUT"
  | "NETWORK"
  | "HTTP_ERROR"
  | "INVALID_JSON";

export type UpstreamFailure = { code: UpstreamFailureCode; message: string };

export type UpstreamResult = {
  /** Status HTTP real devolvido pela fonte; null em timeout/falha de rede. */
  httpStatus: number | null;
  durationMs: number;
  attempts: number;
  /** Corpo interpretado quando JSON válido. */
  body: unknown;
  /** Corpo textual original (truncado só em respostas de erro). */
  rawText: string;
  failure?: UpstreamFailure;
  /** Cabeçalhos x-ratelimit-* quando a fonte os informa. */
  rateLimit?: { limit: number | null; remaining: number | null };
  /** `Retry-After` (convertido para ms) informado pela fonte em 429/503; null se ausente ou ilegível. */
  retryAfterMs?: number | null;
  /** O prazo-limite (`deadlineAt`) impediu uma nova tentativa ou encurtou o tempo limite de uma requisição. */
  deadlineHit?: boolean;
};

export type FetchLike = typeof fetch;

export type UpstreamRequest = {
  url: string;
  /** Padrão POST (JSON no corpo); GET envia `query` na URL e não tem corpo. */
  method?: "GET" | "POST";
  query?: Record<string, string | number>;
  headers: Record<string, string>;
  payload?: unknown;
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs?: number;
  fetchImpl?: FetchLike;
  /** Instante (epoch ms) em que o orçamento total acaba: nenhuma requisição ou espera passa dele. */
  deadlineAt?: number;
  /** Maior `Retry-After` aceito como espera interna; acima disso não há nova tentativa interna. Padrão 30 s. */
  maxRetryAfterWaitMs?: number;
  /** Não guardar o texto bruto de respostas bem-sucedidas (o corpo já está interpretado em `body`). */
  discardRawOnSuccess?: boolean;
};

/** Interpreta `Retry-After` (segundos inteiros ou data HTTP). Valores ilegíveis viram null; datas passadas, 0. */
export function parseRetryAfter(value: string | null, nowMs: number = Date.now()): number | null {
  if (value === null) return null;
  const v = value.trim();
  if (/^[0-9]{1,9}$/.test(v)) return Number(v) * 1000;
  if (!/[A-Za-z]/.test(v)) return null; // data HTTP sempre tem letras; números negativos ou soltos não são Retry-After
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - nowMs) : null;
}

export const DEFAULT_MAX_RETRY_AFTER_WAIT_MS = 30_000;

const ERROR_BODY_LIMIT = 20_000;
const RETRYABLE = new Set([429, 502, 503, 504]);

const STATUS_FAILURES: Record<number, UpstreamFailure> = {
  400: { code: "BAD_REQUEST", message: "A fonte rejeitou a consulta (400): parâmetros inválidos." },
  401: { code: "UNAUTHORIZED", message: "A fonte recusou a autenticação (401): chave de API ausente, inválida ou expirada." },
  403: { code: "FORBIDDEN", message: "A fonte negou o acesso (403)." },
  429: { code: "RATE_LIMITED", message: "A fonte limitou as requisições (429): tente novamente em instantes." },
  500: { code: "UPSTREAM_ERROR", message: "Erro interno na fonte (500)." },
  502: { code: "BAD_GATEWAY", message: "A fonte respondeu com falha de gateway (502)." },
  503: { code: "UNAVAILABLE", message: "A fonte está indisponível (503)." },
  504: { code: "GATEWAY_TIMEOUT", message: "A fonte excedeu o tempo no gateway (504)." },
};

export function failureForStatus(status: number): UpstreamFailure | undefined {
  if (status >= 200 && status < 300) return undefined;
  return STATUS_FAILURES[status] ?? { code: "HTTP_ERROR", message: `A fonte respondeu com status HTTP ${status}.` };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function intHeader(res: Response, name: string): number | null {
  const n = Number(res.headers.get(name));
  return res.headers.get(name) !== null && Number.isFinite(n) ? n : null;
}

/**
 * Requisição JSON (POST ou GET) com timeout, retry limitado (429/502/503/504 e falha de rede) e mapeamento de erros.
 * Nunca fabrica resposta: devolve o status e o corpo reais, ou a falha real.
 */
export async function requestJson(req: UpstreamRequest): Promise<UpstreamResult> {
  const doFetch = req.fetchImpl ?? fetch;
  const started = Date.now();
  const method = req.method ?? "POST";
  let url = req.url;
  if (req.query) {
    const params = new URLSearchParams(Object.entries(req.query).map(([k, v]): [string, string] => [k, String(v)]));
    url = `${req.url}?${params.toString()}`;
  }
  let attempts = 0;
  let deadlineHit = false;
  let last: Omit<UpstreamResult, "durationMs" | "attempts"> = { httpStatus: null, body: undefined, rawText: "" };

  for (;;) {
    attempts += 1;
    const controller = new AbortController();
    const remaining = req.deadlineAt === undefined ? Infinity : req.deadlineAt - Date.now();
    if (remaining <= 0) {
      // orçamento esgotado antes de iniciar: não há requisição nesta tentativa
      return { ...last, failure: last.failure ?? { code: "TIMEOUT", message: "Orçamento de tempo esgotado antes da requisição." }, durationMs: Date.now() - started, attempts: attempts - 1, deadlineHit: true };
    }
    const attemptTimeout = Math.min(req.timeoutMs, remaining);
    if (attemptTimeout < req.timeoutMs) deadlineHit = true;
    const timer = setTimeout(() => controller.abort(), attemptTimeout);
    let retry = false;
    try {
      const res = await doFetch(url, {
        method,
        headers: { ...(method === "POST" ? { "content-type": "application/json" } : {}), accept: "application/json", ...req.headers },
        body: method === "POST" ? JSON.stringify(req.payload) : undefined,
        signal: controller.signal,
      });
      const text = await res.text();
      let body: unknown;
      let invalidJson = false;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        invalidJson = true;
      }
      const failure =
        failureForStatus(res.status) ??
        (invalidJson ? { code: "INVALID_JSON" as const, message: "A fonte retornou conteúdo que não é JSON válido." } : undefined);
      last = {
        httpStatus: res.status,
        body,
        rawText: failure && text.length > ERROR_BODY_LIMIT ? `${text.slice(0, ERROR_BODY_LIMIT)}…[truncado]` : failure || !req.discardRawOnSuccess ? text : "",
        failure,
        rateLimit: res.headers.has("x-ratelimit-limit")
          ? { limit: intHeader(res, "x-ratelimit-limit"), remaining: intHeader(res, "x-ratelimit-remaining") }
          : undefined,
      };
      retry = RETRYABLE.has(res.status);
      if (res.status === 429 || res.status === 503) last = { ...last, retryAfterMs: parseRetryAfter(res.headers.get("retry-after")) };
    } catch (err) {
      const aborted = controller.signal.aborted;
      last = {
        httpStatus: null,
        body: undefined,
        rawText: "",
        failure: aborted
          ? { code: "TIMEOUT", message: `Tempo limite excedido (${Math.round(attemptTimeout / 1000)} s) sem resposta da fonte.` }
          : { code: "NETWORK", message: `Falha de rede ao contatar a fonte: ${err instanceof Error ? err.message : "erro desconhecido"}.` },
      };
      retry = !aborted;
    } finally {
      clearTimeout(timer);
    }
    if (retry && attempts <= req.maxRetries) {
      // Retry-After tem precedência sobre o atraso fixo, mas só até o limite conservador; acima disso não insiste.
      const maxWait = req.maxRetryAfterWaitMs ?? DEFAULT_MAX_RETRY_AFTER_WAIT_MS;
      const asked = last.retryAfterMs ?? null;
      const wait = Math.max(req.retryDelayMs ?? 1500, asked ?? 0);
      const fitsDeadline = req.deadlineAt === undefined || Date.now() + wait < req.deadlineAt;
      if ((asked === null || asked <= maxWait) && fitsDeadline) {
        await sleep(wait);
        continue;
      }
      if (!fitsDeadline) deadlineHit = true;
    }
    return { ...last, durationMs: Date.now() - started, attempts, ...(deadlineHit ? { deadlineHit: true } : {}) };
  }
}

export const postJson = requestJson;
