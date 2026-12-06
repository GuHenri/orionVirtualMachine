import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProcessSearch, type ResultadoPesquisa } from "./ProcessSearch";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Fixtures sintéticas; nenhum dado real.
const N = "00000000000000000001";
const dados: ResultadoPesquisa = {
  truncado: false,
  limite: 20,
  itens: [
    { numeroProcesso: N, mascara: "m-1", sigilo: "PUBLICO", classe: "Classe Sintética", orgaoJulgador: "Vara Sintética", prazosRegistrados: 2, correspondencias: [{ campo: "MOVIMENTACAO", trecho: "Decisão de saneamento" }] },
    { numeroProcesso: null, mascara: "m-2", sigilo: "SEGREDO_DE_JUSTICA", classe: null, orgaoJulgador: null, prazosRegistrados: 1, correspondencias: [{ campo: "NUMERO", trecho: null }] },
  ],
};

function stub(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}
const search = (q: string) => {
  fireEvent.change(screen.getByLabelText("Pesquisar nos processos"), { target: { value: q } });
  fireEvent.submit(screen.getByRole("search"));
};

describe("Pesquisa em processos", () => {
  it("consulta o BFF e mostra onde o termo foi encontrado, com links", async () => {
    const fetchMock = stub(200, dados);
    render(<ProcessSearch />);
    search("saneamento ação");
    expect(await screen.findByText("2 processo(s) encontrado(s).")).toBeTruthy();
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe("/api/bff/pesquisa?q=saneamento%20a%C3%A7%C3%A3o");
    expect(screen.getByText(/Decisão de saneamento/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Abrir em Decisões" }).getAttribute("href")).toBe(`/decisao?processo=${N}`);
    expect(screen.getByRole("link", { name: "Ver prazos (2)" }).getAttribute("href")).toBe(`/prazos?processo=${N}`);
    expect(screen.getByText("Segredo de justiça")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /m-2/ }));
    expect(screen.queryByRole("link", { name: "Abrir em Decisões" })).toBeNull();
    expect(screen.getByRole("link", { name: "Abrir prazos (1)" }).getAttribute("href")).toBe("/prazos");
  });

  it("não consulta com menos de 2 caracteres", () => {
    const fetchMock = stub(200, dados);
    render(<ProcessSearch />);
    search("a");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("403 aparece como erro, nunca como lista vazia", async () => {
    stub(403, { code: "ACCESS_DENIED" });
    render(<ProcessSearch />);
    search("classe");
    expect((await screen.findByRole("alert")).textContent).toMatch(/não tem permissão/);
    expect(screen.queryByText("Nenhum processo encontrado.")).toBeNull();
  });
});
