import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildDataset, buildDetail, EvidenceNotFoundError, EvidenceStore, type CrossFile } from "./evidence-explorer";

// Fixtures sintéticas: formato dos arquivos coletados, sem dados reais.
const ok = { httpStatus: 200, durationMs: 100, attempts: 1, rawText: "", body: undefined };

const comm = (numero: string, mascara: string, data: string) => ({
  id: 1,
  numeroProcesso: numero,
  numeroProcessoMascara: mascara,
  dataDisponibilizacao: data,
  tribunal: "TJDFT",
  tipoComunicacao: "Intimação",
  tipoDocumento: null,
  meio: null,
  orgao: "ÓRGÃO DJEN",
  classe: "CLASSE DJEN",
  texto: "TEOR",
  link: null,
  destinatarios: [{ nome: "PARTE TESTE", polo: "A" }],
  advogados: [{ nome: "ADV TESTE", oab: "111", uf: "DF" }],
  raw: { id: 1 },
});

const djenPages = [
  {
    source: "djen",
    upstream: ok,
    total: 50,
    totalTruncado: false,
    pagina: 1,
    itensPorPagina: 5,
    foraDoEscopo: 0,
    comunicacoes: [comm("00000001520258070001", "0000000-15.2025.8.07.0001", "2026-10-01"), comm("00000002520258070001", "0000000-25.2025.8.07.0001", "2026-10-02")],
    raw: {},
  },
] as never;

const dataProcess = {
  id: "X",
  numeroProcesso: "00000001520258070001",
  tribunal: "TJDFT",
  grau: "G1",
  classe: "CLASSE DATAJUD",
  assuntos: ["ASSUNTO"],
  orgaoJulgador: "VARA DATAJUD",
  dataAjuizamento: "2025-01-01T10:00:00",
  nivelSigilo: 0,
  sistema: "PJe",
  formato: "Eletrônico",
  dataHoraUltimaAtualizacao: null,
  movimentos: [
    { data: "2025-01-02T00:00:00.000Z", codigo: 1, descricao: "A" },
    { data: "2025-03-02T00:00:00.000Z", codigo: 2, descricao: "B" },
  ],
  camposAusentes: [],
};

const cross: CrossFile = {
  geradoEm: "2026-10-29T00:00:00Z",
  processos: [
    {
      numero: "00000001520258070001",
      mascara: "0000000-15.2025.8.07.0001",
      datajud: { source: "datajud", query: { numeroProcesso: "x" }, upstream: ok, total: 1, processos: [dataProcess], parcial: null, raw: { hits: 1 } },
      jurisprudencia: {
        source: "tjdft-jurisprudencia",
        upstream: ok,
        total: 1,
        pagina: 0,
        tamanho: 5,
        decisoes: [{ uuid: "u", processo: "x", base: "acordaos", subbase: "acordaos", ementa: "E", decisao: "D", relator: "R", orgaoJulgador: "O", dataJulgamento: null, dataPublicacao: "2026-10-01T00:00:00Z", possuiInteiroTeor: true, inteiroTeor: null, segredoJustica: false, raw: { u: 1 } }],
        raw: { registros: 1 },
      },
    },
    {
      numero: "00000002520258070001",
      mascara: "0000000-25.2025.8.07.0001",
      datajudTentativaAnterior: { httpStatus: 429, failure: "RATE_LIMITED", parcial: null },
      datajud: {
        source: "datajud",
        query: { numeroProcesso: "y" },
        upstream: { ...ok, httpStatus: null, failure: { code: "TIMEOUT", message: "Tempo limite" } },
        total: null,
        processos: [],
        parcial: null,
        raw: "",
      },
      jurisprudencia: { source: "tjdft-jurisprudencia", upstream: ok, total: 0, pagina: 0, tamanho: 5, decisoes: [], raw: { registros: [] } },
    },
  ],
} as never;

describe("buildDataset", () => {
  const ds = buildDataset(cross, djenPages);

  it("consolida a visão geral só com o que foi coletado", () => {
    expect(ds.overview).toMatchObject({ comunicacoesNaFonte: 50, comunicacoesColetadas: 2, processos: 2, movimentacoes: 2, decisoes: 1 });
    expect(ds.overview.consulta).toEqual({ oab: "111", uf: "DF", nomeAdvogado: "ADV TESTE" });
    expect(ds.overview.integracoes.datajud).toMatchObject({ consultas: 2, ok: 1, timeout: 1 });
    expect(ds.overview.integracoes.jurisprudencia).toMatchObject({ ok: 1, semDados: 1 });
  });

  it("preserva a fonte de cada campo e cai para o DJEN só quando o DataJud não entregou", () => {
    const [a, b] = ds.processos;
    expect(a!.classe).toEqual({ valor: "CLASSE DATAJUD", fonte: "datajud" });
    expect(a!.graus).toEqual(["G1"]);
    expect(b!.classe).toEqual({ valor: "CLASSE DJEN", fonte: "djen" });
    expect(b!.orgaoJulgador).toEqual({ valor: "ÓRGÃO DJEN", fonte: "djen" });
    expect(b!.graus).toEqual([]);
  });

  it("indica cobertura por fonte com timeout e tentativa anterior", () => {
    const b = ds.processos[1]!;
    expect(b.cobertura.datajud.status).toBe("timeout");
    expect(b.cobertura.datajud.tentativaAnterior).toMatch(/RATE_LIMITED.*429/);
    expect(b.cobertura.jurisprudencia.status).toBe("sem-dados");
    expect(b.cobertura.djen.status).toBe("ok");
  });

  it("marca resposta parcial sem afirmar ausência", () => {
    const parcial = structuredClone(cross) as CrossFile;
    parcial.processos[1]!.datajud = { ...parcial.processos[1]!.datajud, upstream: ok, parcial: { shardsTotal: 3, shardsFalhos: 2, timedOut: false } } as never;
    const row = buildDataset(parcial, djenPages).processos[1]!;
    expect(row.cobertura.datajud.status).toBe("parcial");
  });
});

describe("buildDetail", () => {
  it("ordena movimentações da mais recente e não duplica o raw nos itens", () => {
    const d = buildDetail(cross, djenPages, "0000000-15.2025.8.07.0001")!;
    expect(d.movimentacoes.map((m) => m.descricao)).toEqual(["B", "A"]);
    expect(d.publicacoes).toHaveLength(1);
    expect("raw" in d.publicacoes[0]!).toBe(false);
    expect(d.raw.djen).toEqual([{ id: 1 }]);
    expect(d.raw.jurisprudencia).toEqual({ registros: 1 });
  });

  it("devolve null para processo fora da coleta", () => {
    expect(buildDetail(cross, djenPages, "99999999999999999999")).toBeNull();
  });
});

describe("EvidenceStore", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("falha de forma explícita quando os arquivos não existem", () => {
    expect(() => new EvidenceStore(path.join(tmpdir(), "inexistente-lab")).dataset()).toThrow(EvidenceNotFoundError);
  });

  it("lê os JSONs locais (cruzamento + DJEN)", () => {
    dir = mkdtempSync(path.join(tmpdir(), "lab-"));
    writeFileSync(path.join(dir, "cruzamento-por-processo.json"), JSON.stringify(cross));
    writeFileSync(path.join(dir, "djen-comunicacoes-oab.json"), JSON.stringify(djenPages));
    const store = new EvidenceStore(dir);
    expect(store.dataset().processos).toHaveLength(2);
    expect(store.detail("00000002520258070001")?.cobertura.datajud.status).toBe("timeout");
  });
});
