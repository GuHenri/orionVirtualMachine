#!/usr/bin/env node
/**
 * Base do dashboard de negócio: amostra de publicações REAIS do TJDFT na API pública do DJEN (CNJ), agregada.
 * Amostragem sistemática: páginas de 100 itens espalhadas pelo dia inteiro (1 a 100), para não concentrar a amostra
 * no primeiro lote publicado. Os números são composição de uma amostra, não o volume total do tribunal.
 * A API recusa acessos de fora do Brasil (HTTP 403 observado em servidor nos EUA): rodar a partir do Brasil.
 * LGPD: nada que identifique pessoa ou processo é gravado (sem número, nome, advogado ou teor); só contagens por
 * data, órgão julgador, tipo de comunicação, tipo de documento, classe e meio.
 * Uso: node scripts/dashboard/coleta-djen.mjs [diasUteis=15] [paginasPorDia=7] [saida.csv]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const DIAS = Number(process.argv[2] ?? 15);
const PAGINAS = Number(process.argv[3] ?? 7);
const SAIDA = process.argv[4] ?? "dados/tjdft-publicacoes.csv";
const BASE = "https://comunicaapi.pje.jus.br/api/v1/comunicacao";
const REGIOES = ["Águas Claras", "Brazlândia", "Ceilândia", "Gama", "Guará", "Itapoã", "Núcleo Bandeirante", "Paranoá", "Planaltina", "Recanto das Emas", "Riacho Fundo", "Samambaia", "Santa Maria", "São Sebastião", "Sobradinho", "Taguatinga", "Brasília"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (d) => d.toISOString().slice(0, 10);

function diasUteis(n) {
  const out = [];
  const d = new Date(Date.now() - 3 * 3_600_000); // calendário de Brasília
  while (out.length < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(iso(d));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out.reverse();
}

async function pagina(dia, numero, tentativa = 1) {
  const url = `${BASE}?siglaTribunal=TJDFT&dataDisponibilizacaoInicio=${dia}&dataDisponibilizacaoFim=${dia}&itensPorPagina=100&pagina=${numero}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { fatal: true });
    const restante = Number(res.headers.get("x-ratelimit-remaining") ?? 10);
    const corpo = await res.json();
    if (restante <= 2) await sleep(60_000);
    return corpo.items ?? [];
  } catch (err) {
    if (err.fatal || tentativa >= 4) throw err;
    await sleep(tentativa * 20_000);
    return pagina(dia, numero, tentativa + 1);
  }
}

const regiao = (orgao) => REGIOES.find((r) => orgao.includes(r)) ?? "2ª instância e outros";
const titulo = (s) => (s ?? "").toLocaleLowerCase("pt-BR").replace(/(^|[\s(/-])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase("pt-BR")).replace(/ (De|Do|Da|Em|E|Dos|Das|No|Na) /g, (m) => m.toLocaleLowerCase("pt-BR"));
const csv = (v) => `"${String(v).replace(/"/g, '""')}"`;

const grupos = new Map();
let total = 0;
const dias = diasUteis(DIAS);
for (const dia of dias) {
  let doDia = 0;
  for (let k = 0; k < PAGINAS; k++) {
    const p = PAGINAS === 1 ? 1 : 1 + Math.round((k * 99) / (PAGINAS - 1));
    const itens = await pagina(dia, p);
    for (const i of itens) {
      const orgao = i.nomeOrgao ?? "Não informado";
      const chave = [dia, regiao(orgao), orgao, i.tipoComunicacao ?? "Não informado", /^[0-9]+$/.test(i.tipoDocumento ?? "") ? "Não classificado" : (i.tipoDocumento ?? "Não informado"), titulo(i.nomeClasse) || "Não informado", i.meiocompleto ?? i.meio ?? "Não informado"];
      const k = JSON.stringify(chave);
      grupos.set(k, (grupos.get(k) ?? 0) + 1);
    }
    doDia += itens.length;
    await sleep(3_200);
    if (k === 0 && itens.length < 100) break;
  }
  total += doDia;
  console.log(`${dia}: ${doDia} publicações amostradas`);
}

if (total === 0) throw new Error("nenhuma publicação retornada; a base anterior foi preservada");
const coletadoEm = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
const linhas = [["data_disponibilizacao", "circunscricao", "orgao_julgador", "tipo_comunicacao", "tipo_documento", "classe_processual", "meio", "publicacoes", "coletado_em"].join(",")];
for (const [k, n] of [...grupos].sort()) linhas.push([...JSON.parse(k).map(csv), n, csv(coletadoEm)].join(","));
mkdirSync(path.dirname(SAIDA), { recursive: true });
writeFileSync(SAIDA, linhas.join("\n") + "\n");
console.log(`total ${total} publicações em ${dias.length} dias úteis; ${linhas.length - 1} linhas agregadas em ${SAIDA}`);
