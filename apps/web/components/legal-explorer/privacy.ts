"use client";

import { createContext, useContext } from "react";

/** Modo privacidade: ligado por padrão para que capturas e demonstrações não exponham pessoas reais. */
export const PrivacyContext = createContext<boolean>(true);
export const usePrivacy = () => useContext(PrivacyContext);

/** "FULANO DE TAL SILVA" -> "F. T. S." (sem partículas). */
export function maskName(name: string | null, hide: boolean): string {
  if (!name) return "não informado";
  if (!hide) return name;
  const parts = name
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-ZÀ-Ý]/.test(w))
    .filter((w) => !/^(de|da|do|das|dos|e)$/i.test(w));
  return parts.length ? parts.map((w) => `${w[0]!.toUpperCase()}.`).join(" ") : "•••";
}

/** "12345" -> "••345". */
export function maskOab(oab: string | null, hide: boolean): string {
  if (!oab) return "?";
  return hide ? `${"•".repeat(Math.max(0, oab.length - 3))}${oab.slice(-3)}` : oab;
}
