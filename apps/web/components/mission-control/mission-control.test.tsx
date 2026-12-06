import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brDate, calendarWindow, initials, isoDay, relativeDays } from "./dates";
import { MissionControlView } from "./MissionControlView";
import type { Mission, MissionsResponse } from "./types";

// Fixtures sintéticas no formato do backend; nenhum dado real.
const cov = (status: "ok" | "sem-dados" | "timeout") => ({
  status,
  httpStatus: status === "timeout" ? null : 200,
  durationMs: 1000,
  attempts: 1,
  mensagem: status === "ok" ? "Dados retornados pela fonte." : status === "timeout" ? "Tempo limite excedido (60 s)" : "A fonte respondeu sem resultados para este processo.",
});

const mission = (id: string, numero: string, mascara: string, data: string, tipo: string, classe: string, extra: Partial<Mission> = {}): Mission => ({
  id,
  comunicacaoId: Number(id),
  categoria: "Publicações",
  tipo: "Publicação do DJEN",
  titulo: `${tipo} — ${classe}`,
  numeroProcesso: numero,
  mascara,
  classe,
  orgao: "VARA TESTE",
  tipoComunicacao: tipo,
  dataDisponibilizacao: data,
  partes: [
    { nome: "MARIA DA SILVA SANTOS", polo: "A" },
    { nome: "EMPRESA TESTE LTDA", polo: "P" },
  ],
  advogados: [{ nome: "FULANO DE TAL SILVA", oab: "12345", uf: "DF" }],
  fonte: { rotulo: "DJEN · TJDFT", data },
  cobertura: { djen: cov("ok"), datajud: cov("ok"), jurisprudencia: cov("sem-dados") },
  contagens: { movimentacoes: 7, decisoes: 0 },
  prioridade: null,
  prazo: null,
  responsavel: null,
  impacto: null,
  confianca: null,
  ...extra,
});

const payload: MissionsResponse = {
  sessao: { nome: "Ana Alpha", escritorio: "escritorio-teste", perfil: "lawyer" },
  geradoEm: "2026-10-29T00:00:00Z",
  origem: "evidencias-coletadas",
  missoes: [
    mission("01", "00000001520258070001", "0000000-15.2025.8.07.0001", "2026-10-26", "Intimação", "CLASSE UM"),
    mission("02", "00000002520258070001", "0000000-25.2025.8.07.0001", "2026-10-23", "Edital", "CLASSE DOIS", {
      cobertura: { djen: cov("ok"), datajud: cov("timeout"), jurisprudencia: cov("sem-dados") },
      contagens: { movimentacoes: 0, decisoes: 0 },
    }),
    mission("03", "00000003520258070001", "0000000-35.2025.8.07.0001", "2026-10-02", "Intimação", "CLASSE TRÊS"),
  ],
};

function stub(status = 200, body: unknown = payload) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

async function ready() {
  render(<MissionControlView />);
  await waitFor(() => expect(screen.getByRole("list", { name: "Missões" })).toBeTruthy());
}

beforeEach(() => {
  // Congela só o relógio (domingo, 01/11/2026), mantendo timers reais para o waitFor.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 1, 12, 0, 0));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("datas", () => {
  it("gera a janela de 14 dias para frente e para trás", () => {
    const today = new Date(2026, 10, 1);
    const next = calendarWindow(today, "proximos");
    expect(next[0]).toMatchObject({ iso: "2026-11-01", weekday: "dom", day: "01", isToday: true });
    expect(next[13]!.iso).toBe("2026-11-14");
    const past = calendarWindow(today, "ultimos");
    expect(past[0]!.iso).toBe("2026-10-19");
    expect(past[13]).toMatchObject({ iso: "2026-11-01", isToday: true });
  });

  it("formata datas sem converter fuso", () => {
    expect(brDate("2026-10-26")).toBe("26/10/2026");
    expect(brDate(null)).toBe("—");
    expect(relativeDays("2026-10-26", "2026-11-01")).toBe("há 6 dias");
    expect(relativeDays("2026-10-31", "2026-11-01")).toBe("ontem");
    expect(isoDay(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(initials("Ana Alpha")).toBe("AA");
  });
});

describe("Mission Control", () => {
  it("reproduz a sidebar com navegação, contagem e módulos ainda não conectados desabilitados", async () => {
    stub();
    await ready();
    const sidebar = screen.getByRole("complementary", { name: "Navegação principal" });
    expect(within(sidebar).getByText("escritorio-teste")).toBeTruthy();
    expect(within(sidebar).getByText("Ana Alpha")).toBeTruthy();
    expect(within(sidebar).getByText("Advogado(a)")).toBeTruthy();
    const current = within(sidebar).getByRole("link", { name: /Mission Control/ });
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(within(current).getByText("3")).toBeTruthy();
    expect(within(sidebar).getByRole("link", { name: /Laboratório/ }).getAttribute("href")).toBe("/laboratorio");
    expect(within(sidebar).getByRole("link", { name: /Decisões/ }).getAttribute("href")).toBe("/decisao");
    expect(within(sidebar).getByRole("link", { name: /Pesquisa/ }).getAttribute("href")).toBe("/pesquisa");
    for (const name of ["Clientes e assuntos"]) {
      expect(within(sidebar).getByText(name).closest("[aria-disabled]")).toBeTruthy();
    }
    expect(within(sidebar).getByText(/A IA sugere;/)).toBeTruthy();
  });

  it("mostra título, data de hoje e a fila ordenada com dados reais, sem o conteúdo fictício do mockup", async () => {
    stub();
    await ready();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Mission Control");
    expect(screen.getByText(/domingo, 01\/11\/2026/)).toBeTruthy();
    const rows = within(screen.getByRole("list", { name: "Missões" })).getAllByRole("button");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toMatch(/Intimação — CLASSE UM/);
    expect(rows[0]!.textContent).toMatch(/26\/10\/2026/);
    expect(rows[0]!.textContent).toMatch(/há 6 dias/);
    const text = document.body.textContent ?? "";
    for (const fake of ["Construtora Alfa", "Helena Souza", "Espólio de Marcos", "revelia", "Mercado Central"]) {
      expect(text).not.toContain(fake);
    }
  });

  it("seleciona a primeira missão e atualiza o painel ao clicar em outra", async () => {
    stub();
    await ready();
    const panel = () => screen.getByRole("complementary", { name: /Detalhes da missão/ });
    expect(panel().getAttribute("aria-label")).toBe("Detalhes da missão 01");
    fireEvent.click(within(screen.getByRole("list", { name: "Missões" })).getAllByRole("button")[1]!);
    expect(panel().getAttribute("aria-label")).toBe("Detalhes da missão 02");
    expect(within(panel()).getByText("Edital — CLASSE DOIS")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Missões" })).getAllByRole("button")[1]!.getAttribute("aria-current")).toBe("true");
  });

  it("não inventa prioridade, prazo nem responsável", async () => {
    stub();
    await ready();
    const panel = screen.getByRole("complementary", { name: /Detalhes da missão/ });
    expect(within(panel).getByText("Sem prioridade")).toBeTruthy();
    expect(within(panel).getByText("Não calculado")).toBeTruthy();
    expect(within(panel).getByText("Não atribuído")).toBeTruthy();
    expect(within(panel).getByText(/DJEN · TJDFT, 26\/10\/2026/)).toBeTruthy();
  });

  it("indica a cobertura das outras fontes, incluindo timeout", async () => {
    stub();
    await ready();
    fireEvent.click(within(screen.getByRole("list", { name: "Missões" })).getAllByRole("button")[1]!);
    const cover = screen.getByLabelText("Cobertura das outras fontes");
    expect(within(cover).getByLabelText(/DataJud: Tempo limite excedido/)).toBeTruthy();
    expect(within(cover).getByLabelText(/Jurisprudência TJDFT: A fonte respondeu sem resultados/)).toBeTruthy();
  });

  it("liga 'Abrir processo' ao Explorador e não exibe o cockpit; detalhes sempre visíveis", async () => {
    stub();
    await ready();
    const panel = screen.getByRole("complementary", { name: /Detalhes da missão/ });
    expect(within(panel).getByRole("link", { name: "Abrir processo" }).getAttribute("href")).toBe("/laboratorio/explorador?processo=00000001520258070001");
    expect(within(panel).queryByRole("button", { name: "Abrir cockpit do assunto" })).toBeNull();
    expect(panel.querySelector("details, summary")).toBeNull();
    expect(within(panel).getByText("Responsável")).toBeTruthy();
  });

  it("modo privacidade (padrão) mascara partes, advogados e OAB; desligar exibe", async () => {
    stub();
    await ready();
    const body = () => document.body.textContent ?? "";
    expect(body()).not.toContain("MARIA DA SILVA");
    expect(body()).not.toContain("FULANO DE TAL");
    expect(within(screen.getByRole("list", { name: "Missões" })).getAllByRole("button")[0]!.textContent).toMatch(/M\. S\. S\. \+1/);
    expect(body()).toMatch(/OAB ••345\/DF/);
    fireEvent.click(screen.getByLabelText("Modo privacidade"));
    expect(within(screen.getByRole("list", { name: "Missões" })).getAllByRole("button")[0]!.textContent).toMatch(/MARIA DA SILVA SANTOS \+1/);
    expect(body()).toMatch(/FULANO DE TAL SILVA — OAB 12345\/DF/);
  });

  it("navega a fila com as setas do teclado", async () => {
    stub();
    await ready();
    const rows = within(screen.getByRole("list", { name: "Missões" })).getAllByRole("button");
    rows[0]!.focus();
    fireEvent.keyDown(screen.getByRole("list", { name: "Missões" }), { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(screen.getByRole("list", { name: "Missões" }), { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows[0]);
  });
});

describe("calendário", () => {
  it("mostra as publicações dos últimos 14 dias e seleciona a missão ao clicar no dia", async () => {
    stub();
    await ready();
    const cal = screen.getByRole("region", { name: /Últimos 14 dias/ });
    expect(within(cal).getAllByRole("listitem")).toHaveLength(14);
    expect(within(cal).getByText("Hoje")).toBeTruthy();
    expect(within(cal).getByRole("status").textContent).toBe("2 publicação(ões) registrada(s) no período");
    fireEvent.click(within(cal).getByRole("button", { name: /23\/10: Publ\. · 02/ }));
    expect(screen.getByRole("complementary", { name: /Detalhes da missão/ }).getAttribute("aria-label")).toBe("Detalhes da missão 02");
    expect(within(cal).getByRole("button", { name: /23\/10/ }).className).toMatch(/daySelected/);
  });

  it("em 'Próximos 14 dias' informa que não há prazo calculado, sem inventar eventos", async () => {
    stub();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Próximos" }));
    const cal = screen.getByRole("region", { name: /Próximos 14 dias/ });
    expect(within(cal).getByRole("status").textContent).toMatch(/Nenhum prazo calculado/);
    expect(within(cal).queryAllByRole("button", { name: /Publ\./ })).toHaveLength(0);
    expect(within(cal).getAllByRole("listitem")).toHaveLength(14);
  });
});

describe("estados", () => {
  it("mostra carregamento e depois erro do Orion (sessão ausente)", async () => {
    stub(401, { code: "UNAUTHENTICATED", message: "Sessão ausente" });
    render(<MissionControlView />);
    expect(screen.getByRole("status").textContent).toMatch(/Carregando/);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Entre no Orion/));
    expect(screen.queryByRole("list", { name: "Missões" })).toBeNull();
  });

  it("404 EVIDENCE_NOT_FOUND mostra erro tratável com 'Tentar novamente', sem carregamento infinito nem detalhe interno (#95)", async () => {
    stub(404, { code: "EVIDENCE_NOT_FOUND", message: "ENOENT: evidencias/integracoes-juridicas/dados-brutos" });
    render(<MissionControlView />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/fonte de evidências/i);
    expect(alert.textContent).not.toMatch(/ENOENT|dados-brutos|EVIDENCE_NOT_FOUND/);
    expect(screen.queryByText(/Carregando missões/)).toBeNull();
    expect(within(alert).getByRole("button", { name: "Tentar novamente" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Missões" })).toBeNull();
  });

  it("falha de rede mostra erro tratável e o botão refaz a leitura até carregar as missões (#95)", async () => {
    const fn = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fn);
    render(<MissionControlView />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/indisponível/i));
    expect(screen.queryByText(/Carregando missões/)).toBeNull();
    stub();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await waitFor(() => expect(screen.getByRole("list", { name: "Missões" })).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("5xx do BFF mostra erro com 'Tentar novamente' e não vaza a mensagem interna (#95)", async () => {
    stub(500, { code: "INTERNAL", message: "connect ECONNREFUSED 10.0.0.5:5432" });
    render(<MissionControlView />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).not.toMatch(/ECONNREFUSED|10\.0\.0\.5/);
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeTruthy();
  });

  it("403 nunca é mascarado como lista vazia: mostra erro de permissão (#95)", async () => {
    stub(403, { code: "FORBIDDEN", message: "capability missing" });
    render(<MissionControlView />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/permiss/i));
    expect(screen.queryByText(/Nenhuma missão/)).toBeNull();
    expect(screen.queryByRole("list", { name: "Missões" })).toBeNull();
  });

  it("mostra mensagem de vazio quando não há publicações coletadas", async () => {
    stub(200, { ...payload, missoes: [] });
    render(<MissionControlView />);
    await waitFor(() => expect(screen.getByText(/Nenhuma missão: não há publicações coletadas/)).toBeTruthy());
    expect(screen.getByText(/Selecione uma missão/)).toBeTruthy();
  });

  it("só lê o BFF do próprio Orion (nenhuma API externa)", async () => {
    const fetchMock = stub();
    await ready();
    // missões + andamento da busca automática por OAB + prioridades do escritório + estado do monitoramento + badge de notificações (#79); todas rotas do próprio BFF
    expect(fetchMock.mock.calls.map((c) => String((c as unknown[])[0])).sort()).toEqual(["/api/bff/analises/processos", "/api/bff/lab/missoes", "/api/bff/notificacoes/contagem", "/api/bff/prazos/automacao/execucoes", "/api/bff/prazos/monitoramento/estado"]);
  });
});
