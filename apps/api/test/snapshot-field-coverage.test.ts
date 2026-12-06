import { describe, expect, it } from "vitest";
import { classifyDatajudResult } from "../src/modules/legal-integrations/collection/collection-policy";
import { datajudHit, datajudResult } from "../src/modules/legal-integrations/collection/collection.fixtures";
import { snapshotFieldCoverage } from "./support/snapshot-field-coverage";

// Fixture SINTETICA: mesma forma de um snapshot conclusivo; nao contem dado real.
const hit = () =>
  datajudHit({
    classe: { codigo: 436, nome: "Classe Sintetica" },
    assuntos: [{ codigo: 899, nome: "Assunto Sintetico" }],
    orgaoJulgador: { codigo: 7, nome: "Orgao Sintetico", codigoMunicipioIBGE: 5300108 },
    movimentos: [
      { codigo: 1, nome: "A", dataHora: "2026-01-01T00:00:00.000Z", complementosTabelados: [{ codigo: 2, nome: "x", valor: 1, descricao: "d" }], orgaoJulgador: { codigo: 7, nome: "Orgao Sintetico" } },
      { codigo: 2, nome: "B", dataHora: "2026-01-02T00:00:00.000Z" },
    ],
  });

describe("cobertura de campos do snapshot (script de validacao)", () => {
  it("interpreta o snapshot como ARRAY de processos e conta campos preenchidos por movimento", () => {
    const candidate = classifyDatajudResult(datajudResult({ processos: [hit()] })).candidate!;
    const cov = snapshotFieldCoverage(JSON.parse(JSON.stringify(candidate.processos)));
    expect(cov.formato).toBe("array");
    expect(cov.processos).toHaveLength(1);
    const p = cov.processos[0]!;
    expect(p.movimentos).toBe(2);
    expect(p.campos.classe).toBe("preenchido");
    expect(p.campos.classeCodigo).toBe("preenchido");
    expect(p.campos.orgaoJulgadorCodigoMunicipioIBGE).toBe("preenchido");
    expect(p.campos.timestamp).toBe("preenchido");
    expect(p.campos.dataAjuizamento).toBe("vazio");
    expect(p.movimentosPorCampo.complementos).toBe(1);
    expect(p.movimentosPorCampo.orgaoJulgador).toBe(1);
    expect(p.movimentosPorCampo.descricao).toBe(2);
    expect(p.subcampos["movimentos.complementos.codigo"]).toBe(1);
    expect(p.subcampos["movimentos.orgaoJulgador.codigo"]).toBe(1);
    expect(p.subcampos["assuntosDetalhe.codigo"]).toBe(1);
    expect(p.restritoPorSigilo).toBe(false);
  });

  it("NAO expoe valores: nenhum texto do snapshot aparece no resultado", () => {
    const candidate = classifyDatajudResult(datajudResult({ processos: [hit()] })).candidate!;
    const out = JSON.stringify(snapshotFieldCoverage(JSON.parse(JSON.stringify(candidate.processos))));
    for (const secret of ["Classe Sintetica", "Assunto Sintetico", "Orgao Sintetico", "00000000020268070001", "TJDFT"]) {
      expect(out).not.toContain(secret);
    }
  });

  it("trata ausente, objeto isolado e formato invalido sem lancar", () => {
    expect(snapshotFieldCoverage(null).formato).toBe("ausente");
    expect(snapshotFieldCoverage("texto").formato).toBe("invalido");
    expect(snapshotFieldCoverage({ classe: "x", movimentos: [] }).formato).toBe("objeto");
    expect(snapshotFieldCoverage([]).processos).toEqual([]);
  });
});
