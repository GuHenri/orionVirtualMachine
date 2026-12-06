"use client";

import Link from "next/link";
import { useRemote } from "../legal-explorer/useExplorerData";
import type { ProcessoAcompanhado, ProcessosAcompanhados } from "../decisao/types";
import { brDate, isoDay, prazoSituacao } from "./dates";
import { AlertIcon } from "./icons";
import s from "./mission-control.module.css";
import { useToday } from "./useMissions";

const NIVEL: Record<ProcessoAcompanhado["atencao"]["nivel"], { rotulo: string; tag: string | undefined }> = {
  URGENTE: { rotulo: "Urgente", tag: s.tagCrit },
  ALTA: { rotulo: "Alta", tag: s.tagWarn },
  MEDIA: { rotulo: "Média", tag: s.tagAcc },
  BAIXA: { rotulo: "Baixa", tag: s.tagMute },
};
const SITUACAO = { crit: s.tagCrit, warn: s.tagWarn, mute: s.tagMute };
const MAX = 4;

/**
 * Processos REAIS do escritório (análise prévia, sem IA), ou `null` quando indisponível
 * (flag desligada, perfil sem `ai:generate` ou resposta fora do formato: nunca derruba a página).
 */
export function useCarteira(): ProcessoAcompanhado[] | null {
  const remote = useRemote<ProcessosAcompanhados>("/api/bff/analises/processos");
  if (!remote || remote.kind !== "ready" || !Array.isArray(remote.data?.itens)) return null;
  return remote.data.itens;
}

/** Versão autônoma (busca a carteira sozinha); a página principal usa `PrioridadesPanel` com a carteira já carregada. */
export function PrioridadesDoEscritorio() {
  return <PrioridadesPanel itens={useCarteira()} />;
}

/**
 * "Prioridades do escritório": do mais urgente para o menos. A ordem é determinística
 * (prazo do motor + triagem da IA, ver `attention.ts` na API); a IA só sugere.
 */
export function PrioridadesPanel({ itens: todos }: { itens: ProcessoAcompanhado[] | null }) {
  const hoje = useToday();
  if (!todos) return null;
  const relevantes = todos.filter((p) => p.atencao.nivel !== "BAIXA" || p.acaoSugerida);
  const itens = relevantes.slice(0, MAX);
  const ocultos = relevantes.length - itens.length;
  return (
    <section className={s.card} aria-label="Prioridades do escritório">
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>
          <span className={s.cardIconCrit}>
            <AlertIcon />
          </span>
          Prioridades do escritório
        </h2>
        <Link href="/decisao" className={s.cardLink}>
          {ocultos > 0 ? `Ver todos os processos (+${ocultos})` : "Ver todos os processos"}
        </Link>
      </div>

      {itens.length === 0 ? (
        <p className={s.prioEmpty}>Nenhum processo com prazo próximo ou sugestão da IA. Use “Analisar com IA” em Decisões para ver o que fazer em cada processo.</p>
      ) : (
        <ol className={s.prioList} aria-label="Processos por prioridade">
          {itens.map((p, i) => {
            const n = NIVEL[p.atencao.nivel];
            const sev = p.atencao.nivel === "URGENTE" ? s.prioRowCrit : p.atencao.nivel === "ALTA" ? s.prioRowWarn : "";
            const sit = p.proximoPrazo && hoje ? prazoSituacao(p.proximoPrazo.data, isoDay(hoje)) : null;
            const nota = p.proximoPrazo?.confirmado ? "(confirmado)" : "(sugerido pelo motor, a confirmar)";
            const acao = p.acaoSugerida ? `O que fazer (sugestão da IA): ${p.acaoSugerida.descricao}` : null;
            return (
              <li key={p.numeroProcesso} className={`${s.prioRow} ${i === 0 ? s.prioRowTop : ""} ${sev}`} aria-label={`Processo ${p.numeroProcesso}, prioridade ${n.rotulo.toLowerCase()}`}>
                <span className={`${s.tag} ${n.tag ?? ""}`}>{n.rotulo}</span>
                <div className={s.prioMain}>
                  <div className={s.prioProc} title={p.atencao.motivos.join(" · ")}>
                    {p.numeroProcesso}
                    {p.classe && <span className={s.rowSub}> · {p.classe}</span>}
                  </div>
                  {acao && (
                    <div className={s.prioAction} title={acao}>
                      {acao}
                    </div>
                  )}
                </div>
                <div className={s.prioDeadline}>
                  {p.proximoPrazo && (
                    <>
                      <span className={s.srOnly}>
                        Próximo prazo: {brDate(p.proximoPrazo.data)} {nota}
                      </span>
                      <span aria-hidden="true" title={`Próximo prazo ${nota}`} className={s.prioDate}>
                        {brDate(p.proximoPrazo.data)}
                      </span>
                      {sit && (
                        <span aria-hidden="true" className={`${s.tag} ${SITUACAO[sit.nivel]}`}>
                          {sit.rotulo}
                        </span>
                      )}
                    </>
                  )}
                </div>
                <Link className={s.prioLink} href={`/decisao?processo=${p.numeroProcesso}`}>
                  {p.ultimaAnalise ? "Abrir análise" : "Analisar com IA"}
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
