"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import d from "../decisao/decisao.module.css";
import s from "../mission-control/mission-control.module.css";
import { callApi, friendlyError } from "../prazos/api";

type Campo = "NUMERO" | "CLASSE" | "ORGAO" | "ASSUNTO" | "MOVIMENTACAO" | "COMUNICACAO" | "ATO" | "ANALISE_IA" | "ANALISE_IA_NAO_REVISADA";

export type ResultadoPesquisa = {
  itens: {
    numeroProcesso: string | null;
    mascara: string;
    sigilo: "PUBLICO" | "SEGREDO_DE_JUSTICA" | "NAO_VERIFICADO";
    classe: string | null;
    orgaoJulgador: string | null;
    prazosRegistrados: number | null;
    correspondencias: { campo: Campo; trecho: string | null }[];
  }[];
  truncado: boolean;
  limite: number;
};

const CAMPO: Record<Campo, string> = {
  NUMERO: "Número",
  CLASSE: "Classe",
  ORGAO: "Órgão julgador",
  ASSUNTO: "Assunto",
  MOVIMENTACAO: "Movimentação",
  COMUNICACAO: "Comunicação",
  ATO: "Ato do prazo",
  ANALISE_IA: "Análise com IA",
  ANALISE_IA_NAO_REVISADA: "Análise com IA (não revisada)",
};

type Resultado = ResultadoPesquisa["itens"][number];

const numeroDe = (r: Resultado) => r.numeroProcesso ?? r.mascara;
const chaveDe = (r: Resultado, i: number) => r.numeroProcesso ?? `${r.mascara}-${i}`;
const resumoDe = (r: Resultado) => (r.sigilo === "SEGREDO_DE_JUSTICA" ? "Segredo de justiça" : [r.classe, r.orgaoJulgador].filter(Boolean).join(" · ") || "Sem classe informada");

type State = { kind: "idle" } | { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: ResultadoPesquisa };

/** Processo selecionado: ações primeiro, depois onde o termo apareceu. */
function Painel({ r }: { r: Resultado }) {
  return (
    <section className={`${s.card} ${d.painel}`} aria-label="Processo encontrado">
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>{numeroDe(r)}</h2>
      </div>
      <p className={d.nota}>{[r.classe, r.orgaoJulgador].filter(Boolean).join(" · ") || "Sem classe informada"}</p>
      <div className={d.acoes}>
        {r.numeroProcesso && (
          <Link className={`${s.btn} ${d.cta}`} href={`/decisao?processo=${r.numeroProcesso}`}>
            Abrir em Decisões
          </Link>
        )}
        {r.numeroProcesso && Boolean(r.prazosRegistrados) && (
          <Link className={`${s.btn} ${s.btnSec}`} href={`/prazos?processo=${r.numeroProcesso}`}>
            Ver prazos ({r.prazosRegistrados})
          </Link>
        )}
        {!r.numeroProcesso && Boolean(r.prazosRegistrados) && (
          <Link className={`${s.btn} ${s.btnSec}`} href="/prazos">
            Abrir prazos ({r.prazosRegistrados})
          </Link>
        )}
      </div>
      <strong className={d.nota}>Onde o termo aparece</strong>
      <ul className={d.dados}>
        {r.correspondencias.map((c, i) => (
          <li key={i}>
            {CAMPO[c.campo]}
            {c.trecho ? `: ${c.trecho}` : " do processo"}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** O termo não vai para a URL da página (fica fora do histórico do navegador). */
export function ProcessSearch() {
  const [q, setQ] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const short = q.trim().length < 2;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (short) return;
    setState({ kind: "loading" });
    setEscolhido(null);
    const r = await callApi<ResultadoPesquisa>("GET", `/api/bff/pesquisa?q=${encodeURIComponent(q.trim())}`);
    if (!r.ok) {
      const message = r.code === "SEARCH_DISABLED" ? "Pesquisa indisponível: os módulos de prazos e de análise estão desligados neste ambiente." : r.status === 403 ? "Seu perfil não tem permissão para pesquisar processos." : friendlyError(r.status, r.code);
      return setState({ kind: "error", message });
    }
    setState({ kind: "ready", data: r.body });
  };

  const itens = state.kind === "ready" ? state.data.itens : [];
  const indice = Math.max(0, itens.findIndex((r, i) => chaveDe(r, i) === escolhido));
  const selecionado = itens[indice] ?? null;

  return (
    <>
      <section className={s.card} aria-label="Pesquisa em processos">
        <form role="search" onSubmit={submit} className={d.busca}>
          <input
            type="search"
            aria-label="Pesquisar nos processos"
            placeholder="Número do processo, classe, assunto, órgão ou movimentação"
            value={q}
            maxLength={120}
            autoFocus
            onChange={(e) => setQ(e.target.value)}
          />
          <button type="submit" disabled={short || state.kind === "loading"}>
            Pesquisar
          </button>
        </form>
        {state.kind === "idle" && <p className={d.nota}>Busca nos processos que o Orion já conhece do escritório.</p>}
        {state.kind === "loading" && <p role="status">Pesquisando…</p>}
        {state.kind === "error" && <p role="alert">{state.message}</p>}
        {state.kind === "ready" && (
          <p role="status" className={d.nota}>
            {itens.length === 0 ? "Nenhum processo encontrado." : state.data.truncado ? `Mostrando os primeiros ${state.data.limite} processos. Refine a pesquisa.` : `${itens.length} processo(s) encontrado(s).`}
          </p>
        )}
      </section>
      {selecionado && (
        <div className={s.mestre}>
          <div className={d.coluna}>
            <section className={s.card} aria-label="Resultados">
              <ul className={d.lista}>
                {itens.map((r, i) => (
                  <li key={chaveDe(r, i)} data-testid="resultado">
                    <button type="button" className={`${d.linha} ${d.processo} ${i === indice ? d.atual : ""}`} aria-pressed={i === indice} onClick={() => setEscolhido(chaveDe(r, i))}>
                      <span className={d.numero}>{numeroDe(r)}</span>
                      <span className={`${d.sub} ${d.fim}`}>{r.prazosRegistrados ? `${r.prazosRegistrados} prazo(s)` : ""}</span>
                      <span className={`${d.sub} ${d.pendencia}`}>{resumoDe(r)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <div className={d.coluna} key={chaveDe(selecionado, indice)}>
            <Painel r={selecionado} />
          </div>
        </div>
      )}
    </>
  );
}
