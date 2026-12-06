"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import d from "../decisao/decisao.module.css";
import { AlertIcon, CalendarIcon, ClockIcon, DocIcon } from "../mission-control/icons";
import s from "../mission-control/mission-control.module.css";
import { quietButton } from "../mission-control/quiet-button";
import { callApi, friendlyError } from "../prazos/api";
import type { CaixaDeEntrada, NotificacaoView } from "./types";
import { announceUnread } from "./useUnreadCount";

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: CaixaDeEntrada };

const fmtDate = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR") : null);
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

const TIPO: Record<NotificacaoView["tipo"], { rotulo: string; barra: string | undefined }> = {
  "publication.new": { rotulo: "Publicações novas", barra: "" },
  "deadline.overdue": { rotulo: "Vencidos", barra: d.crit },
  "deadline.due_today": { rotulo: "Vencem hoje", barra: d.crit },
  "deadline.due_soon": { rotulo: "Vencem em breve", barra: d.warn },
  "deadline.review_required": { rotulo: "Aguardando revisão", barra: "" },
};
const INDICADORES = [
  { tipo: "deadline.overdue", icone: <AlertIcon />, tom: "kpi_crit" },
  { tipo: "deadline.due_today", icone: <ClockIcon />, tom: "kpi_warn" },
  { tipo: "deadline.due_soon", icone: <CalendarIcon />, tom: "kpi_info" },
  { tipo: "deadline.review_required", icone: <DocIcon />, tom: "kpi_info" },
  { tipo: "publication.new", icone: <DocIcon />, tom: "kpi_info" },
] as const;

function Item({ n, onRead, busy }: { n: NotificacaoView; onRead: (id: string) => void; busy: boolean }) {
  const unread = n.lidaEm === null;
  const venc = fmtDate(n.vencimento);
  return (
    <li data-testid="notificacao" data-unread={unread ? "1" : "0"} className={`${d.item} ${TIPO[n.tipo]?.barra ?? ""} ${unread ? d.naoLida : ""}`}>
      <div className={d.linhaTexto}>
        <span className={unread ? d.titulo : undefined}>{n.titulo}</span>
        <span className={d.sub}>
          {n.processo ? `Processo nº ${n.processo}` : "Processo sem número exibido"} · {fmtWhen(n.criadaEm)}
        </span>
      </div>
      {venc && (
        <div className={d.linhaPrazo}>
          <span className={d.numero}>{venc}</span>
          <span className={d.sub}>{n.tipo === "deadline.review_required" ? "vencimento sugerido" : "vencimento"}</span>
        </div>
      )}
      <div className={d.acoes}>
        <Link href="/prazos" onClick={() => unread && onRead(n.id)}>
          Abrir prazos
        </Link>
        {unread && (
          <button type="button" onClick={() => onRead(n.id)} disabled={busy}>
            Marcar como lida
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * Caixa de entrada (ADR 017). O alerta é apoio: não substitui a conferência do prazo nem transfere a responsabilidade
 * pela decisão, que continua humana (D-013).
 */
export function NotificationsInbox() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [busy, setBusy] = useState(false);
  const [todas, setTodas] = useState(false);

  const load = useCallback(async () => {
    const r = await callApi<CaixaDeEntrada>("GET", `/api/bff/notificacoes${onlyUnread ? "?naoLidas=1" : ""}`);
    if (!r.ok) return setState({ kind: "error", message: friendlyError(r.status, r.code) });
    setState({ kind: "ready", data: r.body });
    announceUnread(r.body.naoLidas);
  }, [onlyUnread]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (url: string) => {
    setBusy(true);
    const r = await callApi<{ naoLidas: number }>("POST", url, {});
    setBusy(false);
    if (!r.ok) return setState({ kind: "error", message: friendlyError(r.status, r.code) });
    announceUnread(r.body.naoLidas);
    await load();
  };

  if (state.kind === "loading") return <p role="status">Carregando notificações…</p>;
  if (state.kind === "error") return <p role="alert">{state.message}</p>;

  const { itens, naoLidas } = state.data;
  return (
    <section aria-label="Notificações" className={d.pilha}>
      <ul className={`${s.kpis} ${d.cinco}`} aria-label="Não lidas por urgência">
        {INDICADORES.map(({ tipo, icone, tom }) => {
          const n = itens.filter((i) => i.tipo === tipo && i.lidaEm === null).length;
          return (
            <li key={tipo} className={`${s.kpi} ${n > 0 ? s[tom] : ""}`}>
              <span className={s.kpiIcon}>{icone}</span>
              <span className={s.kpiBody}>
                <strong className={s.kpiNum}>{n}</strong>
                <span className={s.kpiLabel}>{TIPO[tipo].rotulo}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <div className={`${s.card} ${d.cresce}`}>
        <div className={s.cardHead}>
          <h2 className={s.cardTitle}>{naoLidas === 0 ? "Nenhuma notificação não lida" : `${naoLidas} não lida${naoLidas > 1 ? "s" : ""}`}</h2>
          <div className={d.acoes}>
            <label className={d.acoes}>
              <input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} />
              Só não lidas
            </label>
            {naoLidas > 0 && (
              <button type="button" onClick={() => void act("/api/bff/notificacoes/lidas")} disabled={busy}>
                Marcar todas como lidas
              </button>
            )}
          </div>
        </div>
        {itens.length === 0 ? (
          <p className={d.nota}>Você está em dia. Publicações novas e prazos importantes aparecerão aqui.</p>
        ) : (
          <ul className={d.lista}>
            {(todas ? itens : itens.slice(0, 5)).map((n) => (
              <Item key={n.id} n={n} busy={busy} onRead={(id) => void act(`/api/bff/notificacoes/${id}/lida`)} />
            ))}
          </ul>
        )}
        {itens.length > 5 && (
          <button type="button" className={s.showMore} style={quietButton} aria-expanded={todas} onClick={() => setTodas((v) => !v)}>
            {todas ? "Mostrar menos" : `Mostrar todas (${itens.length})`}
          </button>
        )}
        <p className={d.nota}>Os avisos são um apoio: não substituem a conferência do prazo, e a decisão é do advogado responsável.</p>
      </div>
    </section>
  );
}
