"use client";

import { useState } from "react";
import d from "../decisao/decisao.module.css";
import { mensagemDeErro } from "../decisao/types";
import { brDate } from "../mission-control/dates";
import s from "../mission-control/mission-control.module.css";
import { callApi } from "./api";
import type { PrazoView } from "./types";

const ABERTOS = new Set(["SUGGESTED", "PENDING_REVIEW"]);
const novaChave = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

type Acao = "confirmar" | "corrigir" | "descartar";

/**
 * Decisão humana sobre um prazo sugerido (`deadline:confirm`): confirmar o cálculo do sistema, corrigir a data ou descartar.
 * Corrigir e descartar exigem justificativa. A API reconfere permissão, flag e estado, e grava a revisão com o autor.
 */
export function DecisaoPrazo({ prazo, onDecidido }: { prazo: PrazoView; onDecidido: () => void }) {
  const [justificativa, setJustificativa] = useState("");
  const [vencimento, setVencimento] = useState("");
  const [estado, setEstado] = useState<{ kind: "idle" } | { kind: "enviando" } | { kind: "erro"; msg: string }>({ kind: "idle" });
  if (!ABERTOS.has(prazo.status)) return null;

  const j = justificativa.trim();
  const sugerido = prazo.calculo.vencimentoSugerido;
  const ocupado = estado.kind === "enviando";

  async function decidir(acao: Acao) {
    const corpo = acao === "confirmar" ? (j ? { fundamento: j } : {}) : acao === "corrigir" ? { vencimento, justificativa: j } : { justificativa: j };
    setEstado({ kind: "enviando" });
    const r = await callApi("POST", `/api/bff/prazos/${prazo.id}/${acao}`, corpo, { "idempotency-key": novaChave() });
    if (!r.ok) {
      setEstado({ kind: "erro", msg: mensagemDeErro(r.status, r.code) });
      return;
    }
    setEstado({ kind: "idle" });
    onDecidido();
  }

  return (
    <section aria-label="Decisão sobre o prazo" className={d.caixaFirme}>
      <strong>Sua decisão sobre este prazo</strong>
      <p style={{ margin: "4px 0", color: "var(--mc-mut, #5c6570)" }}>
        Só você confirma prazo. A decisão fica registrada em seu nome, com a justificativa, na trilha de revisões.
      </p>
      <label style={{ display: "block" }}>
        Justificativa (obrigatória para corrigir ou descartar, mín. 10 caracteres)
        <textarea value={justificativa} onChange={(e) => setJustificativa(e.target.value)} rows={2} maxLength={2000} style={{ width: "100%" }} />
      </label>
      <label style={{ display: "block", marginTop: 8 }}>
        Vencimento conferido (para corrigir)
        <input type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
      </label>
      <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button type="button" className={`${s.btn} ${d.cta}`} onClick={() => void decidir("confirmar")} disabled={ocupado || !sugerido || (j.length > 0 && j.length < 10)}>
          {sugerido ? `Confirmar vencimento ${brDate(sugerido)}` : "Confirmar (sem cálculo do sistema)"}
        </button>
        <button type="button" className={`${s.btn} ${s.btnSec}`} onClick={() => void decidir("corrigir")} disabled={ocupado || !/^\d{4}-\d{2}-\d{2}$/.test(vencimento) || j.length < 10}>
          Corrigir data
        </button>
        <button type="button" className={`${s.btn} ${s.btnSec}`} onClick={() => void decidir("descartar")} disabled={ocupado || j.length < 10}>
          Descartar prazo
        </button>
      </div>
      {estado.kind === "erro" && <p role="alert">{estado.msg}</p>}
    </section>
  );
}
