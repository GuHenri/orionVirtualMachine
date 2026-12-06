"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ETAPA_TEXT, FALHA_TEXT, POLL_MS, STATUS_TEXT, formatRemaining, remainingMs, type Execucao } from "../prazos/automacao";
import { friendly, getJson, postJson } from "./http";

type Started = { iniciada: boolean; execucao: Execucao };

// Conta sem inscrição OAB (ex.: conta antiga de escritório) não tem busca: não há o que mostrar.
const SILENT = new Set(["NO_ACTIVE_OAB", "IDENTITY_NOT_VERIFIED", "UNAUTHENTICATED"]);
const RETRY = new Set<Execucao["status"]>(["FAILED", "INTERRUPTED", "PARTIAL"]);

const card = { border: "1px solid var(--mc-line, #d5dbe1)", borderRadius: 8, padding: "12px 16px", margin: "8px 0 16px", fontSize: 14, lineHeight: 1.5 } as const;
const track = { height: 8, borderRadius: 4, background: "var(--mc-line, #d5dbe1)", overflow: "hidden", margin: "8px 0" } as const;
const muted = { color: "var(--mc-mut, #5c6570)" } as const;

const STEPS = [
  { id: "DISCOVERY", label: "Publicações no DJEN" },
  { id: "ANALYSIS", label: "Análise dos processos (DataJud)" },
  { id: "DONE", label: "Sugestões de prazo prontas" },
] as const;

function stepState(run: Execucao, index: number): "feito" | "atual" | "pendente" {
  const current = STEPS.findIndex((s) => s.id === run.etapa);
  if (run.status !== "RUNNING") return "feito";
  return index < current ? "feito" : index === current ? "atual" : "pendente";
}

/**
 * Busca AUTOMÁTICA pela OAB (mecanismo existente): na primeira visita autenticada pede o início; o servidor é idempotente e respeita as
 * flags do módulo. Mostra etapa, progresso, tempo estimado e contadores (nunca OAB nem teor); avisa quando a busca está desligada e
 * chama `onFinished` quando a execução termina, para a lista de prazos recarregar. Descobrir uma publicação não comprova representação.
 */
export function AutoDiscovery({ onFinished }: { onFinished?: () => void }) {
  const [run, setRun] = useState<Execucao | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const asked = useRef(false);

  const start = useCallback(async (automatico: boolean) => {
    setBusy(true);
    setMessage(null);
    const r = await postJson<Started>("/api/bff/auth/onboarding/descoberta", automatico ? { automatico: true } : {});
    setBusy(false);
    if (r.ok) setRun(r.body.execucao);
    else if (!SILENT.has(r.code)) setMessage(friendly(r.code));
  }, []);

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void start(true);
  }, [start]);

  useEffect(() => {
    if (run?.status !== "RUNNING") return;
    const t = setInterval(async () => {
      const r = await getJson<{ itens: Execucao[] }>("/api/bff/prazos/automacao/execucoes");
      const latest = r.ok ? r.body.itens?.[0] : undefined;
      setNow(Date.now());
      if (!latest) return;
      setRun(latest);
      if (latest.status !== "RUNNING") onFinished?.();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [run?.status, onFinished]);

  if (message) {
    return (
      <p role="alert" style={{ ...card, ...muted }}>
        {message}
      </p>
    );
  }
  if (!run) {
    return busy ? (
      <p role="status" style={{ ...card, ...muted }}>
        Iniciando a busca dos seus processos…
      </p>
    ) : null;
  }

  const running = run.status === "RUNNING";
  const total = run.processosEncontrados;
  const pct = total > 0 ? Math.round((run.processosAnalisados / total) * 100) : 0;
  const eta = remainingMs(run, now);
  return (
    <section aria-label="Busca automática de processos e prazos" style={card}>
      <div role="status" aria-live="polite">
        <strong>{running ? "Buscando seus processos e prazos" : `Busca automática: ${STATUS_TEXT[run.status]}.`}</strong>
        {running && <span style={muted}> — {ETAPA_TEXT[run.etapa]}</span>}
      </div>
      <ol aria-label="Etapas da busca" style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", listStyle: "none", padding: 0, margin: "8px 0" }}>
        {STEPS.map((s, i) => {
          const st = stepState(run, i);
          return (
            <li key={s.id} aria-current={st === "atual" ? "step" : undefined} style={{ fontWeight: st === "atual" ? 600 : 400, ...(st === "pendente" ? muted : {}) }}>
              {st === "feito" ? "✓" : `${i + 1}.`} {s.label}
            </li>
          );
        })}
      </ol>
      {running && run.etapa === "ANALYSIS" && total > 0 && (
        <>
          <div role="progressbar" aria-label="Processos analisados" aria-valuemin={0} aria-valuemax={total} aria-valuenow={run.processosAnalisados} style={track}>
            <div style={{ width: `${pct}%`, height: "100%", background: "var(--mc-acc, #3F5FC4)", transition: "width .4s" }} />
          </div>
          <p style={{ margin: 0 }}>
            {run.processosAnalisados} de {total} processo(s) analisado(s){eta !== null && <> · tempo restante: {formatRemaining(eta)}</>}
          </p>
        </>
      )}
      <p style={{ margin: "4px 0 0" }}>
        {run.processosEncontrados} processo(s) encontrado(s); {run.processosAnalisados} analisado(s); {run.prazosCriados} sugestão(ões) de prazo para conferência.
      </p>
      {running && (
        <p style={{ margin: "4px 0 0", ...muted }}>
          Cada processo é consultado com um intervalo para respeitar o limite do DataJud, então a análise pode levar vários minutos. Você pode sair desta tela: a busca continua.
        </p>
      )}
      {run.codigoDaFalha && <p role="note" style={{ margin: "4px 0 0" }}>{FALHA_TEXT[run.codigoDaFalha] ?? "A busca terminou com ressalvas."}</p>}
      <p style={{ margin: "4px 0 0", ...muted }}>
        {run.aviso} A descoberta de uma publicação não comprova representação processual.
      </p>
      {!running && RETRY.has(run.status) && (
        <button type="button" disabled={busy} onClick={() => void start(false)} style={{ marginTop: 8 }}>
          Buscar novamente
        </button>
      )}
    </section>
  );
}

/**
 * Aviso curto para outras telas (ex.: Mission Control): só aparece enquanto há busca em andamento e leva a Prazos, onde está o detalhe.
 */
export function DiscoveryInProgress() {
  const [run, setRun] = useState<Execucao | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const r = await getJson<{ itens?: Execucao[] }>("/api/bff/prazos/automacao/execucoes");
      if (alive) setRun(r.ok ? (r.body.itens?.[0] ?? null) : null);
    };
    void load();
    const t = setInterval(() => void load(), POLL_MS * 2);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  if (run?.status !== "RUNNING") return null;
  const eta = remainingMs(run);
  return (
    <aside role="status" aria-label="Busca de processos em andamento" style={{ ...card, background: "var(--mc-tint, #E9EEFB)" }}>
      <strong>Busca dos seus processos em andamento.</strong> {ETAPA_TEXT[run.etapa]} {run.processosAnalisados} de {run.processosEncontrados} processo(s) analisado(s)
      {eta !== null && <> · tempo restante: {formatRemaining(eta)}</>}.{" "}
      <Link href="/prazos" style={{ color: "var(--mc-acc, #3F5FC4)" }}>
        Acompanhar em Prazos
      </Link>
    </aside>
  );
}
