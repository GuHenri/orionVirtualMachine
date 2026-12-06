import { describe, expect, it } from "vitest";
import type { CrossFile } from "./evidence-explorer";
import { buildMissions } from "./mission-control";

// Fixtures sintéticas: formato dos dados coletados, sem dados reais.
const ok = { httpStatus: 200, durationMs: 100, attempts: 1, rawText: "", body: undefined };

const comm = (id: number, numero: string, mascara: string, data: string, tipo: string | null, classe: string | null) => ({
  id,
  numeroProcesso: numero,
  numeroProcessoMascara: mascara,
  dataDisponibilizacao: data,
  tribunal: "TJDFT",
  tipoComunicacao: tipo,
  tipoDocumento: null,
  meio: null,
  orgao: "ÓRGÃO DJEN",
  classe,
  texto: "TEOR",
  link: null,
  destinatarios: [{ nome: "PARTE TESTE", polo: "A" }],
  advogados: [{ nome: "ADV TESTE", oab: "111", uf: "DF" }],
  raw: {},
});

const djen = [
  {
    source: "djen",
    upstream: ok,
    total: 3,
    totalTruncado: false,
    pagina: 1,
    itensPorPagina: 5,
    foraDoEscopo: 0,
    comunicacoes: [
      comm(1, "00000001520258070001", "0000000-15.2025.8.07.0001", "2026-10-01", "Intimação", "CLASSE DJEN"),
      comm(2, "00000002520258070001", "0000000-25.2025.8.07.0001", "2026-10-20", "Edital", null),
    ],
    raw: {},
  },
] as never;

const cross: CrossFile = {
  geradoEm: "2026-10-29T00:00:00Z",
  processos: [
    {
      numero: "00000001520258070001",
      mascara: "0000000-15.2025.8.07.0001",
      datajud: {
        source: "datajud",
        query: { numeroProcesso: "x" },
        upstream: ok,
        total: 1,
        parcial: null,
        raw: {},
        processos: [{ id: "X", grau: "G1", classe: "CLASSE DATAJUD", orgaoJulgador: "VARA DATAJUD", assuntos: [], movimentos: [{ data: "2025-01-01", codigo: 1, descricao: "A" }] }],
      },
      jurisprudencia: { source: "tjdft-jurisprudencia", upstream: ok, total: 0, pagina: 0, tamanho: 5, decisoes: [], raw: {} },
    },
  ],
} as never;

describe("buildMissions", () => {
  const out = buildMissions(cross, djen);

  it("gera uma missão por publicação, da mais recente para a mais antiga", () => {
    expect(out.origem).toBe("evidencias-coletadas");
    expect(out.missoes.map((m) => [m.id, m.mascara])).toEqual([
      ["01", "0000000-25.2025.8.07.0001"],
      ["02", "0000000-15.2025.8.07.0001"],
    ]);
  });

  it("usa o título e a classe das fontes e não inventa valores ausentes", () => {
    const [edital, intimacao] = out.missoes;
    expect(edital!.titulo).toBe("Edital — classe não informada");
    expect(edital!.classe).toBeNull();
    expect(intimacao!.titulo).toBe("Intimação — CLASSE DATAJUD");
    expect(intimacao!.orgao).toBe("VARA DATAJUD");
    expect(intimacao!.contagens).toEqual({ movimentacoes: 1, decisoes: 0 });
  });

  it("mantém prioridade, prazo, responsável, impacto e confiança como nulos (não calculados)", () => {
    for (const m of out.missoes) {
      expect([m.prioridade, m.prazo, m.responsavel, m.impacto, m.confianca]).toEqual([null, null, null, null, null]);
    }
  });

  it("marca a cobertura das outras fontes para processos não consultados", () => {
    const [edital, intimacao] = out.missoes;
    expect(edital!.cobertura.datajud.status).toBe("sem-dados");
    expect(intimacao!.cobertura.datajud.status).toBe("ok");
    expect(intimacao!.cobertura.jurisprudencia.status).toBe("sem-dados");
  });
});
