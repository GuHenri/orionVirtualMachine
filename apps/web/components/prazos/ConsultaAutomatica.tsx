"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { callApi, friendlyError } from "./api";
import { ETAPA_TEXT, FALHA_TEXT, POLL_MS, STATUS_TEXT as STATUS_GERAL, type Execucao } from "./automacao";

/**
 * Cadastro da OAB + consulta automática dos processos mais recentes + sugestões de prazo.
 * Garantias desta tela: a OAB é digitada, enviada no corpo e descartada (nunca vai para URL, armazenamento do navegador ou
 * resposta); só aparecem estado e contadores; as sugestões são informativas e pendentes de revisão (nada é confirmado aqui).
 */
const STATUS_TEXT: Record<Execucao["status"], string> = {
  ...STATUS_GERAL,
  INTERRUPTED: "Interrompida (reinício do sistema). Envie a OAB novamente para continuar.",
};
const box = { border: "1px solid var(--mc-line, #d5dbe1)", borderRadius: 8, padding: 12, marginTop: 12 } as const;

export function ConsultaAutomatica({ onFinished }: { onFinished?: () => void }) {
  const [uf, setUf] = useState("");
  const [oab, setOab] = useState("");
  const [run, setRun] = useState<Execucao | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wasRunning = useRef(false);

  const refresh = useCallback(async () => {
    const r = await callApi<{ itens: Execucao[] }>("GET", "/api/bff/prazos/automacao/execucoes");
    if (!r.ok) return;
    const latest = r.body.itens[0] ?? null;
    setRun(latest);
    if (wasRunning.current && latest && latest.status !== "RUNNING") onFinished?.();
    wasRunning.current = latest?.status === "RUNNING";
  }, [onFinished]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (run?.status !== "RUNNING") return;
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [run?.status, refresh]);

  const iniciar = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await callApi<Execucao>("POST", "/api/bff/prazos/automacao/oab", { uf: uf.trim(), numeroOab: oab.trim() });
    setBusy(false);
    if (!r.ok) {
      setError(friendlyError(r.status, r.code));
      return;
    }
    setUf("");
    setOab("");
    wasRunning.current = true;
    setRun(r.body);
  };

  const running = run?.status === "RUNNING";
  return (
    <section aria-label="Consulta automática por OAB" style={box}>
      <h3>Consulta automática por OAB</h3>
      <p>
        Informe a OAB: o sistema cadastra o advogado, busca os processos com publicações mais recentes e cria as <strong>sugestões de prazo</strong>.
        As sugestões são <strong>informativas e pendentes de revisão</strong>; nenhum prazo é confirmado automaticamente. A OAB não é guardada.
        A consulta pode levar vários minutos e continua mesmo que você troque de tela.
      </p>
      <form onSubmit={iniciar} aria-label="Cadastrar OAB e consultar" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end" }}>
        <label>
          UF da OAB a consultar
          <input value={uf} onChange={(e) => setUf(e.target.value.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase())} maxLength={2} size={3} required autoComplete="off" />
        </label>
        <label>
          Número da OAB a consultar
          <input value={oab} onChange={(e) => setOab(e.target.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 8))} inputMode="numeric" required autoComplete="off" />
        </label>
        <button type="submit" disabled={busy || running || uf.length !== 2 || oab.length === 0}>
          Cadastrar e consultar
        </button>
      </form>
      <div aria-live="polite">
        {error && <p role="alert" style={{ color: "#8a1c1c" }}>{error}</p>}
        {run && (
          <div role="status" style={{ marginTop: 8 }}>
            <strong>{STATUS_TEXT[run.status]}</strong>
            {running && <span> — {ETAPA_TEXT[run.etapa]}</span>}
            <ul>
              <li>Processos encontrados: {run.processosEncontrados}</li>
              <li>Processos analisados: {run.processosAnalisados}</li>
              <li>Publicações lidas: {run.publicacoesLidas}</li>
              <li>Sugestões de prazo criadas: {run.prazosCriados}</li>
              <li>Publicações sem indício de prazo: {run.semIndicioDePrazo}</li>
              <li>Processos com sigilo não verificado (ficam para conferência): {run.sigiloNaoVerificado}</li>
            </ul>
            {run.codigoDaFalha && <p role="note">{FALHA_TEXT[run.codigoDaFalha] ?? "A consulta terminou com ressalvas."}</p>}
            {!running && run.prazosCriados > 0 && <p>Veja as sugestões na lista de prazos desta página.</p>}
          </div>
        )}
      </div>
    </section>
  );
}
