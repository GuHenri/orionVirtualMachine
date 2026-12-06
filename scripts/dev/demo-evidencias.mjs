#!/usr/bin/env node
/**
 * Gera evidências 100% SINTÉTICAS (processos, publicações e andamentos fictícios) no formato lido pelo explorador,
 * para a demonstração e os prints. Nada aqui vem de fonte oficial.
 * Uso: node scripts/dev/demo-evidencias.mjs <pasta-de-saida>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("informe a pasta de saída");

const dia = (atras) => new Date(Date.now() - atras * 86_400_000).toISOString().slice(0, 10);
const upstream = { httpStatus: 200, durationMs: 420, attempts: 1, body: null, rawText: "" };
const CASOS = [
  [1, "Procedimento Comum Cível", "1ª Vara Cível de Brasília", "Intimação", "Decisão", "Intime-se a parte autora para se manifestar sobre a contestação no prazo de 15 (quinze) dias.", 1],
  [2, "Cumprimento de Sentença", "3ª Vara Cível de Taguatinga", "Intimação", "Despacho", "Intime-se o executado para pagar o débito no prazo de 15 (quinze) dias.", 2],
  [3, "Busca e Apreensão em Alienação Fiduciária", "2ª Vara Cível de Ceilândia", "Intimação", "Certidão", "Fica a parte autora intimada para recolher as custas no prazo de 5 (cinco) dias.", 3],
  [4, "Procedimento Comum Cível", "Vara Cível de Planaltina", "Intimação", "Sentença", "Julgo procedente o pedido. Publique-se. Intimem-se.", 6],
  [5, "Interdição", "Vara de Família e de Órfãos e Sucessões do Guará", "Intimação", "Decisão", "Intimem-se as partes para especificar provas no prazo de 10 (dez) dias.", 8],
  [6, "Monitória", "1ª Vara Cível de Águas Claras", "Citação", "Edital", "Cite-se o réu para pagamento no prazo de 15 (quinze) dias.", 12],
];

const processos = [];
const comunicacoes = [];
for (const [n, classe, orgao, tipo, documento, texto, atras] of CASOS) {
  const numero = `070000${n}0020268070001`;
  const mascara = `070000${n}-00.2026.8.07.0001`;
  comunicacoes.push({
    id: 9000 + n, numeroProcesso: numero, numeroProcessoMascara: mascara, dataDisponibilizacao: dia(atras), tribunal: "TJDFT",
    tipoComunicacao: tipo, tipoDocumento: documento, meio: "D", orgao, classe, texto: `[DADO SINTÉTICO] ${texto}`, link: null,
    destinatarios: [{ nome: `Parte Sintética ${n}`, polo: "A" }],
    advogados: [{ nome: "Ana Alpha (sintética)", oab: "00000", uf: "DF" }], raw: null,
  });
  processos.push({
    numero, mascara,
    jurisprudencia: { source: "tjdft-jurisprudencia", upstream, total: 0, pagina: 0, tamanho: 10, decisoes: [], raw: null },
    datajud: {
      source: "datajud", query: { numeroProcesso: numero }, upstream, total: 1, parcial: null, raw: null,
      processos: [{
        id: `SINTETICO-${n}`, numeroProcesso: numero, tribunal: "TJDFT", grau: "G1", classe, classeCodigo: null,
        assuntos: ["Assunto sintético"], assuntosDetalhe: [], orgaoJulgador: orgao, orgaoJulgadorCodigo: null,
        orgaoJulgadorCodigoMunicipioIBGE: null, dataAjuizamento: dia(120 + n), nivelSigilo: 0, sistema: "PJe",
        formato: "Eletrônico", dataHoraUltimaAtualizacao: `${dia(atras)}T12:00:00Z`, timestamp: null, camposAusentes: [],
        movimentos: [
          { data: `${dia(atras)}T12:00:00Z`, codigo: 92, descricao: "Publicação" },
          { data: `${dia(atras + 1)}T12:00:00Z`, codigo: 11010, descricao: "Proferido despacho de mero expediente" },
          { data: `${dia(120 + n)}T12:00:00Z`, codigo: 26, descricao: "Distribuído por sorteio" },
        ],
      }],
    },
  });
}

mkdirSync(dir, { recursive: true });
writeFileSync(path.join(dir, "cruzamento-por-processo.json"), JSON.stringify({ geradoEm: new Date().toISOString(), processos }));
writeFileSync(path.join(dir, "djen-comunicacoes-oab.json"), JSON.stringify([{
  source: "djen", upstream, total: comunicacoes.length, totalTruncado: false, pagina: 1, itensPorPagina: 100, foraDoEscopo: 0, comunicacoes, raw: null,
}]));
console.log(`evidências sintéticas: ${processos.length} processos em ${dir}`);
