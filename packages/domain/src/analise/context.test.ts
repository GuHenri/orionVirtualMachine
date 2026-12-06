import { describe, expect, it } from "vitest";
import { analysisInputSchema } from "@juridico-ia/contracts";
import { buildOrionAnalysisInput, inputSha256, type OrionProcessData, type SnapshotMovement } from "./index";

// Dados 100% sintéticos.
const mov = (data: string, descricao: string, extra: Partial<SnapshotMovement> = {}): SnapshotMovement => ({ data: `${data}T10:00:00`, codigo: null, descricao, complementos: [], ...extra });

const base = (over: Partial<OrionProcessData> = {}): OrionProcessData => ({
  processNumber: "07000011520268070001",
  confidentiality: "PUBLIC",
  datajudQuality: "CONCLUSIVE",
  snapshot: [
    {
      grau: "G1",
      classe: "Procedimento Comum Cível",
      assuntos: ["Indenização por Dano Material"],
      orgaoJulgador: "1ª Vara Cível Sintética",
      movimentos: [
        mov("2026-03-02", "Distribuído por sorteio"),
        mov("2026-04-22", "Juntada de Petição", { complementos: [{ descricao: "tipo_de_peticao", valor: null, nome: "Contestação" }] }),
        mov("2026-09-01", "Conclusos para decisão"),
        mov("2026-11-20", "Decisão de saneamento"),
      ],
    },
  ],
  representationPoles: ["PASSIVO"],
  deadlines: [{ actKind: "QUESITOS_PERICIA", status: "PENDING_REVIEW", dueDate: "2026-12-14", dueDateConfirmed: false }],
  publications: [],
  ...over,
});
const limits = { maxInputChars: 30_000, maxMovements: 40 };

describe("contexto automático da análise (dados do Orion)", () => {
  it("monta um insumo válido com movimentos, metadados, polo e prazos registrados", () => {
    const { input, selection } = buildOrionAnalysisInput(base(), limits);
    expect(analysisInputSchema.parse(input)).toEqual(input);
    expect(input.movements).toEqual([
      { refId: "mov-20260302-1", date: "2026-03-02", description: "Distribuído por sorteio" },
      { refId: "mov-20260422-1", date: "2026-04-22", description: "Juntada de Petição (Contestação)" },
      { refId: "mov-20261120-1", date: "2026-11-20", description: "Decisão de saneamento" },
    ]);
    expect(input.representedPole).toBe("PASSIVO");
    expect(input.processContext).toEqual({ classe: "Procedimento Comum Cível", assuntos: ["Indenização por Dano Material"], orgaoJulgador: "1ª Vara Cível Sintética" });
    expect(input.registeredDeadlines).toHaveLength(1);
    expect(input.coverage).toEqual({ datajud: "ok" });
    expect(selection).toMatchObject({ movimentacoes: { disponiveis: 4, enviadas: 3, meroExpediente: 1, foraDoLimite: 0 }, polo: "DECLARADO", prazosRegistrados: 1, publicacoes: 0 });
  });

  it("é determinístico: o mesmo dado gera o mesmo hash (base do reaproveitamento)", () => {
    expect(inputSha256(buildOrionAnalysisInput(base(), limits).input)).toBe(inputSha256(buildOrionAnalysisInput(base(), limits).input));
  });

  it("polos diferentes nos vínculos: não escolhe um, marca CONFLITANTE", () => {
    const { input, selection } = buildOrionAnalysisInput(base({ representationPoles: ["ATIVO", "PASSIVO"] }), limits);
    expect(input.representedPole).toBeUndefined();
    expect(selection.polo).toBe("CONFLITANTE");
    expect(buildOrionAnalysisInput(base({ representationPoles: [] }), limits).selection.polo).toBe("NAO_DECLARADO");
  });

  it("limite de quantidade: fica com as mais recentes e mantém a primeira do processo", () => {
    const movimentos = Array.from({ length: 30 }, (_, i) => mov(`2026-01-${String(i + 1).padStart(2, "0")}`, `Ato relevante ${i + 1}`));
    const { input, selection } = buildOrionAnalysisInput(base({ snapshot: [{ ...base().snapshot![0]!, movimentos }] }), { ...limits, maxMovements: 5 });
    expect(input.movements.map((m) => m.description)).toEqual(["Ato relevante 1", "Ato relevante 27", "Ato relevante 28", "Ato relevante 29", "Ato relevante 30"]);
    expect(selection.movimentacoes.foraDoLimite).toBe(25);
  });

  it("limite de caracteres: descarta as mais antigas até caber, sem cortar publicações", () => {
    const movimentos = Array.from({ length: 20 }, (_, i) => mov(`2026-02-${String(i + 1).padStart(2, "0")}`, `Movimento ${i + 1} ${"x".repeat(80)}`));
    const publications = [{ publicationRef: "pub-1", availabilityDate: "2026-02-25", communicationType: "Intimação", text: "TEOR SINTETICO ".repeat(40) }];
    const { input, selection } = buildOrionAnalysisInput(base({ snapshot: [{ ...base().snapshot![0]!, movimentos }], publications }), { maxInputChars: 1_200, maxMovements: 40 });
    expect(selection.caracteres).toBeLessThanOrEqual(1_200);
    expect(input.publications).toEqual(publications);
    expect(input.coverage.djen).toBe("ok");
    expect(input.movements[0]!.description).toMatch(/^Movimento 1 /);
    expect(input.movements.at(-1)!.description).toMatch(/^Movimento 20 /);
  });

  it("remove duplicados entre instâncias e ignora registros sob sigilo", () => {
    const g1 = base().snapshot![0]!;
    const { input } = buildOrionAnalysisInput(
      base({ snapshot: [g1, { ...g1, grau: "G2" }, { ...g1, grau: "G2", movimentos: [mov("2026-11-25", "Segredo")], restritoPorSigilo: true }] }),
      limits,
    );
    expect(input.movements).toHaveLength(3);
    expect(input.movements.some((m) => m.description === "Segredo")).toBe(false);
  });

  it("sem snapshot do DataJud: insumo sem movimentos e sem cobertura do DataJud", () => {
    const { input, selection } = buildOrionAnalysisInput(base({ snapshot: null, datajudQuality: "NONE" }), limits);
    expect(input.movements).toEqual([]);
    expect(input.coverage).toEqual({});
    expect(input.processContext).toBeUndefined();
    expect(selection.datajud).toBe("NONE");
  });
});
