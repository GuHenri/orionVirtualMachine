import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import LaboratorioPage from "../../app/laboratorio/LaboratorioView";
import { AppShell, PageHeader } from "./AppShell";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Fixtures sintéticas; nenhum dado real.
const sessao = { nome: "Ana Alpha", escritorio: "escritorio-teste", perfil: "lawyer" };

// Formato de /v1/auth/sessao (escopo TENANT); `sessao` aninhado continua para as telas do laboratório que ainda o usam.
function stub(status = 200, body: unknown = { sessao, escopo: "TENANT", ...sessao }) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("AppShell", () => {
  it("busca a sessão quando não é informada e marca a área ativa", async () => {
    const fetchMock = stub();
    render(
      <AppShell active="laboratorio">
        <PageHeader eyebrow="Contexto" title="Título da página" />
      </AppShell>,
    );
    const sidebar = screen.getByRole("complementary", { name: "Navegação principal" });
    await waitFor(() => expect(within(sidebar).getByText("Ana Alpha")).toBeTruthy());
    expect(within(sidebar).getByText("escritorio-teste")).toBeTruthy();
    expect(within(sidebar).getByRole("link", { name: /Laboratório/ }).getAttribute("aria-current")).toBe("page");
    expect(within(sidebar).getByRole("link", { name: /Mission Control/ }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Título da página");
    // Não depende do laboratório (LEGAL_LAB_ENABLED desligado); além da sessão, só o badge de notificações (#79), também no BFF.
    expect(fetchMock.mock.calls.map((c) => String((c as unknown[])[0])).sort()).toEqual(["/api/bff/auth/sessao", "/api/bff/notificacoes/contagem"]);
  });

  it("não busca a sessão quando ela é informada e esconde a privacidade se não houver controle", () => {
    const fetchMock = stub();
    render(
      <AppShell active="mission-control" session={sessao}>
        <p>conteúdo</p>
      </AppShell>,
    );
    expect(screen.getByText("Ana Alpha")).toBeTruthy();
    expect(screen.queryByLabelText("Modo privacidade")).toBeNull();
    // Sessão informada: não busca a sessão; só o badge de notificações (#79) consulta o BFF.
    expect(fetchMock.mock.calls.map((c) => String((c as unknown[])[0]))).toEqual(["/api/bff/notificacoes/contagem"]);
  });

  it("segue funcionando sem nome quando a sessão não carrega", async () => {
    stub(401, { code: "UNAUTHENTICATED", message: "Sessão ausente" });
    render(
      <AppShell active="laboratorio">
        <p>conteúdo</p>
      </AppShell>,
    );
    await waitFor(() => expect(screen.getByText("conteúdo")).toBeTruthy());
    expect(screen.getByText("Sessão")).toBeTruthy();
  });
});

describe("página do Laboratório", () => {
  it("usa a casca do design novo, com abas e atalho para o Explorador", async () => {
    stub();
    render(<LaboratorioPage />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Laboratório de Integrações Jurídicas");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Processos — DataJud", "Jurisprudência — TJDFT", "Comunicações — DJEN"]);
    expect(screen.getByRole("link", { name: /Abrir o Explorador/ }).getAttribute("href")).toBe("/laboratorio/explorador");
    await waitFor(() => expect(screen.getByText("Ana Alpha")).toBeTruthy());
  });
});
