"use client";

import { useEffect, useState } from "react";

/** Evento disparado pela caixa de entrada quando a contagem muda (evita esperar o próximo ciclo do badge). */
export const UNREAD_EVENT = "orion:notificacoes";

/**
 * Contagem de não lidas para o badge do menu. Consulta ao montar, a cada `intervalMs` e quando a aba volta ao foco.
 * Falha de rede/sessão = `null` (o badge some; nunca mostra número inventado).
 */
export function useUnreadCount(intervalMs = 60_000): number | null {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/bff/notificacoes/contagem", { credentials: "same-origin", cache: "no-store" });
        const body = res.ok ? ((await res.json()) as { naoLidas?: number }) : null;
        if (alive) setCount(typeof body?.naoLidas === "number" ? body.naoLidas : null);
      } catch {
        if (alive) setCount(null);
      }
    };
    const onEvent = (e: Event) => {
      const n = (e as CustomEvent<number>).detail;
      if (typeof n === "number") setCount(n);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    void load();
    const timer = setInterval(() => void load(), intervalMs);
    window.addEventListener(UNREAD_EVENT, onEvent);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener(UNREAD_EVENT, onEvent);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [intervalMs]);

  return count;
}

export const announceUnread = (n: number) => window.dispatchEvent(new CustomEvent(UNREAD_EVENT, { detail: n }));
