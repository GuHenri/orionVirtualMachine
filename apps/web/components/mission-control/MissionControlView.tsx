"use client";

import type { MissionControlTheme } from "@juridico-ia/design-system";
import { useMemo, useRef, useState } from "react";
import { PrivacyContext } from "../legal-explorer/privacy";
import { AcoesRapidas } from "./AcoesRapidas";
import { AppShell, PageHeader } from "./AppShell";
import { DiscoveryInProgress } from "../auth/AutoDiscovery";
import { Monitoramento } from "../monitoramento/Monitoramento";
import { daysBetween, isoDay, longDate } from "./dates";
import { CalendarIcon } from "./icons";
import { IndicadoresDoEscritorio } from "./IndicadoresDoEscritorio";
import s from "./mission-control.module.css";
import { MissionCalendar } from "./MissionCalendar";
import { MissionDetail } from "./MissionDetail";
import { MissionQueue } from "./MissionQueue";
import { PrioridadesPanel, useCarteira } from "./PrioridadesDoEscritorio";
import type { CalendarEvent, CalendarMode, Mission } from "./types";
import { useMissions, useToday } from "./useMissions";

export function MissionControlView({ theme = "navy" }: { theme?: MissionControlTheme }) {
  const remote = useMissions();
  const carteira = useCarteira();
  const today = useToday();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hidePersonal, setHidePersonal] = useState(true);
  const [mode, setMode] = useState<CalendarMode>("ultimos");
  const detailRef = useRef<HTMLDivElement>(null);

  /** Em telas estreitas o detalhe fica abaixo da fila: leva a vista até ele ao selecionar. */
  function select(id: string) {
    setSelectedId(id);
    if (typeof window !== "undefined" && window.matchMedia?.("(max-width: 1100px)").matches) {
      detailRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
  }

  const data = remote && remote.kind === "ready" ? remote.data : null;
  const all: Mission[] = useMemo(() => data?.missoes ?? [], [data]);
  const visible = all;
  const selected = visible.find((m) => m.id === selectedId) ?? visible[0] ?? null;
  const todayIso = today ? isoDay(today) : null;
  const publicacoes7d = data && todayIso ? all.filter((m) => m.dataDisponibilizacao && daysBetween(m.dataDisponibilizacao.slice(0, 10), todayIso) <= 7 && daysBetween(m.dataDisponibilizacao.slice(0, 10), todayIso) >= 0).length : null;

  const events: CalendarEvent[] = useMemo(
    () => all.filter((m) => m.dataDisponibilizacao).map((m) => ({ iso: (m.dataDisponibilizacao as string).slice(0, 10), label: `Publ. · ${m.id}`, missionId: m.id })),
    [all],
  );

  return (
    <PrivacyContext.Provider value={hidePersonal}>
      <AppShell
        active="mission-control"
        session={data?.sessao ?? null}
        missionCount={data ? all.length : null}
        privacy={{ hide: hidePersonal, onToggle: setHidePersonal }}
        theme={theme}
      >
        <PageHeader
          title="Mission Control"
          actions={
            today && (
              <span className={s.headerDate}>
                <CalendarIcon size={16} /> {longDate(today)}
              </span>
            )
          }
        />

        <DiscoveryInProgress />
        <IndicadoresDoEscritorio publicacoes7d={publicacoes7d} carteira={carteira} />
        <Monitoramento />

        <div className={s.layout}>
          <div className={s.colMain}>
            <PrioridadesPanel itens={carteira} />
            {!remote || remote.kind === "loading" ? (
              <p className={s.state} role="status">
                Carregando missões…
              </p>
            ) : remote.kind === "error" ? (
              <p className={`${s.state} ${s.stateError}`} role="alert">
                {remote.error.message}{" "}
                {remote.retry && (
                  <button type="button" className={s.stateRetry} onClick={remote.retry}>
                    Tentar novamente
                  </button>
                )}
              </p>
            ) : (
              <MissionQueue
                missions={visible}
                selectedId={selected?.id ?? null}
                onSelect={select}
                hidePersonal={hidePersonal}
                today={todayIso}
                emptyMessage="Nenhuma missão: não há publicações coletadas."
              />
            )}
          </div>
          <div className={s.colSide} ref={detailRef}>
            {selected ? <MissionDetail mission={selected} hidePersonal={hidePersonal} /> : data ? <p className={s.state}>Selecione uma missão para ver os detalhes.</p> : null}
            <AcoesRapidas podeAnalisar={carteira !== null} />
          </div>
        </div>

        {data && today && (
          <div className={s.card}>
            <MissionCalendar today={today} mode={mode} onMode={setMode} events={events} selectedMissionId={selected?.id ?? null} onSelectMission={select} />
          </div>
        )}
      </AppShell>
    </PrivacyContext.Provider>
  );
}
