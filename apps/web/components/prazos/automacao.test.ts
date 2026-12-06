import { describe, expect, it } from "vitest";
import { formatRemaining, remainingMs, type Execucao } from "./automacao";

const base: Execucao = { status: "RUNNING", etapa: "ANALYSIS", processosEncontrados: 10, processosAnalisados: 0, prazosCriados: 0 };

describe("tempo restante da busca automática", () => {
  it("antes de medir o ritmo usa o intervalo padrão do DataJud (30 s por processo)", () => {
    expect(remainingMs(base)).toBe(10 * 30_000);
  });

  it("depois do primeiro processo usa o ritmo medido na própria execução", () => {
    const now = Date.parse("2026-11-24T12:10:00Z");
    const run = { ...base, processosAnalisados: 5, iniciadoEm: "2026-11-24T12:00:00Z" }; // 10 min / 5 = 2 min por processo
    expect(remainingMs(run, now)).toBe(5 * 120_000);
  });

  it("sem estimativa fora da análise, sem processos pendentes ou com a busca encerrada", () => {
    expect(remainingMs({ ...base, etapa: "DISCOVERY" })).toBeNull();
    expect(remainingMs({ ...base, processosAnalisados: 10 })).toBeNull();
    expect(remainingMs({ ...base, status: "COMPLETED" })).toBeNull();
  });

  it("formata em minutos, arredondando para cima", () => {
    expect(formatRemaining(20_000)).toBe("menos de 1 minuto");
    expect(formatRemaining(150_000)).toBe("cerca de 3 minutos");
  });
});
