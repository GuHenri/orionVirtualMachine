"use client";

import { useState } from "react";
import type { LabState, Upstream } from "./types";

const box = { border: "1px solid var(--mc-line, #d5dbe2)", borderRadius: 14, padding: 16, background: "var(--mc-surface, white)", boxShadow: "var(--mc-sh1, none)" } as const;

export function RequestMeta({ upstream, total, totalNote }: { upstream: Upstream; total: number | null; totalNote?: string }) {
  const failed = Boolean(upstream.failure);
  return (
    <details style={{ ...box, marginBottom: 12, padding: "8px 14px" }}>
    <summary style={{ cursor: "pointer", fontSize: 14, color: failed ? "var(--mc-hi, #a4262c)" : undefined }}>
      <strong>{total === null ? "Sem total informado" : `${total.toLocaleString("pt-BR")} resultado(s)`}</strong> · detalhes da consulta
    </summary>
    <dl
      aria-label="Resumo da consulta"
      style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, margin: "12px 0 4px" }}
    >
      <Metric label="Status HTTP real" value={upstream.httpStatus === null ? "sem resposta" : String(upstream.httpStatus)} danger={failed} />
      <Metric label="Tempo de resposta" value={`${(upstream.durationMs / 1000).toFixed(2)} s`} />
      <Metric label="Tentativas" value={String(upstream.attempts)} />
      <Metric label="Total de resultados" value={total === null ? "—" : `${total.toLocaleString("pt-BR")}${totalNote ?? ""}`} />
      {upstream.rateLimit && (
        <Metric label="Limite de requisições" value={`${upstream.rateLimit.remaining ?? "?"} de ${upstream.rateLimit.limit ?? "?"} restantes`} />
      )}
    </dl>
    </details>
  );
}

function Metric({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div>
      <dt style={{ fontSize: 12, color: "var(--mc-mut, #5c6570)" }}>{label}</dt>
      <dd style={{ margin: 0, fontSize: 20, fontWeight: 600, color: danger ? "var(--mc-hi, #a4262c)" : undefined }}>{value}</dd>
    </div>
  );
}

export function UpstreamFailureAlert({ upstream }: { upstream: Upstream }) {
  if (!upstream.failure) return null;
  return (
    <div role="alert" style={{ ...box, borderColor: "var(--mc-hi, #a4262c)", color: "var(--mc-hi, #a4262c)" }}>
      <strong>{upstream.failure.message}</strong>
      <div style={{ fontSize: 13, marginTop: 4 }}>
        Código: {upstream.failure.code}. Nenhum resultado foi fabricado; abaixo está a resposta real recebida, quando houve.
      </div>
    </div>
  );
}

export function StateBanner<T>({ state }: { state: LabState<T> }) {
  if (state.kind === "loading") {
    return (
      <p role="status" aria-live="polite">
        Consultando a fonte oficial… o DataJud pode levar mais de 30 s.
      </p>
    );
  }
  if (state.kind === "orion-error") {
    return (
      <p role="alert" style={{ color: "var(--mc-hi, #a4262c)" }}>
        {state.error.message} <small>({state.error.code})</small>
      </p>
    );
  }
  if (state.kind === "idle") return <p>Nenhuma consulta executada ainda.</p>;
  return null;
}

export function JsonViewer({ title, data }: { title: string; data: unknown }) {
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
  }

  return (
    <details style={box}>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>{title}</summary>
      <div style={{ margin: "12px 0" }}>
        <button type="button" onClick={copy} style={{ padding: "6px 12px" }}>
          Copiar JSON
        </button>
        <span role="status" aria-live="polite" style={{ marginLeft: 8, fontSize: 13 }}>
          {copied === "ok" ? "Copiado." : copied === "fail" ? "Não foi possível copiar." : ""}
        </span>
      </div>
      <pre style={{ maxHeight: 420, overflow: "auto", fontSize: 12, margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{text}</pre>
    </details>
  );
}

export const labBox = box;
