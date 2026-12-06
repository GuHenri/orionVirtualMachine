"use client";

import { useState } from "react";
import { formatBrasiliaDay, formatSourceDate } from "../legal-lab/format";
import { JsonViewer, labBox } from "../legal-lab/LabCommon";
import { CoverageBadge, SourceBadge } from "./Badges";
import { maskName, maskOab, usePrivacy } from "./privacy";
import { SOURCE_LABEL, type ProcessDetail, type SourceId } from "./types";

const POLO: Record<string, string> = { A: "Ativo", P: "Passivo", T: "Terceiro interessado", D: "Outro destinatário" };
const GRAU: Record<string, string> = { G1: "1º grau", G2: "2º grau", JE: "Juizado especial", TR: "Turma recursal" };

function Fact({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <>
      <dt style={{ color: "var(--mc-mut, #5c6570)" }}>{label}</dt>
      <dd style={{ margin: 0 }}>{value || <em style={{ color: "var(--mc-mut, #5c6570)" }}>não informado pela fonte</em>}</dd>
    </>
  );
}

const facts = { display: "grid", gridTemplateColumns: "minmax(130px, 190px) 1fr", gap: "6px 12px", margin: 0 } as const;

function Empty({ source, detail }: { source: SourceId; detail: ProcessDetail }) {
  const c = detail.cobertura[source];
  return (
    <p role="status" style={{ ...labBox, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <CoverageBadge coverage={c} source={source} />
      <span>
        {c.mensagem}
        {c.tentativaAnterior ? ` ${c.tentativaAnterior}` : ""}
      </span>
    </p>
  );
}

function PrivacyNotice({ what }: { what: string }) {
  return (
    <p role="note" style={{ ...labBox, color: "var(--mc-mut, #5c6570)" }}>
      🔒 {what} oculto(s) no modo privacidade. Desative o modo privacidade no topo da página para exibir.
    </p>
  );
}

export function SummaryTab({ detail }: { detail: ProcessDetail }) {
  const hide = usePrivacy();
  const pubs = detail.publicacoes;
  const latest = pubs[0];
  const parties = new Map<string, { nome: string | null; polo: string | null }>();
  const lawyers = new Map<string, { nome: string | null; oab: string | null; uf: string | null }>();
  pubs.forEach((p) => {
    p.destinatarios.forEach((d) => parties.set(`${d.nome}|${d.polo}`, d));
    p.advogados.forEach((a) => lawyers.set(`${a.oab}|${a.uf}|${a.nome}`, a));
  });

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section style={labBox} aria-labelledby="sum-id">
        <h3 id="sum-id" style={{ marginTop: 0 }}>
          Identificação <SourceBadge source="datajud" />
        </h3>
        {detail.datajud.processos.length === 0 ? (
          <Empty source="datajud" detail={detail} />
        ) : (
          detail.datajud.processos.map((p) => (
            <dl key={p.id ?? p.grau} style={{ ...facts, marginBottom: 12 }}>
              <Fact label="Grau" value={p.grau ? (GRAU[p.grau] ?? p.grau) : null} />
              <Fact label="Tribunal" value={p.tribunal} />
              <Fact label="Classe" value={p.classe} />
              <Fact label="Assunto(s)" value={p.assuntos.join("; ")} />
              <Fact label="Órgão julgador" value={p.orgaoJulgador} />
              <Fact label="Ajuizamento" value={p.dataAjuizamento ? formatSourceDate(p.dataAjuizamento) : null} />
              <Fact label="Última atualização" value={p.dataHoraUltimaAtualizacao ? formatSourceDate(p.dataHoraUltimaAtualizacao) : null} />
              <Fact label="Sistema" value={p.sistema} />
              {Boolean(p.nivelSigilo) && <Fact label="Nível de sigilo" value={String(p.nivelSigilo)} />}
            </dl>
          ))
        )}
      </section>

      <section style={labBox} aria-labelledby="sum-djen">
        <h3 id="sum-djen" style={{ marginTop: 0 }}>
          Última publicação, partes e advogados <SourceBadge source="djen" />
        </h3>
        {!latest ? (
          <Empty source="djen" detail={detail} />
        ) : (
          <>
            <dl style={facts}>
              <Fact label="Publicação" value={`${latest.tipoComunicacao ?? "Comunicação"} em ${formatSourceDate(latest.dataDisponibilizacao)}`} />
              <Fact label="Órgão" value={latest.orgao} />
              <Fact label="Classe" value={latest.classe} />
              <Fact
                label="Partes / destinatários"
                value={[...parties.values()].map((d) => `${maskName(d.nome, hide)} (${POLO[d.polo ?? ""] ?? d.polo ?? "polo não informado"})`).join("; ")}
              />
              <Fact
                label="Advogados"
                value={[...lawyers.values()].map((a) => `${maskName(a.nome, hide)} — OAB ${maskOab(a.oab, hide)}/${a.uf ?? "?"}`).join("; ")}
              />
            </dl>
            <p style={{ fontSize: 12, color: "var(--mc-mut, #5c6570)", marginBottom: 0 }}>Partes e advogados vêm apenas das comunicações do DJEN; o DataJud público não os fornece.</p>
          </>
        )}
      </section>

      <section style={labBox} aria-labelledby="sum-juris">
        <h3 id="sum-juris" style={{ marginTop: 0 }}>
          Jurisprudência <SourceBadge source="jurisprudencia" />
        </h3>
        {detail.decisoes.length === 0 ? (
          <Empty source="jurisprudencia" detail={detail} />
        ) : (
          <p style={{ margin: 0 }}>{detail.decisoes.length} decisão(ões) publicada(s) para este processo (aba “Decisões”).</p>
        )}
      </section>
    </div>
  );
}

const PAGE = 40;

export function MovementsTab({ detail }: { detail: ProcessDetail }) {
  const [newestFirst, setNewestFirst] = useState(true);
  const [grau, setGrau] = useState("");
  const [shown, setShown] = useState(PAGE);
  const graus = [...new Set(detail.movimentacoes.map((m) => m.grau).filter((g): g is string => Boolean(g)))];

  if (detail.movimentacoes.length === 0) return <Empty source="datajud" detail={detail} />;

  const list = detail.movimentacoes.filter((m) => !grau || m.grau === grau);
  const ordered = newestFirst ? list : [...list].reverse();
  return (
    <div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <SourceBadge source="datajud" />
        <span>{list.length} movimentação(ões)</span>
        <button type="button" onClick={() => setNewestFirst(!newestFirst)}>
          Ordem: {newestFirst ? "mais recentes primeiro" : "mais antigas primeiro"}
        </button>
        {graus.length > 1 && (
          <label>
            Grau{" "}
            <select value={grau} onChange={(e) => setGrau(e.target.value)}>
              <option value="">Todos</option>
              {graus.map((g) => (
                <option key={g} value={g}>
                  {GRAU[g] ?? g}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <ol aria-label="Linha do tempo de movimentações" style={{ listStyle: "none", margin: 0, padding: "0 0 0 14px", borderLeft: "2px solid var(--mc-line, #d5dbe2)" }}>
        {ordered.slice(0, shown).map((m, i) => (
          <li key={`${m.data}-${m.codigo}-${i}`} style={{ position: "relative", padding: "6px 0 10px 14px" }}>
            <span aria-hidden="true" style={{ position: "absolute", left: -21, top: 12, width: 10, height: 10, borderRadius: 999, background: "var(--mc-acc, var(--color-primary))" }} />
            <strong>{m.descricao ?? "Movimentação sem descrição"}</strong>
            <div style={{ fontSize: 13, color: "var(--mc-mut, #5c6570)" }}>
              {formatSourceDate(m.data)} · código {m.codigo ?? "—"}
              {m.grau ? ` · ${GRAU[m.grau] ?? m.grau}` : ""}
            </div>
          </li>
        ))}
      </ol>
      {shown < ordered.length && (
        <button type="button" onClick={() => setShown(shown + PAGE)}>
          Mostrar mais ({ordered.length - shown} restantes)
        </button>
      )}
    </div>
  );
}

export function PublicationsTab({ detail }: { detail: ProcessDetail }) {
  const hide = usePrivacy();
  if (detail.publicacoes.length === 0) return <Empty source="djen" detail={detail} />;
  return (
    <div style={{ display: "grid", gap: 12 }}>
      {detail.publicacoes.map((p, i) => (
        <article key={p.id ?? i} style={labBox} aria-label={`Publicação de ${formatSourceDate(p.dataDisponibilizacao)}`}>
          <h3 style={{ marginTop: 0 }}>
            {p.tipoComunicacao ?? "Comunicação"} — {formatSourceDate(p.dataDisponibilizacao)} <SourceBadge source="djen" />
          </h3>
          <dl style={facts}>
            <Fact label="Documento" value={p.tipoDocumento} />
            <Fact label="Órgão" value={p.orgao} />
            <Fact label="Classe" value={p.classe} />
            <Fact label="Meio" value={p.meio} />
            <Fact label="Destinatários" value={p.destinatarios.map((d) => `${maskName(d.nome, hide)} (${POLO[d.polo ?? ""] ?? d.polo ?? "polo n/i"})`).join("; ")} />
            <Fact label="Advogados" value={p.advogados.map((a) => `${maskName(a.nome, hide)} — OAB ${maskOab(a.oab, hide)}/${a.uf ?? "?"}`).join("; ")} />
          </dl>
          <h4>Conteúdo</h4>
          {hide ? (
            <PrivacyNotice what="O teor da publicação pode conter nomes de pessoas e foi" />
          ) : (
            <p style={{ whiteSpace: "pre-wrap", maxHeight: 260, overflow: "auto", margin: 0 }}>{p.texto ?? <em>não informado pela fonte</em>}</p>
          )}
          {p.link && (
            <p>
              <a href={p.link} target="_blank" rel="noopener noreferrer">
                Abrir na fonte oficial
              </a>
            </p>
          )}
        </article>
      ))}
    </div>
  );
}

export function DecisionsTab({ detail }: { detail: ProcessDetail }) {
  if (detail.decisoes.length === 0) {
    return (
      <>
        <Empty source="jurisprudencia" detail={detail} />
        <p style={{ fontSize: 13, color: "var(--mc-mut, #5c6570)" }}>A base de jurisprudência contém apenas decisões publicadas; processos recentes ou sem julgamento publicado não aparecem.</p>
      </>
    );
  }
  return (
    <div style={{ display: "grid", gap: 12 }}>
      {detail.decisoes.map((d, i) => (
        <article key={d.uuid ?? i} style={labBox} aria-label={`Decisão publicada em ${formatBrasiliaDay(d.dataPublicacao)}`}>
          <h3 style={{ marginTop: 0 }}>
            {d.subbase ?? d.base ?? "Decisão"} — {formatBrasiliaDay(d.dataPublicacao)} <SourceBadge source="jurisprudencia" />
          </h3>
          {d.segredoJustica && <p role="note">Segredo de justiça sinalizado pela fonte.</p>}
          <dl style={facts}>
            <Fact label="Relator" value={d.relator} />
            <Fact label="Órgão julgador" value={d.orgaoJulgador} />
            <Fact label="Julgamento" value={d.dataJulgamento ? formatBrasiliaDay(d.dataJulgamento) : null} />
            <Fact label="Resultado" value={d.decisao} />
          </dl>
          <h4>Ementa</h4>
          <p style={{ whiteSpace: "pre-wrap", maxHeight: 260, overflow: "auto", margin: 0 }}>{d.ementa ?? <em>não informada pela fonte</em>}</p>
          <p style={{ fontSize: 13, color: "var(--mc-mut, #5c6570)" }}>
            {d.inteiroTeor
              ? "Inteiro teor entregue pela fonte."
              : d.possuiInteiroTeor
                ? "A fonte indica que há inteiro teor, mas não o entregou na consulta."
                : "A fonte não indica inteiro teor."}
          </p>
        </article>
      ))}
    </div>
  );
}

export function RawTab({ detail }: { detail: ProcessDetail }) {
  const hide = usePrivacy();
  const [source, setSource] = useState<SourceId>("datajud");
  const data: Record<SourceId, unknown> = { djen: detail.raw.djen, datajud: detail.raw.datajud, jurisprudencia: detail.raw.jurisprudencia };
  return (
    <div>
      <div role="group" aria-label="Fonte do JSON" style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        {(Object.keys(data) as SourceId[]).map((s) => (
          <button key={s} type="button" aria-pressed={source === s} onClick={() => setSource(s)} style={{ fontWeight: source === s ? 700 : 400 }}>
            {SOURCE_LABEL[s]}
          </button>
        ))}
      </div>
      {hide ? <PrivacyNotice what="O JSON original contém dados pessoais e foi" /> : <JsonViewer key={source} title={`JSON original — ${SOURCE_LABEL[source]}`} data={data[source]} />}
    </div>
  );
}
