"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import s from "../../app/login.module.css";
import { friendly, getJson, postJson } from "./http";
import { LogoutButton } from "./LogoutButton";
import { ResendConfirmation } from "./ResendConfirmation";

type Onboarding = {
  estado: "ACTIVE" | "ACTIVE_DECLARED" | "EMAIL_UNVERIFIED" | "IDENTITY_REJECTED";
  nivelDeIdentidade: "AUTODECLARADA" | "VERIFICADA" | null;
  restricoes: string[];
  oab: { status: string; uf: string; oabFinal: string; nome: string | null; origemNome: "DJEN_REFERENCE" | null; declaracao: { versao: string | null; em: string | null } } | null;
  aviso: string;
  avisoDeBusca: string;
};
type Run = { status: string; etapa: string; processosEncontrados: number; processosAnalisados: number; prazosCriados: number; aviso: string };

const STATUS: Record<string, string> = { RUNNING: "Em andamento", COMPLETED: "Concluída", PARTIAL: "Concluída parcialmente", FAILED: "Não concluída", INTERRUPTED: "Interrompida" };

/**
 * Situação do cadastro: e-mail por confirmar, OAB AUTODECLARADA (conta ativa com permissões restritas; a busca automática EXISTENTE
 * roda sob as mesmas flags), declaração rejeitada ou identidade profissional VERIFICADA. Descobrir uma publicação não comprova
 * representação processual; os processos ficam para conferência na tela de Prazos.
 */
export function OnboardingPanel() {
  const [data, setData] = useState<Onboarding | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getJson<Onboarding>("/api/bff/auth/onboarding").then((r) => (r.ok ? setData(r.body) : setFailed(friendly(r.code))));
  }, []);

  useEffect(() => {
    if (!run || run.status !== "RUNNING") return;
    const t = setInterval(async () => {
      const r = await getJson<{ itens: Run[] }>("/api/bff/prazos/automacao/execucoes");
      if (r.ok && r.body.itens[0]) setRun(r.body.itens[0]);
    }, 5_000);
    return () => clearInterval(t);
  }, [run]);

  async function startSearch() {
    setBusy(true);
    setMessage(null);
    const r = await postJson<Run>("/api/bff/auth/onboarding/descoberta");
    setBusy(false);
    if (r.ok) setRun(r.body);
    else setMessage(friendly(r.code));
  }

  if (failed) {
    return (
      <p className={s.status} role="alert">
        {failed}
      </p>
    );
  }
  if (!data) return <p className={s.status}>Carregando…</p>;

  return (
    <div className={s.form}>
      {data.estado === "EMAIL_UNVERIFIED" && (
        <>
          <p className={s.hint}>Falta confirmar o seu e-mail. Abra o link que enviamos para continuar.</p>
          <ResendConfirmation authenticated />
        </>
      )}
      {(data.estado === "ACTIVE_DECLARED" || data.estado === "IDENTITY_REJECTED") && (
        <div className={s.panel}>
          <strong>{data.estado === "ACTIVE_DECLARED" ? "Inscrição em revisão" : "Declaração não aceita"}</strong>
          <p className={s.hint}>{data.estado === "ACTIVE_DECLARED" ? data.aviso : "A inscrição declarada não foi aceita na verificação independente. O acompanhamento de publicações e processos está desativado para esta conta."}</p>
          {data.restricoes.length > 0 && (
            <ul className={s.hint}>
              {data.restricoes.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {data.oab && (
            <dl className={s.dl}>
              {data.oab.nome && (
                <>
                  <dt>Nome</dt>
                  <dd>{data.oab.nome}</dd>
                </>
              )}
              <dt>Inscrição</dt>
              <dd>
                OAB/{data.oab.uf} {data.oab.oabFinal}
              </dd>
              {data.oab.origemNome && (
                <>
                  <dt>Origem do nome</dt>
                  <dd>Publicações do DJEN (referência provisória)</dd>
                </>
              )}
            </dl>
          )}
          {data.estado === "ACTIVE_DECLARED" && (
            <Link className={s.link} href="/prazos">
              Ir para Prazos
            </Link>
          )}
        </div>
      )}
      {data.estado === "ACTIVE" && (
        <>
          <p className={s.success} role="status">
            Sua conta está ativa.
          </p>
          <p className={s.note}>{data.avisoDeBusca}</p>
          {!run && (
            <button className={s.submit} type="button" disabled={busy} onClick={startSearch}>
              Iniciar busca de processos
            </button>
          )}
          {run && (
            <div className={s.panel} role="status" aria-live="polite">
              <strong>{STATUS[run.status] ?? run.status}</strong>
              <p className={s.hint}>
                {run.processosEncontrados} processo(s) encontrado(s); {run.processosAnalisados} analisado(s); {run.prazosCriados} sugestão(ões) de prazo para conferência.
              </p>
              <p className={s.hint}>{run.aviso} A descoberta de uma publicação não comprova representação processual.</p>
              <Link className={s.link} href="/prazos">
                Conferir processos e sugestões em Prazos
              </Link>
            </div>
          )}
          <Link className={s.link} href="/mission-control">
            Ir para o Mission Control
          </Link>
        </>
      )}
      {message && (
        <p className={s.status} role="alert">
          {message}
        </p>
      )}
      <LogoutButton className={s.link} label="Sair" />
    </div>
  );
}
