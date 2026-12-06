"use client";

import { useCallback, useEffect, useState } from "react";
import type { OrionError } from "../legal-lab/types";
import { describeOrionError } from "../legal-lab/useLabQuery";
import type { Dataset, ProcessDetail } from "./types";

export type Remote<T> = { kind: "loading" } | { kind: "error"; error: OrionError; retry?: () => void } | { kind: "ready"; data: T };

async function getJson<T>(url: string, signal: AbortSignal): Promise<Remote<T>> {
  try {
    const res = await fetch(url, { credentials: "same-origin", signal });
    const body = (await res.json().catch(() => null)) as (T & { code?: string; message?: string }) | null;
    if (!res.ok || !body) return { kind: "error", error: describeOrionError(res.status, body) };
    return { kind: "ready", data: body };
  } catch {
    return { kind: "error", error: describeOrionError(0, { code: "API_UNREACHABLE" }) };
  }
}

/** Lê apenas os dados já coletados (nenhuma consulta às APIs externas). */
export function useRemote<T>(url: string | null): Remote<T> | null {
  const [state, setState] = useState<{ url: string; value: Remote<T> } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setState(null);
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void getJson<T>(url, controller.signal).then((value) => {
      if (!controller.signal.aborted) setState({ url, value });
    });
    return () => controller.abort();
  }, [url, attempt]);

  if (!url) return null;
  if (state?.url !== url) return { kind: "loading" };
  return state.value.kind === "error" ? { ...state.value, retry } : state.value;
}

export const useDataset = () => useRemote<Dataset>("/api/bff/lab/explorador");

export const useProcessDetail = (numero: string | null) =>
  useRemote<ProcessDetail>(numero ? `/api/bff/lab/explorador/processos/${encodeURIComponent(numero)}` : null);
