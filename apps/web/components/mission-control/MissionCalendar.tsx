"use client";

import { calendarWindow } from "./dates";
import s from "./mission-control.module.css";
import type { CalendarEvent, CalendarMode } from "./types";

/**
 * Faixa de 14 dias do design. `events` vêm dos dados reais; "próximos" mostra prazos (ainda não calculados)
 * e "últimos" mostra as publicações já registradas no período.
 */
export function MissionCalendar({
  today,
  mode,
  onMode,
  events,
  selectedMissionId,
  onSelectMission,
}: {
  today: Date;
  mode: CalendarMode;
  onMode: (mode: CalendarMode) => void;
  events: CalendarEvent[];
  selectedMissionId: string | null;
  onSelectMission: (id: string) => void;
}) {
  const days = calendarWindow(today, mode);
  const inWindow = events.filter((e) => days.some((d) => d.iso === e.iso));

  return (
    <section aria-labelledby="mc-cal-title">
      <div className={s.calHead}>
        <span className={s.calTitle} id="mc-cal-title">
          {mode === "proximos" ? "Próximos 14 dias" : "Últimos 14 dias"}
          <span className={s.calMode} role="group" aria-label="Período do calendário">
            {(["proximos", "ultimos"] as const).map((m) => (
              <button key={m} type="button" className={`${s.calModeBtn} ${mode === m ? s.calModeActive : ""}`} aria-pressed={mode === m} onClick={() => onMode(m)}>
                {m === "proximos" ? "Próximos" : "Últimos"}
              </button>
            ))}
          </span>
        </span>
        <span className={s.calCaption} role="status">
          {mode === "proximos"
            ? inWindow.length === 0
              ? "Nenhum prazo calculado: o cálculo de prazos ainda não está conectado."
              : `${inWindow.length} evento(s) no período`
            : `${inWindow.length} publicação(ões) registrada(s) no período`}
        </span>
      </div>

      <ol className={s.days} style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Dias do período">
        {days.map((d) => {
          const dayEvents = inWindow.filter((e) => e.iso === d.iso);
          const first = dayEvents[0];
          const label = d.isToday ? "Hoje" : first ? "●" : "";
          const cls = [s.day, d.isToday ? s.dayToday : "", first ? s.dayEvent : "", first && dayEvents.some((e) => e.missionId === selectedMissionId) ? s.daySelected : ""].join(" ");
          const content = (
            <>
              <span className={s.dayWeek}>{d.weekday}</span>
              <span className={s.dayNum}>{d.day}</span>
              <span className={s.dayLabel}>{label}</span>
            </>
          );
          return (
            <li key={d.iso} style={{ display: "contents" }}>
              {first ? (
                <button type="button" className={cls} onClick={() => onSelectMission(first.missionId)} aria-label={`${d.day}/${d.iso.slice(5, 7)}: ${dayEvents.map((e) => e.label).join(", ")}`} title={`${d.day}/${d.iso.slice(5, 7)}: ${dayEvents.length} publicação(ões)`}>
                  {content}
                </button>
              ) : (
                <div className={cls} aria-label={`${d.day}/${d.iso.slice(5, 7)}${d.isToday ? " (hoje)" : ""}`}>
                  {content}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
