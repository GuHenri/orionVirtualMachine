import { describe, expect, it } from "vitest";
import { normalizeDatajudHit, type DatajudResult } from "../datajud.client";
import type { UpstreamFailureCode } from "../upstream-http";
import { classifyDatajudResult, decideSnapshot, isSigiloso, nextRetry, redactForSigilo, summarizeRun } from "./collection-policy";
import { ITEM_STATUSES, type ItemOutcome, type ItemStatus, type StoredSnapshotState } from "./collection.types";

const NUM = "00000000020268070001";

function hit(over: Record<string, unknown> = {}) {
  return normalizeDatajudHit({
    _source: {
      id: "TJDFT_G1_x",
      numeroProcesso: NUM,
      tribunal: "TJDFT",
      grau: "G1",
      nivelSigilo: 0,
      classe: { codigo: 1, nome: "Classe" },
      orgaoJulgador: { codigo: 7, nome: "Vara" },
      dataHoraUltimaAtualizacao: "2026-10-01T00:00:00.000Z",
      "@timestamp": "2026-10-02T00:00:00.000Z",
      movimentos: [
        { codigo: 1, nome: "A", dataHora: "2026-01-01T00:00:00.000Z" },
        { codigo: 2, nome: "B", dataHora: "2026-02-01T00:00:00.000Z" },
      ],
      ...over,
    },
  });
}

function result(over: Partial<DatajudResult> & { failure?: UpstreamFailureCode } = {}): DatajudResult {
  const { failure, ...rest } = over;
  const processos = rest.processos ?? [hit()];
  return {
    source: "datajud",
    query: { numeroProcesso: NUM },
    upstream: {
      httpStatus: failure ? 503 : 200,
      durationMs: 1,
      attempts: 1,
      body: undefined,
      rawText: "",
      failure: failure ? { code: failure, message: "x" } : undefined,
    },
    total: failure ? null : processos.length,
    processos: failure ? [] : processos,
    parcial: null,
    raw: null,
    ...rest,
  };
}

describe("classifyDatajudResult", () => {
  it("resposta conclusiva com dados", () => {
    const o = classifyDatajudResult(result());
    expect(o.status).toBe("CONCLUSIVE_DATA");
    expect(o.retryable).toBe(false);
    expect(o.candidate?.quality).toBe("CONCLUSIVE");
    expect(o.candidate?.movementCount).toBe(2);
    expect(o.candidate?.sourceUpdatedAt).toBe("2026-10-01T00:00:00.000Z");
    expect(o.candidate?.sourceTimestamp).toBe("2026-10-02T00:00:00.000Z");
  });

  it("conclusiva vazia é ausência confirmada pela fonte, não erro", () => {
    const o = classifyDatajudResult(result({ processos: [], total: 0 }));
    expect(o.status).toBe("CONCLUSIVE_NOT_FOUND");
    expect(o.retryable).toBe(false);
    expect(o.candidate).toBeNull();
  });

  it("partição rejeitada sem dados nunca vira ausência", () => {
    const o = classifyDatajudResult(result({ processos: [], total: 0, parcial: { shardsTotal: 3, shardsFalhos: 1, timedOut: false } }));
    expect(o.status).toBe("INCOMPLETE");
    expect(o.retryable).toBe(true);
    expect(o.reason).toBe("PARTIAL_SHARDS");
    expect(o.candidate).toBeNull();
  });

  it("parcial com dados gera candidato PARTIAL", () => {
    const o = classifyDatajudResult(result({ parcial: { shardsTotal: 3, shardsFalhos: 1, timedOut: false } }));
    expect(o.status).toBe("INCOMPLETE");
    expect(o.candidate?.quality).toBe("PARTIAL");
  });

  it("total maior que o devolvido (truncamento) é incompleto e não retentável", () => {
    const o = classifyDatajudResult(result({ total: 25 }));
    expect(o.status).toBe("INCOMPLETE");
    expect(o.retryable).toBe(false);
    expect(o.reason).toBe("TRUNCATED_HITS");
  });

  it.each<[UpstreamFailureCode, ItemOutcome["status"], boolean, boolean]>([
    ["RATE_LIMITED", "INCOMPLETE", true, false],
    ["TIMEOUT", "INCOMPLETE", true, false],
    ["NETWORK", "INCOMPLETE", true, false],
    ["UPSTREAM_ERROR", "INCOMPLETE", true, false],
    ["BAD_GATEWAY", "INCOMPLETE", true, false],
    ["UNAVAILABLE", "INCOMPLETE", true, false],
    ["GATEWAY_TIMEOUT", "INCOMPLETE", true, false],
    ["HTTP_ERROR", "INCOMPLETE", true, false],
    ["BAD_REQUEST", "FAILED_PERMANENT", false, false],
    ["INVALID_JSON", "FAILED_PERMANENT", false, false],
    ["UNAUTHORIZED", "FAILED_PERMANENT", false, true],
    ["FORBIDDEN", "FAILED_PERMANENT", false, true],
  ])("falha %s", (code, status, retryable, haltRun) => {
    const o = classifyDatajudResult(result({ failure: code }));
    expect({ status: o.status, retryable: o.retryable, haltRun: o.haltRun, failureCode: o.failureCode }).toEqual({
      status,
      retryable,
      haltRun,
      failureCode: code,
    });
    expect(o.candidate).toBeNull();
  });
});

describe("sigilo (RF09)", () => {
  it("registro sigiloso mantém só metadados públicos e nenhum movimento", () => {
    const p = redactForSigilo(hit({ nivelSigilo: 2 }));
    expect(p.restritoPorSigilo).toBe(true);
    expect(p.numeroProcesso).toBe(NUM);
    expect(p.movimentos).toEqual([]);
    expect(p.classe).toBeNull();
    expect(p.assuntos).toEqual([]);
    expect(p.orgaoJulgador).toBeNull();
    expect(p.nivelSigilo).toBe(2);
  });

  it("nivelSigilo ausente é tratado como sigiloso (falha fechada)", () => {
    expect(isSigiloso(hit({ nivelSigilo: undefined }))).toBe(true);
    expect(isSigiloso(hit({ nivelSigilo: 0 }))).toBe(false);
  });

  it("todos os registros sigilosos → SKIPPED_SIGILO sem movimentos persistidos", () => {
    const o = classifyDatajudResult(result({ processos: [hit({ nivelSigilo: 1 })] }));
    expect(o.status).toBe("SKIPPED_SIGILO");
    expect(o.candidate?.movementCount).toBe(0);
    expect(o.candidate?.sigiloLevel).toBe(1);
    expect(JSON.stringify(o.candidate)).not.toContain("Vara");
  });

  it("mistura de graus: só o registro sigiloso é redigido", () => {
    const o = classifyDatajudResult(result({ processos: [hit({ grau: "G1" }), hit({ grau: "G2", nivelSigilo: 3 })] }));
    expect(o.status).toBe("CONCLUSIVE_DATA");
    const [g1, g2] = o.candidate!.processos;
    expect(g1!.movimentos).toHaveLength(2);
    expect(g2!.movimentos).toHaveLength(0);
    expect(g2!.restritoPorSigilo).toBe(true);
    expect(o.candidate!.movementCount).toBe(2);
  });

  it("candidato parcial também aplica a redação", () => {
    const o = classifyDatajudResult(result({ processos: [hit({ nivelSigilo: 1 })], parcial: { shardsTotal: 3, shardsFalhos: 1, timedOut: false } }));
    expect(o.candidate?.processos[0]!.movimentos).toEqual([]);
  });
});

describe("decideSnapshot: nunca degrada o último resultado conclusivo", () => {
  const conclusive = (updated: string | null = "2026-10-01T00:00:00.000Z", n = 2): StoredSnapshotState => ({ quality: "CONCLUSIVE", movementCount: n, sourceUpdatedAt: updated });
  const partial = (n: number): StoredSnapshotState => ({ quality: "PARTIAL", movementCount: n, sourceUpdatedAt: null });
  const none: StoredSnapshotState = { quality: "NONE", movementCount: 0, sourceUpdatedAt: null };
  const notFound: StoredSnapshotState = { quality: "NOT_FOUND", movementCount: 0, sourceUpdatedAt: null };

  const conclusiveOutcome = (over: Record<string, unknown> = {}) => classifyDatajudResult(result({ processos: [hit(over)] }));
  const partialOutcome = (movs: number) =>
    classifyDatajudResult(
      result({
        processos: [hit({ movimentos: Array.from({ length: movs }, (_, i) => ({ codigo: i, nome: "m", dataHora: `2026-01-0${i + 1}T00:00:00.000Z` })) })],
        parcial: { shardsTotal: 3, shardsFalhos: 1, timedOut: false },
      }),
    );
  const failure = classifyDatajudResult(result({ failure: "TIMEOUT" }));
  const empty = classifyDatajudResult(result({ processos: [], total: 0 }));
  const incompleteEmpty = classifyDatajudResult(result({ processos: [], total: 0, parcial: { shardsTotal: 3, shardsFalhos: 1, timedOut: false } }));

  it.each([
    ["falha sobre conclusivo", conclusive(), failure],
    ["parcial vazio sobre conclusivo", conclusive(), incompleteEmpty],
    ["parcial com dados sobre conclusivo", conclusive(), partialOutcome(5)],
    ["falha sobre parcial", partial(3), failure],
    ["falha sobre nada", none, failure],
  ])("KEEP: %s", (_n, prev, outcome) => {
    expect(decideSnapshot(prev, outcome).action).toBe("KEEP");
  });

  it("vazio conclusivo não apaga dados e registra anomalia", () => {
    for (const prev of [conclusive(), partial(3)]) {
      const d = decideSnapshot(prev, empty);
      expect(d.action).toBe("KEEP");
      expect(d.anomaly).toBe("CONCLUSIVE_EMPTY_OVER_DATA");
    }
  });

  it("vazio conclusivo sobre nada registra a ausência; repetido só renova", () => {
    expect(decideSnapshot(none, empty).action).toBe("REPLACE");
    expect(decideSnapshot(null, empty).action).toBe("REPLACE");
    expect(decideSnapshot(notFound, empty).action).toBe("TOUCH");
  });

  it("parcial só entra sem snapshot, ou se trouxer mais movimentos que outro parcial", () => {
    expect(decideSnapshot(null, partialOutcome(1)).action).toBe("REPLACE");
    expect(decideSnapshot(notFound, partialOutcome(1)).action).toBe("REPLACE");
    expect(decideSnapshot(partial(2), partialOutcome(3)).action).toBe("REPLACE");
    expect(decideSnapshot(partial(3), partialOutcome(3)).action).toBe("KEEP");
    expect(decideSnapshot(partial(4), partialOutcome(3)).action).toBe("KEEP");
  });

  it("conclusivo substitui parcial, vazio e inexistente", () => {
    for (const prev of [partial(9), notFound, none, null]) {
      expect(decideSnapshot(prev, conclusiveOutcome()).action).toBe("REPLACE");
    }
  });

  it("conclusivo com a mesma data de atualização só renova (TOUCH); mais novo substitui; mais antigo é mantido", () => {
    expect(decideSnapshot(conclusive("2026-10-01T00:00:00.000Z"), conclusiveOutcome()).action).toBe("TOUCH");
    expect(decideSnapshot(conclusive("2026-09-01T00:00:00.000Z"), conclusiveOutcome()).action).toBe("REPLACE");
    const older = decideSnapshot(conclusive("2026-11-01T00:00:00.000Z"), conclusiveOutcome());
    expect(older.action).toBe("KEEP");
    expect(older.anomaly).toBe("OLDER_SOURCE");
  });

  it("sem data de atualização na fonte, conclusivo novo substitui", () => {
    expect(decideSnapshot(conclusive(null), conclusiveOutcome({ dataHoraUltimaAtualizacao: undefined })).action).toBe("REPLACE");
  });
});

describe("nextRetry", () => {
  const cfg = { baseMs: 1000, maxMs: 5000, maxAttempts: 4 };
  it("cresce de forma exponencial, respeita o teto e o jitter", () => {
    expect(nextRetry(1, cfg, () => 0.5)).toEqual({ retry: true, delayMs: 1000 });
    expect(nextRetry(2, cfg, () => 0.5)).toEqual({ retry: true, delayMs: 2000 });
    expect(nextRetry(3, cfg, () => 0.5)).toEqual({ retry: true, delayMs: 4000 });
    expect(nextRetry(1, cfg, () => 0)).toEqual({ retry: true, delayMs: 750 });
    expect(nextRetry(1, cfg, () => 1)).toEqual({ retry: true, delayMs: 1250 });
  });
  it("esgota as tentativas", () => {
    expect(nextRetry(4, cfg)).toEqual({ retry: false });
    expect(nextRetry(9, cfg)).toEqual({ retry: false });
  });
  it("limita o atraso ao teto", () => {
    expect(nextRetry(3, { ...cfg, maxMs: 1500 }, () => 0.5)).toEqual({ retry: true, delayMs: 1500 });
  });
});

describe("summarizeRun", () => {
  const many = (entries: [ItemStatus, number][]) => entries.flatMap(([s, n]) => Array.from({ length: n }, () => ({ status: s })));

  it("soma dos estados sempre fecha com o total", () => {
    const statuses = many([["CONCLUSIVE_DATA", 40], ["CONCLUSIVE_NOT_FOUND", 20], ["INCOMPLETE", 10], ["FAILED_PERMANENT", 3], ["SKIPPED_SIGILO", 3], ["SKIPPED_INVALID_NUMBER", 2]]);
    const s = summarizeRun(statuses);
    expect(s.total).toBe(78);
    expect(ITEM_STATUSES.reduce((n, k) => n + s.counts[k], 0)).toBe(78);
    expect(s.status).toBe("COMPLETED_WITH_GAPS");
  });
  it("com itens abertos a coleta segue em andamento", () => {
    expect(summarizeRun(many([["CONCLUSIVE_DATA", 3], ["PENDING", 1]])).status).toBe("RUNNING");
    expect(summarizeRun(many([["RUNNING", 1]])).status).toBe("RUNNING");
  });
  it("INCOMPLETE com nova tentativa agendada mantém a coleta aberta; sem agendamento vira lacuna final", () => {
    expect(summarizeRun([{ status: "CONCLUSIVE_DATA" }, { status: "INCOMPLETE", retryScheduled: true }]).status).toBe("RUNNING");
    expect(summarizeRun([{ status: "CONCLUSIVE_DATA" }, { status: "INCOMPLETE", retryScheduled: false }]).status).toBe("COMPLETED_WITH_GAPS");
  });
  it("sem lacunas é COMPLETED; ausência confirmada e sigilo não são lacuna", () => {
    expect(summarizeRun(many([["CONCLUSIVE_DATA", 2], ["CONCLUSIVE_NOT_FOUND", 2], ["SKIPPED_SIGILO", 1], ["SKIPPED_INVALID_NUMBER", 1]])).status).toBe("COMPLETED");
  });
});
