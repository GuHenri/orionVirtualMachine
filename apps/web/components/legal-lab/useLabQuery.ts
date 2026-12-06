"use client";

import { useCallback, useState } from "react";
import type { LabState, OrionError } from "./types";

function csrfToken(): string {
  const match = /(?:^|;\s*)jcsrf=([^;]+)/.exec(document.cookie);
  return match ? decodeURIComponent(match[1]!) : "";
}

const ORION_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: "Sessão ausente ou expirada. Entre no Orion e tente novamente.",
  CSRF: "Token CSRF inválido. Recarregue a página e entre novamente.",
  LAB_DISABLED: "Laboratório desabilitado no servidor (LEGAL_LAB_ENABLED).",
  INTEGRATION_NOT_CONFIGURED: "Chave do DataJud não configurada no servidor (DATAJUD_API_KEY).",
  API_UNREACHABLE: "API do Orion indisponível.",
  EVIDENCE_NOT_FOUND: "Sem fonte de evidências neste ambiente. Colete os dados ou tente novamente.",
  FORBIDDEN: "Você não tem permissão para ver estes dados.",
};

const FORBIDDEN_MESSAGE = "Você não tem permissão para ver estes dados.";
const SERVER_ERROR_MESSAGE = "O Orion não conseguiu concluir a leitura. Tente novamente.";

export function describeOrionError(status: number, body: { code?: string; message?: string } | null): OrionError {
  const code = body?.code ?? `HTTP_${status}`;
  // 403 nunca vira lista vazia nem expõe texto do backend; 5xx não vaza detalhe interno.
  if (!ORION_MESSAGES[code] && status === 403) return { status, code, message: FORBIDDEN_MESSAGE };
  if (!ORION_MESSAGES[code] && status >= 500) return { status, code, message: SERVER_ERROR_MESSAGE };
  return { status, code, message: body?.message && !ORION_MESSAGES[code] ? body.message : (ORION_MESSAGES[code] ?? `Falha no Orion (HTTP ${status}).`) };
}

export function useLabQuery<T>(endpoint: string) {
  const [state, setState] = useState<LabState<T>>({ kind: "idle" });

  const run = useCallback(
    async (payload: unknown) => {
      setState({ kind: "loading" });
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrfToken() },
          body: JSON.stringify(payload),
          credentials: "same-origin",
        });
        const body = (await res.json().catch(() => null)) as (T & { code?: string; message?: string }) | null;
        if (!res.ok || !body) {
          setState({ kind: "orion-error", error: describeOrionError(res.status, body) });
          return;
        }
        setState({ kind: "done", data: body });
      } catch {
        setState({ kind: "orion-error", error: describeOrionError(0, { code: "API_UNREACHABLE" }) });
      }
    },
    [endpoint],
  );

  return { state, run };
}
