"use client";

import { useEffect, useState } from "react";
import { useRemote } from "../legal-explorer/useExplorerData";
import type { MissionsResponse } from "./types";

/** Lê as missões derivadas dos dados já coletados (nenhuma consulta às APIs externas). */
export const useMissions = () => useRemote<MissionsResponse>("/api/bff/lab/missoes");

/** Data de hoje só no cliente, para evitar divergência de hidratação. */
export function useToday(): Date | null {
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => {
    setToday(new Date());
  }, []);
  return today;
}
