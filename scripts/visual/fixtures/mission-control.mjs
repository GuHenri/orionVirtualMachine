/**
 * Dados 100% SINTÉTICOS para validar o layout de /mission-control sem backend. Nada aqui é dado real.
 * Contrato de fixture: `export default (pathname) => ({ status, body }) | null` para cada chamada do BFF.
 */
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const cov = (status) => ({ status, httpStatus: 200, durationMs: 900, attempts: 1, mensagem: status === "ok" ? "Dados retornados pela fonte." : "Resposta parcial." });

const mission = (n, offset, tipo, classe) => {
  const numero = `07268706120268070${String(100 + n).padStart(3, "0")}`;
  const data = day(offset);
  return {
    id: String(n).padStart(2, "0"),
    comunicacaoId: n,
    categoria: "Publicações",
    tipo: "Publicação do DJEN",
    titulo: `${tipo} — ${classe}`,
    numeroProcesso: numero,
    mascara: `${numero.slice(0, 7)}-${numero.slice(7, 9)}.${numero.slice(9, 13)}.${numero.slice(13, 14)}.${numero.slice(14, 16)}.${numero.slice(16)}`,
    classe,
    orgao: "24ª Vara Cível de Brasília",
    tipoComunicacao: tipo,
    dataDisponibilizacao: data,
    partes: [
      { nome: "MARIA DA SILVA SANTOS", polo: "A" },
      { nome: "EMPRESA SINTETICA LTDA", polo: "P" },
      { nome: "TERCEIRO SINTETICO", polo: "P" },
    ],
    advogados: [{ nome: "ADVOGADO SINTETICO UM", oab: "12345", uf: "DF" }, { nome: "ADVOGADO SINTETICO DOIS", oab: "54321", uf: "RJ" }],
    fonte: { rotulo: "DJEN · TJDFT", data },
    cobertura: { djen: cov("ok"), datajud: cov(n % 3 === 0 ? "parcial" : "ok"), jurisprudencia: cov("sem-dados") },
    contagens: { movimentacoes: n % 4, decisoes: 0 },
    prioridade: null,
    prazo: null,
    responsavel: null,
    impacto: null,
    confianca: null,
  };
};

const tipos = [["Intimação", "PROCEDIMENTO COMUM CÍVEL"], ["Edital", "APELAÇÃO CÍVEL"], ["Intimação", "APELAÇÃO CÍVEL"], ["Intimação", "EXECUÇÃO DE TÍTULO EXTRAJUDICIAL"], ["Edital", "AGRAVO DE INSTRUMENTO"]];
const missoes = Array.from({ length: 14 }, (_, i) => mission(i + 1, -(i + 1), ...tipos[i % tipos.length]));

const proc = (n, nivel, dias, extra = {}) => ({
  numeroProcesso: `0300975892007807${String(n).padStart(4, "0")}`,
  sigilo: n % 5 === 0 ? "NAO_VERIFICADO" : "PUBLICO",
  classe: "Procedimento Comum Cível",
  orgaoJulgador: "1ª Vara Cível Sintética",
  datajud: "CONCLUSIVE",
  movimentacoes: 7,
  ultimaPublicacao: day(-3),
  polos: ["PASSIVO"],
  prazosRegistrados: 1,
  prazosAConferir: n % 3,
  ultimaAnalise: null,
  podeAnalisar: true,
  proximoPrazo: { data: day(dias), confirmado: false },
  acaoSugerida: { prioridade: nivel, descricao: "Elaborar quesitos da perícia e juntar documentos complementares ao processo" },
  atencao: { nivel, diasParaVencer: dias, motivos: [dias < 0 ? `Prazo vencido há ${-dias} dia(s) (sugerido pelo motor, a confirmar)` : `Prazo vence em ${dias} dia(s)`, "2 prazo(s) aguardando sua conferência"] },
  ...extra,
});
const itens = [proc(1, "URGENTE", -21), proc(2, "URGENTE", 3), proc(3, "URGENTE", 7), proc(4, "ALTA", 12), proc(5, "MEDIA", 20), proc(6, "BAIXA", 40)];

export default function fixture(pathname) {
  if (pathname === "/api/bff/lab/missoes") {
    return { status: 200, body: { sessao: { nome: "Advogado Sintético", escritorio: "escritorio-sintetico", perfil: "lawyer" }, geradoEm: new Date().toISOString(), origem: "evidencias-coletadas", missoes } };
  }
  if (pathname === "/api/bff/analises/processos") {
    return { status: 200, body: { itens, cota: { usadas: 0, limite: 20 } } };
  }
  if (pathname === "/api/bff/auth/sessao") {
    return { status: 200, body: { nome: "Advogado Sintético", escritorio: "escritorio-sintetico", perfil: "lawyer" } };
  }
  return null;
}
