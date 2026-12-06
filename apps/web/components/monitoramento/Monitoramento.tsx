"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { friendly, getJson, postJson } from "../auth/http";
import { formatCnj } from "../legal-lab/format";
import s from "./monitoramento.module.css";

type Estado = {
  disponivel: boolean;
  ativo: boolean;
  intervalos: { djenMinutos: number; datajudMinutos: number };
  djen: { ultimaConsultaEm: string | null; estado: string | null } | null;
  processosMonitorados: number;
  naoLidas: number;
};
type Aviso = { id: string; processo: string; disponibilizadaEm: string };

const REFRESH_MS = 60_000;
const SHOWN = 3;

const ESTADO_TEXT: Record<string, string> = {
  DJEN_UNAVAILABLE: "O DJEN não respondeu na última consulta; nova tentativa em breve.",
  DJEN_INCOMPLETE: "A última consulta ao DJEN veio incompleta; será repetida.",
  OAB_UNAVAILABLE: "O monitoramento parou: a inscrição OAB não está mais ativa.",
};

export function every(minutes: number): string {
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  return `${minutes} min`;
}

/** "há 3 min", "há 2 h", "há 4 dias". Sem data: "ainda não consultado". */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return "ainda não consultado";
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return "agora há pouco";
  if (min < 60) return `há ${min} min`;
  if (min < 48 * 60) return `há ${Math.round(min / 60)} h`;
  return `há ${Math.round(min / 1_440)} dias`;
}

const brDate = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Monitoramento automático dos processos. Mostra o estado em uma linha e só lista avisos quando há publicação nova. Abrir a página já
 * pede o estado ao servidor, que confere o relógio salvo e recupera o que ficou atrasado enquanto o sistema esteve desligado.
 */
export function Monitoramento() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const load = useCallback(async () => {
    const e = await getJson<Estado>("/api/bff/prazos/monitoramento/estado");
    if (!e.ok) {
      setEstado(null);
      return;
    }
    setEstado(e.body);
    if (e.body.naoLidas > 0) {
      const a = await getJson<{ itens: Aviso[] }>("/api/bff/prazos/monitoramento/avisos");
      if (a.ok) setAvisos(a.body.itens ?? []);
    } else {
      setAvisos([]);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  async function act(path: string, body?: unknown) {
    setBusy(true);
    setErro(null);
    const r = await postJson(`/api/bff/prazos/monitoramento/${path}`, body ?? {});
    if (!r.ok) setErro(friendly(r.code));
    await load();
    setBusy(false);
  }

  if (!estado?.disponivel) return null;

  const falha = estado.ativo ? (estado.djen?.estado ? ESTADO_TEXT[estado.djen.estado] : undefined) : estado.djen?.estado === "OAB_UNAVAILABLE" ? ESTADO_TEXT.OAB_UNAVAILABLE : undefined;

  return (
    <section className={s.card} aria-label="Monitoramento automático de processos">
      <div className={s.row}>
        <div>
          <h2 className={s.title}>
            Monitoramento automático
            <span className={`${s.state} ${estado.ativo ? s.stateOn : ""}`}>{estado.ativo ? "Ativo" : "Desligado"}</span>
          </h2>
          <p className={s.hint}>
            {estado.ativo
              ? `DJEN a cada ${every(estado.intervalos.djenMinutos)} · DataJud a cada ${every(estado.intervalos.datajudMinutos)} · última consulta ${ago(estado.djen?.ultimaConsultaEm ?? null)}`
              : "Ao ativar, o Orion consulta o DJEN e o DataJud pela sua inscrição OAB, em segundo plano, mesmo com você desconectado, e avisa de publicação nova."}
          </p>
        </div>
        <div className={s.actions}>
          {estado.ativo ? (
            <>
              <button type="button" className={s.btnGhost} disabled={busy} onClick={() => void act("atualizar")}>
                Atualizar agora
              </button>
              <button type="button" className={s.btnGhost} disabled={busy} onClick={() => void act("desativar")}>
                Pausar
              </button>
            </>
          ) : (
            <button type="button" className={s.btn} disabled={busy} onClick={() => void act("ativar")}>
              Ativar monitoramento
            </button>
          )}
        </div>
      </div>

      {falha && (
        <p role="note" className={s.hint}>
          {falha}
        </p>
      )}
      {erro && (
        <p role="alert" className={s.error}>
          {erro}
        </p>
      )}

      {avisos.length > 0 && (
        <>
          <ul className={s.notices} aria-label="Publicações novas">
            {avisos.slice(0, SHOWN).map((a) => (
              <li key={a.id} className={s.notice}>
                <span className={s.noticeText}>
                  <span className={s.tagNew}>Nova publicação</span>
                  <span className={s.proc}>
                    {formatCnj(a.processo)} · {brDate(a.disponibilizadaEm)}
                  </span>
                </span>
                <Link href="/prazos">Ver prazos</Link>
              </li>
            ))}
          </ul>
          <div className={s.row}>
            <span className={s.more}>{estado.naoLidas > SHOWN ? `+${estado.naoLidas - SHOWN} publicação(ões) nova(s)` : ""}</span>
            <button type="button" className={s.btnGhost} disabled={busy} onClick={() => void act("avisos/lidos")}>
              Marcar como lidas
            </button>
          </div>
        </>
      )}
    </section>
  );
}
