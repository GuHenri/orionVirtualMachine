"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { DocIcon } from "./icons";
import { maskName } from "../legal-explorer/privacy";
import { brDate, relativeDays } from "./dates";
import s from "./mission-control.module.css";
import type { Mission } from "./types";

/** Primeira parte (mascarada no modo privacidade) e quantas outras constam na publicação. */
export function partiesLabel(m: Mission, hide: boolean): string {
  const first = m.partes[0];
  if (!first) return "Partes não informadas";
  const extra = m.partes.length - 1;
  return `${maskName(first.nome, hide)}${extra > 0 ? ` +${extra}` : ""}`;
}

/** Linhas visíveis antes de "Mostrar todas": evita rolagem interna e página longa. */
const LIMIT = 5;

export function MissionQueue({
  missions,
  selectedId,
  onSelect,
  hidePersonal,
  today,
  emptyMessage,
}: {
  missions: Mission[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  hidePersonal: boolean;
  today: string | null;
  emptyMessage: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? missions : missions.slice(0, LIMIT);
  const listRef = useRef<HTMLUListElement>(null);

  function onKeyDown(e: KeyboardEvent<HTMLUListElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  }

  return (
    <section className={s.card} id="publicacoes" aria-label="Fila de missões">
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>
          <DocIcon /> Atividades recentes <span className={s.cardCount}>({missions.length})</span>
        </h2>
        {missions.length > LIMIT && (
          <button type="button" className={s.showMore} aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
            {expanded ? "Mostrar menos" : "Mostrar todas"}
          </button>
        )}
      </div>
      <div className={s.queueHead} aria-hidden="true">
        <span>Tipo</span>
        <span>Missão</span>
        <span>Partes · fonte</span>
        <span>Publicação</span>
      </div>
      {missions.length === 0 ? (
        <p className={s.empty} role="status">
          {emptyMessage}
        </p>
      ) : (
        <ul className={s.queueList} ref={listRef} onKeyDown={onKeyDown} aria-label="Missões">
          {shown.map((m) => {
            const active = m.id === selectedId;
            return (
              <li key={m.id}>
                <button type="button" className={`${s.queueRow} ${active ? s.queueRowActive : ""}`} aria-current={active ? "true" : undefined} onClick={() => onSelect(m.id)}>
                  <span>
                    <span className={`${s.tag} ${s.tagAcc}`}>{m.tipoComunicacao ?? "Comunicação"}</span>
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <span className={s.rowType} style={{ display: "block" }}>
                      {m.tipo}
                    </span>
                    <span className={s.rowTitle} style={{ display: "block" }}>
                      {m.titulo}
                    </span>
                  </span>
                  <span className={s.rowCell}>
                    <span style={{ display: "block" }}>{partiesLabel(m, hidePersonal)}</span>
                    <span className={s.rowSub} style={{ display: "block" }}>
                      {m.fonte.rotulo}
                    </span>
                  </span>
                  <span className={s.rowCell}>
                    <span style={{ display: "block" }}>{brDate(m.dataDisponibilizacao)}</span>
                    {today && (
                      <span className={s.rowSub} style={{ display: "block" }}>
                        {relativeDays(m.dataDisponibilizacao, today)}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
