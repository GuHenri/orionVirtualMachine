/**
 * Dados 100% SINTÉTICOS para /decisao, /prazos e /laboratorio/explorador (complementa mission-control.mjs).
 */
import base from "./mission-control.mjs";

const day = (o) => {
  const d = new Date();
  d.setDate(d.getDate() + o);
  return d.toISOString().slice(0, 10);
};
const cov = (status) => ({ status, httpStatus: 200, durationMs: 800, attempts: 1, mensagem: "Sintético" });
const cota = { analisesHoje: 3, limiteDiario: 50, tokensHoje: 12000, limiteDeTokens: 500000 };

const prazo = (n, alerta, dias) => ({
  id: `p${n}`,
  publicacaoRef: `pub-${n}`,
  processo: { mascara: `0300975-89.2007.8.07.${String(n).padStart(4, "0")}` },
  regra: "CPC-219",
  origem: "EXTRACTED",
  status: "SUGGESTED",
  disponibilizacao: day(-5),
  motivosDeRevisao: [],
  calculo: { validacao: "SUGGESTED", vencimentoSugerido: day(dias), versaoCalculo: "1", versaoCalendario: "1", definitivo: false },
  decisao: null,
  natureza: "SUGGESTION_NOT_REVIEWED",
  tipoDeAto: null,
  destinatario: { classe: "PROBABLE", aviso: "" },
  possuiAvisoInformativo: false,
  exigeRevisao: false,
  motivoDaRevisao: null,
  alerta: { level: alerta, daysUntilDue: dias, flags: [] },
});
const prazos = [prazo(1, "VENCIDO", -3), prazo(2, "ATE_48H", 2), prazo(3, "ATE_3_DIAS", 3), prazo(4, "NORMAL", 12), prazo(5, "NORMAL", 20), prazo(6, "NORMAL", 30), prazo(7, "NORMAL", 40)];

const analise = (n, status) => ({
  id: `a${n}`,
  numeroProcesso: `0300975892007807${String(n).padStart(4, "0")}`,
  status,
  criadoEm: new Date(Date.now() - n * 86400000).toISOString(),
});
const analises = [1, 2, 3, 4, 5, 6, 7].map((n) => analise(n, n % 2 ? "REVIEW_REQUIRED" : "APPROVED"));

const proc = (n) => ({
  numero: `0300975892007807${String(n).padStart(4, "0")}`,
  mascara: `0300975-89.2007.8.07.${String(n).padStart(4, "0")}`,
  classe: { valor: "Procedimento Comum Cível", fonte: "datajud" },
  orgaoJulgador: { valor: "1ª Vara Cível Sintética", fonte: "datajud" },
  graus: ["G1"],
  ultimaPublicacao: { data: day(-n), tipo: "Intimação" },
  contagens: { publicacoes: 3, movimentacoes: 7, decisoes: 0 },
  cobertura: { djen: cov("ok"), datajud: cov("ok"), jurisprudencia: cov("sem-dados") },
});
const integ = { consultas: 8, ok: 6, semDados: 1, parcial: 1, erro: 0, timeout: 0 };

export default function fixture(pathname) {
  if (pathname === "/api/bff/analises/processos") {
    const b = base(pathname);
    return { status: 200, body: { itens: b.body.itens, cota } };
  }
  if (pathname === "/api/bff/analises") return { status: 200, body: { itens: analises, pagina: 1, limite: 20 } };
  if (pathname === "/api/bff/prazos") return { status: 200, body: { itens: prazos, pagina: 1, limite: 20 } };
  if (pathname === "/api/bff/prazos/alertas") return { status: 200, body: { geradoEm: new Date().toISOString(), versaoCalendario: "1", itens: prazos.slice(0, 3) } };
  if (pathname === "/api/bff/lab/explorador") {
    return {
      status: 200,
      body: {
        overview: { geradoEm: new Date().toISOString(), consulta: { oab: "12345", uf: "DF", nomeAdvogado: "ADVOGADO SINTETICO" }, comunicacoesNaFonte: 40, comunicacoesColetadas: 36, processos: 8, movimentacoes: 120, decisoes: 4, integracoes: { djen: integ, datajud: integ, jurisprudencia: integ } },
        processos: [1, 2, 3, 4, 5, 6, 7, 8].map(proc),
      },
    };
  }
  return base(pathname);
}
