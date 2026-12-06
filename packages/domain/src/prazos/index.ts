import { ForensicCalendar } from "./calendar";
import { TJDFT_2026_PACK } from "./calendars/tjdft-2026";
import { TJDFT_2027_PACK } from "./calendars/tjdft-2027";

export * from "./civil-date";
export * from "./calendar";
export * from "./engine";
export * from "./candidates";
export * from "./acts";
export * from "./recipient";
export * from "./expectations";
export * from "./rules-catalog";
export * from "./review";
export * from "./alerts";
export { TJDFT_2026_PACK } from "./calendars/tjdft-2026";
export { TJDFT_2027_PACK } from "./calendars/tjdft-2027";

/** Calendário do TJDFT: 2026 verificado e 2027 PROVISÓRIO (só datas de lei; cálculos viram REQUIRES_REVIEW). Outros anos retornam `CALENDAR_GAP`. */
export function defaultTjdftCalendar(): ForensicCalendar {
  return ForensicCalendar.create("TJDFT", [TJDFT_2026_PACK, TJDFT_2027_PACK]);
}
