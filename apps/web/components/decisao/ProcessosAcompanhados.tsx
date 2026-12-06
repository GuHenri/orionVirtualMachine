"use client";

import { useRef, useState } from "react";
import { useRemote } from "../legal-explorer/useExplorerData";
import { brDate, isoDay, prazoSituacao } from "../mission-control/dates";
import s from "../mission-control/mission-control.module.css";
import { quietButton } from "../mission-control/quiet-button";
import { useToday } from "../mission-control/useMissions";
import d from "./decisao.module.css";
import { mensagemDeErro, type ProcessoAcompanhado, type ProcessosAcompanhados as Dados } from "./types";

const LIMITE = 5;

export const NIVEL: Record<ProcessoAcompanhado["atencao"]["nivel"], { rotulo: string; tag: string | undefined; barra: string | undefined }> = {
  URGENTE: { rotulo: "Urgente", tag: s.tagCrit, barra: d.crit },
  ALTA: { rotulo: "Alta", tag: s.tagWarn, barra: d.warn },
  MEDIA: { rotulo: "Média", tag: s.tagAcc, barra: "" },
  BAIXA: { rotulo: "Baixa", tag: s.tagMute, barra: "" },
};

/** Processos acompanhados pelo escritório; ao recarregar (depois de cada análise) mantém a lista anterior na tela. */
export function useProcessos(versao: number) {
  const remote = useRemote<Dados>(`/api/bff/analises/processos${versao ? `?_v=${versao}` : ""}`);
  const ultimo = useRef<Dados | null>(null);
  if (remote?.kind === "ready" && Array.isArray(remote.data?.itens)) ultimo.current = remote.data;
  return { remote, dados: ultimo.current };
}

/**
 * Lista compacta: uma linha por processo (prioridade, número, classe e vencimento). O resto fica no painel do selecionado.
 * Falhas aqui não usam `role="alert"` para não competir com os avisos do formulário manual.
 */
export function ProcessosAcompanhados({ remote, dados, selecionado, onSelecionar }: ReturnType<typeof useProcessos> & { selecionado: string | null; onSelecionar: (numero: string) => void }) {
  const [todos, setTodos] = useState(false);
  const hoje = useToday();
  return (
    <section className={s.card} aria-label="Seus processos">
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>
          Seus processos{dados ? <span className={s.cardCount}> ({dados.itens.length})</span> : null}
        </h2>
        {dados && dados.itens.length > LIMITE && (
          <button type="button" className={s.showMore} style={quietButton} aria-expanded={todos} onClick={() => setTodos((v) => !v)}>
            {todos ? "Mostrar menos" : "Mostrar todos"}
          </button>
        )}
      </div>
      {dados ? null : !remote || remote.kind === "loading" ? (
        <p className={s.prioEmpty}>Carregando processos…</p>
      ) : remote.kind === "error" ? (
        <p className={s.prioEmpty}>Não foi possível carregar os processos acompanhados. {mensagemDeErro(0, remote.error.code, remote.error.message)}</p>
      ) : null}
      {dados &&
        (dados.itens.length === 0 ? (
          <p className={s.prioEmpty}>Nenhum processo seu ainda. Use a consulta automática por OAB em Prazos para trazer os seus processos.</p>
        ) : (
          <ul className={d.lista}>
            {dados.itens.slice(0, todos ? undefined : LIMITE).map((p) => {
              const n = NIVEL[p.atencao.nivel];
              const sit = p.proximoPrazo && hoje ? prazoSituacao(p.proximoPrazo.data, isoDay(hoje)) : null;
              const atual = p.numeroProcesso === selecionado;
              return (
                <li key={p.numeroProcesso} aria-label={`Processo ${p.numeroProcesso}`} aria-current={atual ? "true" : undefined}>
                  <button type="button" className={`${d.linha} ${d.processo} ${n.barra ?? ""} ${atual ? d.atual : ""}`} aria-pressed={atual} onClick={() => onSelecionar(p.numeroProcesso)}>
                    <span className={d.numero}>{p.numeroProcesso}</span>
                    <span className={`${d.numero} ${d.fim}`}>{p.proximoPrazo ? brDate(p.proximoPrazo.data) : "sem prazo"}</span>
                    <span className={d.meta}>
                      <span className={`${s.tag} ${n.tag ?? ""}`}>{n.rotulo}</span>
                      <span className={d.sub} title={p.classe ?? undefined}>
                        {p.sigilo === "SEGREDO_DE_JUSTICA" ? "Segredo de justiça" : (p.classe ?? "Classe indisponível")}
                      </span>
                    </span>
                    <span className={`${d.sub} ${d.fim} ${sit?.nivel === "crit" ? d.textoCrit : ""}`}>{sit?.rotulo}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
    </section>
  );
}
