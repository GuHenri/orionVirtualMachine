"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { brDate } from "../mission-control/dates";
import { accessFrom, callApi, friendlyError, type AccessState } from "./api";
import { ConsultaAutomatica } from "./ConsultaAutomatica";
import { POLE_LABEL } from "./labels";

/**
 * Gestão de vínculos: advogado monitorado (identidade só mascarada) e polo representado (declaração HUMANA).
 * Garantias desta tela:
 *  - a OAB e o número do processo são digitados, enviados no corpo da requisição e descartados: não vão para URL, armazenamento
 *    do navegador nem para a resposta; a tela só mostra máscaras;
 *  - nada aqui confirma prazos, comprova habilitação nos autos ou concede acesso a processos;
 *  - não há exclusão de dados (retenção não definida): só desativar, corrigir e retirar, com histórico preservado;
 *  - esconder controles NÃO é segurança: a permissão e a flag são exigidas pelo backend em cada chamada.
 */
type Advogado = { id: string; uf: string; oabHint: string; status: "ACTIVE" | "INACTIVE"; criadoEm: string };
type Vinculo = { id: string; processo: { mascara: string }; advogadoId: string; polo: "ATIVO" | "PASSIVO" | "TERCEIRO"; status: "ACTIVE" | "SUPERSEDED" | "WITHDRAWN"; declaradoEm: string };
type Reclass = { examinados: number; alterados: number; rebaixados: number; semEvidencia: number };
type Notice = { kind: "ok" | "error"; text: string };

const SITUACAO_ADV = { ACTIVE: "Ativo", INACTIVE: "Desativado" } as const;
const SITUACAO_VIN = { ACTIVE: "Ativo", SUPERSEDED: "Substituído por correção", WITHDRAWN: "Retirado" } as const;
const MOTIVO_ADV = { SUBSTITUIDO: "Foi substituído por outro cadastro", CADASTRO_INCORRETO: "O cadastro estava incorreto", NAO_MONITORADO_MAIS: "Deixou de ser monitorado" } as const;
const MOTIVO_VIN = { DECLARACAO_INCORRETA: "A declaração estava incorreta", REPRESENTACAO_ENCERRADA: "A representação foi encerrada" } as const;
const box = { border: "1px solid var(--mc-line, #d5dbe1)", borderRadius: 8, padding: 12, marginTop: 12 } as const;
const advLabel = (a: Advogado | undefined) => (a ? `OAB/${a.uf} ${a.oabHint}` : "advogado (não listado)");

const accessMessage: Record<Exclude<AccessState, "checking" | "ready">, string> = {
  disabled: "A gestão de vínculos está desligada neste ambiente. Nada pode ser cadastrado ou alterado aqui até que a administração a habilite.",
  forbidden: "Seu perfil não tem a permissão de gestão de vínculos. Peça a quem administra o escritório para conceder essa permissão, se for o caso.",
  unauthenticated: "Sua sessão expirou. Entre novamente no Orion.",
  unavailable: "Não foi possível carregar a gestão de vínculos agora (API indisponível ou com falha). Tente novamente em instantes.",
};

export function VinculosView() {
  const [access, setAccess] = useState<AccessState>("checking");
  const [advogados, setAdvogados] = useState<Advogado[]>([]);
  const [vinculos, setVinculos] = useState<Vinculo[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [suggestReclass, setSuggestReclass] = useState<string | null>(null);
  // Campos digitados: só em memória do componente; limpos após o envio bem-sucedido.
  const [uf, setUf] = useState("");
  const [oab, setOab] = useState("");
  const [proc, setProc] = useState("");
  const [advId, setAdvId] = useState("");
  const [polo, setPolo] = useState<Vinculo["polo"]>("ATIVO");
  const [panel, setPanel] = useState<{ kind: "desativar" | "corrigir" | "retirar"; id: string } | null>(null);
  const [panelValue, setPanelValue] = useState("");

  const reload = useCallback(async () => {
    const a = await callApi<{ itens: Advogado[] }>("GET", "/api/bff/prazos/vinculos/advogados");
    if (!a.ok) {
      setAccess(accessFrom(a.status, a.code));
      return;
    }
    const v = await callApi<{ itens: Vinculo[] }>("GET", "/api/bff/prazos/vinculos/representacoes");
    // Falha em qualquer das listas é erro visível: uma lista vazia silenciosa esconderia vínculos existentes.
    if (!v.ok) {
      setAccess(accessFrom(v.status, v.code));
      return;
    }
    setAdvogados(a.body.itens);
    setVinculos(v.body.itens);
    setAccess("ready");
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const activeAdvogados = advogados.filter((a) => a.status === "ACTIVE");
  const advById = new Map(advogados.map((a) => [a.id, a]));

  /** Executa uma operação, mostra o resultado em português e recarrega as listas. */
  async function run<T>(method: "POST", url: string, body: unknown, onOk: (r: T) => Notice | void): Promise<boolean> {
    setBusy(true);
    setNotice(null);
    const r = await callApi<T>(method, url, body);
    setBusy(false);
    if (!r.ok) {
      setNotice({ kind: "error", text: friendlyError(r.status, r.code) });
      if (r.status === 401) setAccess("unauthenticated");
      return false;
    }
    const n = onOk(r.body);
    if (n) setNotice(n);
    await reload();
    return true;
  }

  const cadastrar = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run<Advogado>("POST", "/api/bff/prazos/vinculos/advogados", { uf: uf.trim(), numeroOab: oab.trim() }, (a) => ({ kind: "ok", text: `Advogado cadastrado (${advLabel(a)}). A OAB completa não é exibida nem guardada.` }));
    if (ok) {
      setUf("");
      setOab("");
    }
  };

  const declarar = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run<Vinculo>("POST", "/api/bff/prazos/vinculos/representacoes", { numeroProcesso: proc, advogadoId: advId, polo }, (v) => ({ kind: "ok", text: `Polo declarado para o processo ${v.processo.mascara}. Os prazos já ingeridos só mudam de classificação quando você solicitar a reclassificação.` }));
    if (ok) setProc("");
  };

  const confirmPanel = async () => {
    if (!panel) return;
    const { kind, id } = panel;
    let ok = false;
    if (kind === "desativar") ok = await run<Advogado>("POST", `/api/bff/prazos/vinculos/advogados/${id}/desativar`, { motivo: panelValue }, () => ({ kind: "ok", text: "Advogado desativado. Os vínculos ativos dele foram encerrados; o histórico foi preservado." }));
    if (kind === "retirar") ok = await run<Vinculo>("POST", `/api/bff/prazos/vinculos/representacoes/${id}/retirar`, { motivo: panelValue }, () => ({ kind: "ok", text: "Vínculo retirado. O histórico foi preservado." }));
    if (kind === "corrigir") {
      ok = await run<Vinculo>("POST", `/api/bff/prazos/vinculos/representacoes/${id}/corrigir`, { polo: panelValue }, (v) => {
        setSuggestReclass(v.id);
        return { kind: "ok", text: `Vínculo corrigido para ${POLE_LABEL[v.polo]?.toLowerCase()}. A correção substitui a declaração anterior (o histórico fica preservado).` };
      });
    }
    if (ok) setPanel(null);
  };

  const reclassificar = async (id: string) => {
    await run<Reclass>("POST", `/api/bff/prazos/vinculos/representacoes/${id}/reclassificar`, {}, (r) => {
      setSuggestReclass(null);
      return {
        kind: "ok",
        text:
          `Reclassificação concluída: ${r.examinados} prazo(s) examinado(s), ${r.alterados} reclassificado(s)` +
          (r.rebaixados ? `, ${r.rebaixados} voltou/voltaram para revisão por evidências que deixaram de ser consistentes` : "") +
          (r.semEvidencia ? `, ${r.semEvidencia} sem evidência guardada para reavaliar` : "") +
          ". Nenhum prazo foi confirmado, decidido ou promovido: só a classificação do destinatário foi reavaliada.",
      };
    });
  };

  if (access === "checking") return <p role="status">Verificando permissões…</p>;
  if (access !== "ready")
    return (
      <p role="note" style={box}>
        {accessMessage[access]}
      </p>
    );

  return (
    <div>
      <ConsultaAutomatica onFinished={() => void reload()} />
      <section aria-label="O que são vínculos" style={box}>
        <strong>Como isto funciona</strong>
        <ul>
          <li>O vínculo é uma <strong>declaração feita por uma pessoa</strong> sobre o polo que o advogado monitorado representa em um processo. Ela <strong>não comprova habilitação nos autos</strong> e <strong>não dá acesso</strong> a nenhum processo.</li>
          <li>Com um vínculo, o sistema consegue avaliar se uma publicação é dirigida ao escritório. <strong>Destinatário com evidências consistentes não é prazo confirmado</strong>: confirmar prazos continua desabilitado.</li>
          <li>A OAB e o número do processo são usados só no envio e <strong>nunca são exibidos nem guardados</strong> aqui; a tela mostra apenas máscaras.</li>
          <li>Não há exclusão de dados: os registros são desativados, corrigidos ou retirados, e o histórico é preservado.</li>
        </ul>
      </section>

      <div aria-live="polite">
        {notice && (
          <p role={notice.kind === "error" ? "alert" : "status"} style={{ ...box, borderColor: notice.kind === "error" ? "#8a1c1c" : "#1f5c45" }}>
            {notice.text}
          </p>
        )}
        {suggestReclass && (
          <p role="note" style={box}>
            Vínculo corrigido. Os prazos já ingeridos continuam com a classificação antiga até a reclassificação.{" "}
            <button type="button" disabled={busy} onClick={() => void reclassificar(suggestReclass)}>
              Reclassificar destinatários agora
            </button>
          </p>
        )}
      </div>

      <section aria-label="Advogados monitorados" style={box}>
        <h3>Advogados monitorados</h3>
        {advogados.length === 0 ? (
          <p role="status">Nenhum advogado monitorado cadastrado. Sem isso, a identificação do destinatário fica indisponível.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Identidade (mascarada)</th>
                <th>Situação</th>
                <th>Cadastrado em</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {advogados.map((a) => (
                <tr key={a.id}>
                  <td>{advLabel(a)}</td>
                  <td>{SITUACAO_ADV[a.status]}</td>
                  <td>{brDate(a.criadoEm)}</td>
                  <td>
                    {a.status === "ACTIVE" && (
                      <button type="button" disabled={busy} onClick={() => { setPanel({ kind: "desativar", id: a.id }); setPanelValue("NAO_MONITORADO_MAIS"); }}>
                        Desativar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <form onSubmit={cadastrar} aria-label="Cadastrar advogado monitorado" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end", marginTop: 8 }}>
          <label>
            UF da OAB
            <input value={uf} onChange={(e) => setUf(e.target.value.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase())} maxLength={2} size={3} required autoComplete="off" />
          </label>
          <label>
            Número da OAB
            <input value={oab} onChange={(e) => setOab(e.target.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 8))} inputMode="numeric" required autoComplete="off" />
          </label>
          <button type="submit" disabled={busy || uf.length !== 2 || oab.length === 0}>
            Cadastrar advogado
          </button>
        </form>
      </section>

      <section aria-label="Vínculos de polo" style={box}>
        <h3>Vínculos de polo por processo</h3>
        {vinculos.length === 0 ? (
          <p role="status">Nenhum vínculo declarado ainda.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Processo (mascarado)</th>
                <th>Advogado</th>
                <th>Polo declarado</th>
                <th>Situação</th>
                <th>Declarado em</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {vinculos.map((v) => (
                <tr key={v.id}>
                  <td>{v.processo.mascara}</td>
                  <td>{advLabel(advById.get(v.advogadoId))}</td>
                  <td>{POLE_LABEL[v.polo]}</td>
                  <td>{SITUACAO_VIN[v.status]}</td>
                  <td>{brDate(v.declaradoEm)}</td>
                  <td>
                    {(v.status === "ACTIVE" || v.status === "WITHDRAWN") && (
                      <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                        {v.status === "ACTIVE" && (
                          <>
                            <button type="button" disabled={busy} aria-label={`Corrigir polo do processo ${v.processo.mascara}`} onClick={() => { setPanel({ kind: "corrigir", id: v.id }); setPanelValue(v.polo === "ATIVO" ? "PASSIVO" : "ATIVO"); }}>
                              Corrigir polo
                            </button>
                            <button type="button" disabled={busy} aria-label={`Retirar vínculo do processo ${v.processo.mascara}`} onClick={() => { setPanel({ kind: "retirar", id: v.id }); setPanelValue("DECLARACAO_INCORRETA"); }}>
                              Retirar vínculo
                            </button>
                          </>
                        )}
                        {/* Depois de retirar o vínculo, a classe de destinatário guardada pode ter ficado defasada: reclassificar continua disponível. */}
                        <button type="button" disabled={busy} aria-label={`Reclassificar destinatários do processo ${v.processo.mascara}`} onClick={() => void reclassificar(v.id)}>
                          Reclassificar destinatários
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {activeAdvogados.length === 0 ? (
          <p role="note">Cadastre um advogado monitorado para poder declarar o polo representado.</p>
        ) : (
          <form onSubmit={declarar} aria-label="Declarar polo representado" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "end", marginTop: 8 }}>
            <label>
              Número do processo
              <input value={proc} onChange={(e) => setProc(e.target.value.replace(/\D/g, "").slice(0, 25))} inputMode="numeric" required autoComplete="off" aria-describedby="proc-help" />
            </label>
            <label>
              Advogado
              <select value={advId} onChange={(e) => setAdvId(e.target.value)} required>
                <option value="">Selecione…</option>
                {activeAdvogados.map((a) => (
                  <option key={a.id} value={a.id}>
                    {advLabel(a)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Polo representado
              <select value={polo} onChange={(e) => setPolo(e.target.value as Vinculo["polo"])}>
                {Object.entries(POLE_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={busy || proc.length === 0 || advId === ""}>
              Declarar polo
            </button>
            <small id="proc-help" style={{ flexBasis: "100%", color: "var(--mc-mut, #5c6570)" }}>
              O número é usado só neste envio e não é exibido nem guardado depois: a tela mostra apenas a máscara.
            </small>
          </form>
        )}
      </section>

      {panel && (
        <section aria-label="Confirmar operação" style={{ ...box, borderColor: "#8a5200" }}>
          <strong>
            {panel.kind === "desativar" && "Desativar este advogado?"}
            {panel.kind === "corrigir" && "Corrigir o polo declarado?"}
            {panel.kind === "retirar" && "Retirar este vínculo?"}
          </strong>
          <p>
            {panel.kind === "desativar" && "Os vínculos ativos dele serão encerrados e será preciso cadastrá-lo novamente para voltar a usá-lo. O histórico é preservado."}
            {panel.kind === "corrigir" && "A correção substitui a declaração anterior (que fica no histórico). Depois, solicite a reclassificação para atualizar os prazos já ingeridos."}
            {panel.kind === "retirar" && "O vínculo deixa de valer para classificar destinatários. O histórico é preservado."}
          </p>
          <label>
            {panel.kind === "corrigir" ? "Novo polo" : "Motivo"}
            <select value={panelValue} onChange={(e) => setPanelValue(e.target.value)}>
              {panel.kind === "corrigir" && Object.entries(POLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              {panel.kind === "desativar" && Object.entries(MOTIVO_ADV).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              {panel.kind === "retirar" && Object.entries(MOTIVO_VIN).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>{" "}
          <button type="button" disabled={busy} onClick={() => void confirmPanel()}>
            Confirmar
          </button>{" "}
          <button type="button" disabled={busy} onClick={() => setPanel(null)}>
            Cancelar
          </button>
        </section>
      )}
    </div>
  );
}
