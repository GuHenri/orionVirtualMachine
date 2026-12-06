"use client";

import type { AnalysisCitation, AnalysisResult, LegacyAnalysisResult, Obligation } from "@juridico-ia/contracts";
import { brDate } from "../mission-control/dates";
import { rotuloDeMotivo } from "./motivos";
import type { PrazoProvisorio } from "./types";

/**
 * Exibição do resultado da análise em UMA página: primeiro o que está acontecendo (Resumo Processual), depois o que o
 * advogado pode fazer (Sugestões Assistidas). Cada informação aparece uma vez: o prazo fica dentro da obrigação a que
 * se refere, e a data vem só do motor de prazos.
 */

const mut = { color: "var(--mc-mut, #5c6570)" } as const;
const secao = { borderTop: "1px solid var(--mc-line, #d5dbe1)", marginTop: 16, paddingTop: 8 } as const;
const etiqueta = { display: "inline-block", border: "1px solid var(--mc-line, #d5dbe1)", borderRadius: 999, padding: "0 8px", fontSize: 12, marginRight: 6 } as const;

const FASE: Record<string, string> = {
  INICIAL: "Fase inicial (ajuizamento, citação ou resposta)",
  INSTRUCAO: "Instrução (provas, perícia ou audiência)",
  DECISAO: "Decisão (concluso ou decisão de mérito recente)",
  RECURSAL: "Fase recursal",
  CUMPRIMENTO_OU_EXECUCAO: "Cumprimento de sentença ou execução",
  SUSPENSO: "Suspenso",
  ENCERRADO: "Encerrado (extinto, arquivado ou transitado em julgado)",
  INDETERMINADA: "Fase não identificável pelas fontes",
};

const POLO: Record<string, string> = {
  ATIVO: "polo ativo",
  PASSIVO: "polo passivo",
  TERCEIRO: "terceiro",
  TODAS_AS_PARTES: "todas as partes",
  JUIZO_OU_SERVENTIA: "juízo ou serventia",
  INDETERMINADO: "destinatário não identificado",
};

const ORDEM_PRIORIDADE: Record<string, number> = { URGENTE: 0, ALTA: 1, MEDIA: 2, BAIXA: 3 };
const PRIORIDADE: Record<string, string> = { URGENTE: "Urgente", ALTA: "Alta", MEDIA: "Média", BAIXA: "Baixa" };
const NIVEL: Record<string, string> = { ALTO: "Alto", MEDIO: "Médio", BAIXO: "Baixo", NAO_AVALIADO: "Não avaliado" };
const DIAS = { UTEIS: " úteis", CORRIDOS: " corridos", NAO_INFORMADO: "" } as const;
const UNIDADE: Record<string, string> = { DIAS: "dias", HORAS: "horas", MESES: "meses", ANOS: "anos" };

export function Citacoes({ itens }: { itens: Pick<AnalysisCitation, "source" | "refId" | "date">[] }) {
  if (!itens.length) return null;
  return <span style={{ fontSize: 12, ...mut }}> Fonte: {itens.map((c) => `${c.source.toUpperCase()} ${c.refId}${c.date ? ` (${brDate(c.date)})` : ""}`).join("; ")}</span>;
}

/** Indício (nunca confirmação) de que a ordem alcança a parte representada: comparação determinística de polos. */
function relacaoComRepresentado(destinatario: string, representado: string | null): string | null {
  if (!representado) return null;
  if (destinatario === representado || destinatario === "TODAS_AS_PARTES") return "alcança a parte que o escritório representa (indício; confirmar)";
  if (destinatario === "ATIVO" || destinatario === "PASSIVO" || destinatario === "TERCEIRO") return "dirigida a outra parte";
  return null;
}

function PrazoDaObrigacao({ o, calc }: { o: Obligation; calc: PrazoProvisorio | undefined }) {
  if (!o.deadline) return null;
  const venc = calc?.calculation?.suggestedDueDate;
  return (
    <div style={{ fontSize: 14 }}>
      Prazo mencionado: {o.deadline.quantity} {UNIDADE[o.deadline.unit] ?? o.deadline.unit}
      {DIAS[o.deadline.dayKind]}
      {venc ? ` · vencimento provisório ${brDate(venc)} (motor de prazos)` : " · sem data calculada"}
      {calc && calc.reasons.length > 0 && <span style={mut}> ({calc.reasons.map(rotuloDeMotivo).join("; ")})</span>}
    </div>
  );
}

function SecaoDescartada({ titulo, issues }: { titulo: string; issues: string[] }) {
  return (
    <p role="note" style={mut}>
      {titulo} não passou na validação e foi descartado{issues.length ? ` (${issues.join(", ")})` : ""}. Nada dele foi salvo.
    </p>
  );
}

export function ResultadoAtual({ r, prazos }: { r: AnalysisResult; prazos: PrazoProvisorio[] }) {
  const s = r.processSummary;
  const a = r.assistedSuggestions;
  const acoes = a ? [...a.nextActions].sort((x, y) => (ORDEM_PRIORIDADE[x.priority] ?? 9) - (ORDEM_PRIORIDADE[y.priority] ?? 9)) : [];
  return (
    <>
      <section aria-label="Resumo processual" style={secao}>
        <h4 style={{ margin: "4px 0" }}>O que está acontecendo</h4>
        {!s ? (
          <SecaoDescartada titulo="O resumo processual" issues={r.sections.processSummary.issues} />
        ) : (
          <>
            <p style={{ margin: "4px 0" }}>
              <span style={etiqueta}>{FASE[s.stage.value] ?? s.stage.value}</span>
            </p>
            <p>
              {s.overview}
              <Citacoes itens={s.citations} />
            </p>
            <p>
              <strong>Situação atual: </strong>
              {s.currentSituation}
            </p>
            <details>
              <summary>Por que esta fase e acontecimentos relevantes</summary>
              <p style={{ fontSize: 13, ...mut }}>{s.stage.rationale}</p>
              {s.keyEvents.length > 0 && (
                <ol style={{ marginTop: 4 }}>
                  {s.keyEvents.map((e, i) => (
                    <li key={i}>
                      {e.date ? <strong>{brDate(e.date)}: </strong> : null}
                      {e.description}
                      <Citacoes itens={e.citations} />
                    </li>
                  ))}
                </ol>
              )}
            </details>
          </>
        )}
        {r.warnings.length > 0 && (
          <div aria-label="Limitações">
            <strong>Limitações das fontes e da análise</strong>
            <ul style={{ marginTop: 4 }}>
              {r.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section aria-label="Sugestões assistidas" style={secao}>
        <h4 style={{ margin: "4px 0" }}>O que o advogado pode fazer</h4>
        <p style={{ marginTop: 0, fontSize: 13, ...mut }}>
          {r.representedPole
            ? `Sugestões consideram que o escritório representa o ${POLO[r.representedPole]}.`
            : "Polo representado não informado: as sugestões não consideram qual parte o escritório representa."}{" "}
          Nada aqui confirma aplicabilidade nem prazo.
        </p>
        {!a ? (
          <SecaoDescartada titulo="As sugestões assistidas" issues={r.sections.assistedSuggestions.issues} />
        ) : (
          <>
            <p style={{ margin: "4px 0" }}>
              <span style={etiqueta}>Prioridade {PRIORIDADE[a.triage.priority] ?? a.triage.priority}</span>
              <span style={etiqueta}>Impacto {NIVEL[a.triage.impact] ?? a.triage.impact}</span>
              <span style={{ fontSize: 13, ...mut }}>
                {a.triage.rationale} (confiança {Math.round(a.triage.confidence * 100)}%)
              </span>
            </p>
            {acoes.length > 0 && (
              <div aria-label="Próximas ações">
                <strong>Próximas ações</strong>
                <ol style={{ marginTop: 4 }}>
                  {acoes.map((x, i) => (
                    <li key={i}>
                      <span style={etiqueta}>{PRIORIDADE[x.priority] ?? x.priority}</span>
                      {x.description} <span style={{ fontSize: 13, ...mut }}>{x.rationale}</span>
                      <Citacoes itens={x.citations} />
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <div aria-label="Obrigações e prazos">
              <strong>Obrigações e prazos</strong>
              <p role="note" style={{ margin: "2px 0", fontSize: 13, ...mut }}>
                A IA só aponta o prazo mencionado; a data é do motor de prazos, é provisória e precisa de conferência na tela de Prazos.
              </p>
              {a.obligations.length === 0 ? (
                <p>Nenhuma obrigação identificada.</p>
              ) : (
                <ul style={{ marginTop: 4 }}>
                  {a.obligations.map((o, i) => {
                    const relacao = relacaoComRepresentado(o.addresseePole, r.representedPole);
                    return (
                      <li key={i} style={{ marginBottom: 6 }}>
                        {o.description} <span style={mut}>· para {POLO[o.addresseePole] ?? o.addresseePole}</span>
                        {relacao && <em style={mut}> · {relacao}</em>}
                        <PrazoDaObrigacao o={o} calc={prazos.find((p) => p.candidateIndex === i)} />
                        <Citacoes itens={o.citations} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            {a.risks.length > 0 && (
              <div aria-label="Riscos">
                <strong>Riscos</strong>
                <ul style={{ marginTop: 4 }}>
                  {a.risks.map((x, i) => (
                    <li key={i}>
                      <span style={etiqueta}>{NIVEL[x.level] ?? x.level}</span>
                      {x.description}
                      <Citacoes itens={x.citations} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}

/** Análises geradas antes do Decision Support (prompts v1 a v3): exibidas como foram gravadas. */
export function ResultadoLegado({ r, prazos }: { r: LegacyAnalysisResult; prazos: PrazoProvisorio[] }) {
  return (
    <>
      <p role="note" style={mut}>
        Análise no formato anterior (gerada antes do resumo processual e das sugestões assistidas).
      </p>
      {r.warnings.length > 0 && (
        <section aria-label="Avisos">
          <strong>Avisos</strong>
          <ul>
            {r.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Resumo">
        <h4>Resumo</h4>
        <p>{r.summary || "Sem resumo: a fonte estava incompleta."}</p>
      </section>
      {r.commands.length > 0 && (
        <section aria-label="Comandos identificados">
          <h4>O que a publicação manda fazer</h4>
          <ul>
            {r.commands.map((c, i) => (
              <li key={i}>
                {c.description}
                {c.addressee ? ` (destinatário: ${c.addressee})` : ""} <em style={mut}>aplicabilidade ao escritório não verificada</em>
                <Citacoes itens={c.citations} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Prazos sugeridos pela IA">
        <h4>Prazos sugeridos</h4>
        <p role="note" style={{ marginTop: 0 }}>
          <strong>Provisórios:</strong> a IA não calcula datas nem confirma prazo. As datas abaixo vêm do motor de prazos e precisam de conferência na tela de Prazos.
        </p>
        {r.deadlineCandidates.length === 0 ? (
          <p>Nenhum prazo identificado.</p>
        ) : (
          <ul>
            {r.deadlineCandidates.map((p, i) => {
              const calc = prazos.find((x) => x.candidateIndex === i);
              const venc = calc?.calculation?.suggestedDueDate;
              return (
                <li key={i}>
                  {p.quantity} {p.unit.toLowerCase()}
                  {DIAS[p.dayKind]}: {p.context}
                  {venc ? ` · vencimento provisório ${brDate(venc)}` : " · sem data calculada"}
                  {calc && calc.reasons.length > 0 && <span style={mut}> ({calc.reasons.join(", ")})</span>}
                  <Citacoes itens={p.citations} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {r.triageSuggestion && (
        <section aria-label="Triagem sugerida">
          <h4>Triagem sugerida</h4>
          <p>
            {r.triageSuggestion.status} · prioridade {r.triageSuggestion.priority} · impacto {r.triageSuggestion.impact} · confiança {Math.round(r.triageSuggestion.confidence * 100)}%
          </p>
          <p>{r.triageSuggestion.rationale}</p>
        </section>
      )}
    </>
  );
}
