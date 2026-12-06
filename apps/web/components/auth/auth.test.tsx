import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CadastroFlow } from "./CadastroFlow";
import { AutoDiscovery, DiscoveryInProgress } from "./AutoDiscovery";
import { ConfirmEmailPanel } from "./ConfirmEmailPanel";
import { DeclaredBanner } from "./DeclaredBanner";
import { OnboardingPanel } from "./OnboardingPanel";
import { LoginForm } from "./LoginForm";
import { ForgotPasswordForm, ResetPasswordForm } from "./PasswordForms";
/* SECRET_SCAN_ALLOW_SYNTHETIC_BEGIN */

const replace = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh, push: vi.fn() }) }));

type Reply = { status?: number; body?: unknown };
function stubApi(routes: Record<string, Reply | Reply[]>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = routes[url];
    const reply = Array.isArray(r) ? r.shift() : r;
    const status = reply?.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(reply?.body ?? {}), { status });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  replace.mockClear();
  refresh.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DRAFT = {
  estado: "ENCONTRADO",
  nome: "ADVOGADA FICTICIA",
  origemNome: "DJEN_REFERENCE",
  aviso: "Nome associado a esta OAB em publicações do DJEN (referência provisória). Não é a validação oficial da inscrição.",
  oab: { numero: "76543", uf: "DF" },
  textoDaDeclaracao: "Declaro que sou o titular da inscrição OAB apresentada acima.",
  versaoDoTexto: "2026-11-v1",
  avisoDeBusca:
    "Após concluir seu cadastro, o Orion Jurídico buscará automaticamente publicações e informações processuais públicas associadas à sua OAB para identificar processos e facilitar seu acompanhamento.",
};

describe("tela de login", () => {
  it("pede só e-mail e senha, sem escritório, e oferece Esqueci minha senha e Criar conta", () => {
    render(<LoginForm />);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByLabelText("E-mail")).toBeTruthy();
    expect(screen.getByLabelText("Senha")).toBeTruthy();
    expect(screen.queryByLabelText(/escrit/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Entrar" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Esqueci minha senha" }).getAttribute("href")).toBe("/recuperar-senha");
    expect(screen.getByRole("link", { name: "Criar conta" }).getAttribute("href")).toBe("/cadastro");
  });

  it("entra e volta à rota pedida apenas se for interna e válida", async () => {
    const calls = stubApi({ "/api/bff/auth/entrar": { body: { escopo: "TENANT", onboardingEstado: "ACTIVE" } } });
    render(<LoginForm returnTo="/prazos?aba=1" />);
    type("E-mail", "a@example.test");
    type("Senha", "senha-sintetica-1");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/prazos?aba=1"));
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ email: "a@example.test", password: "senha-sintetica-1" });
  });

  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)"])("ignora returnTo malicioso %s", async (bad) => {
    stubApi({ "/api/bff/auth/entrar": { body: { escopo: "TENANT", onboardingEstado: "ACTIVE" } } });
    render(<LoginForm returnTo={bad} />);
    type("E-mail", "a@example.test");
    type("Senha", "senha-sintetica-1");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/mission-control"));
  });

  it("estados pendentes ignoram o destino pedido e levam à etapa permitida", async () => {
    stubApi({
      "/api/bff/auth/entrar": [
        { body: { escopo: "TENANT", onboardingEstado: "EMAIL_UNVERIFIED" } },
        { body: { escopo: "TENANT", onboardingEstado: "IDENTITY_REJECTED" } },
        { body: { escopo: "IDENTITY", proximoPasso: "ESCOLHER_ESCRITORIO" } },
      ],
    });
    for (const dest of ["/confirmar-email", "/onboarding/verificacao", "/escolher-escritorio?returnTo=%2Fprazos"]) {
      replace.mockClear();
      render(<LoginForm returnTo="/prazos" />);
      type("E-mail", "a@example.test");
      type("Senha", "senha-sintetica-1");
      fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
      await waitFor(() => expect(replace).toHaveBeenCalledWith(dest));
      cleanup();
    }
  });

  it("erro genérico, sem revelar se a conta existe; e mensagem de limite de tentativas", async () => {
    stubApi({ "/api/bff/auth/entrar": [{ status: 401, body: { code: "INVALID_CREDENTIALS" } }, { status: 429, body: { code: "RATE_LIMITED" } }] });
    render(<LoginForm />);
    type("E-mail", "a@example.test");
    type("Senha", "senha-errada-1");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect((await screen.findByRole("alert")).textContent).toBe("E-mail ou senha incorretos.");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Muitas tentativas/));
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("cadastro em duas telas", () => {
  it("a primeira tela tem somente e-mail, número da OAB, UF e senha (sem nome)", () => {
    render(<CadastroFlow />);
    for (const l of ["E-mail", "Número da OAB", "UF", "Senha"]) expect(screen.getByLabelText(l)).toBeTruthy();
    expect(screen.queryByLabelText(/nome/i)).toBeNull();
    expect(screen.getAllByRole("combobox")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Continuar" })).toBeTruthy();
  });

  it("valida com mensagens claras e não chama a API com dados inválidos", async () => {
    const calls = stubApi({});
    render(<CadastroFlow />);
    type("E-mail", "invalido");
    type("Número da OAB", "12ab");
    type("Senha", "curta");
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    const alerts = await screen.findAllByRole("alert");
    const text = alerts.map((a) => a.textContent).join(" | ");
    expect(text).toMatch(/OAB deve ter até 7 dígitos/);
    expect(text).toMatch(/UF inválida/);
    expect(text).toMatch(/ao menos 10 caracteres/);
    expect(alerts.length).toBeGreaterThanOrEqual(4);
    expect(calls).toHaveLength(0);
  });

  async function reachSecondScreen(draft: unknown = DRAFT) {
    const calls = stubApi({
      "/api/bff/auth/cadastro": { body: draft },
      "/api/bff/auth/cadastro/confirmar": { status: 202, body: {} },
      "/api/bff/auth/cadastro/cancelar": { status: 204 },
    });
    render(<CadastroFlow />);
    type("E-mail", "a@example.test");
    type("Número da OAB", "76543");
    fireEvent.change(screen.getByLabelText("UF"), { target: { value: "DF" } });
    type("Senha", "senha-sintetica-1");
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    await screen.findByText(/Encontramos seu cadastro!|Ainda não conseguimos/);
    return calls;
  }

  it("segunda tela: nome com origem, OAB, seccional, aviso de busca e checkbox obrigatório, sem consentimento separado", async () => {
    const calls = await reachSecondScreen();
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ email: "a@example.test", numeroOab: "76543", uf: "DF", password: "senha-sintetica-1" });
    expect(screen.getByText("Confira se os dados encontrados na OAB correspondem a você.")).toBeTruthy();
    expect(screen.getByText("ADVOGADA FICTICIA")).toBeTruthy();
    expect(screen.getByText("76543")).toBeTruthy();
    expect(screen.getByText("OAB/DF")).toBeTruthy();
    expect(screen.getByText(/referência provisória/)).toBeTruthy();
    expect(screen.getByText(/não é a validação oficial/i)).toBeTruthy();
    expect(screen.getByText(/buscará automaticamente publicações e informações processuais públicas/)).toBeTruthy();
    expect(screen.queryByText(/Situação cadastral/)).toBeNull();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    const confirm = screen.getByRole("button", { name: "Confirmar e continuar" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Declaro que sou o titular da inscrição OAB apresentada acima."));
    expect(confirm.disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Não sou essa pessoa" })).toBeTruthy();
  });

  it("confirmar registra a declaração com a versão do texto e orienta a conferir o e-mail", async () => {
    const calls = await reachSecondScreen();
    fireEvent.click(screen.getByLabelText(/Declaro que sou o titular/));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar e continuar" }));
    await screen.findByText(/enviamos um e-mail de confirmação/i);
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ declaracao: true, versaoTexto: "2026-11-v1" });
    expect(screen.getByText(/conta fica ativa e começamos a buscar seus processos e prazos/)).toBeTruthy();
  });

  it("Não sou essa pessoa descarta o rascunho e volta ao início sem a senha", async () => {
    const calls = await reachSecondScreen();
    fireEvent.click(screen.getByRole("button", { name: "Não sou essa pessoa" }));
    await screen.findByRole("button", { name: "Continuar" });
    expect(calls.at(-1)!.url).toBe("/api/bff/auth/cadastro/cancelar");
    expect((screen.getByLabelText("Senha") as HTMLInputElement).value).toBe("");
  });

  it("sem fonte confiável: estado pendente, sem inventar nome, com alternativa segura", async () => {
    await reachSecondScreen({
      ...DRAFT,
      estado: "INDISPONIVEL",
      nome: null,
      origemNome: null,
      aviso: "Não foi possível obter um nome confiável para esta OAB. Seu cadastro seguirá pendente de verificação independente; nenhuma informação foi inventada.",
    });
    expect(screen.getByText("Ainda não conseguimos confirmar seu cadastro")).toBeTruthy();
    expect(screen.queryByText("Nome completo")).toBeNull();
    expect(screen.getByText(/conta ficará ativa assim que o e-mail for confirmado/)).toBeTruthy();
    expect(screen.getByText(/nenhuma informação foi inventada/)).toBeTruthy();
  });
});

describe("confirmação de e-mail e senha", () => {
  it("confirma uma única vez e direciona à próxima etapa", async () => {
    const calls = stubApi({ "/api/bff/auth/verificar-email": { body: { mensagem: "E-mail confirmado." } } });
    render(<ConfirmEmailPanel token={"t".repeat(40)} />);
    await screen.findByText("E-mail confirmado com sucesso.");
    expect(calls.filter((c) => c.url === "/api/bff/auth/verificar-email")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Entrar para continuar" }).getAttribute("href")).toBe("/login?returnTo=%2Fprazos"); // a busca de processos e prazos aparece em /prazos
  });

  it.each([
    ["TOKEN_EXPIRED", /expirou/],
    ["TOKEN_USED", /já foi utilizado/],
    ["TOKEN_INVALID", /inválido/],
  ])("link %s mostra a mensagem e permite reenviar", async (code, re) => {
    stubApi({ "/api/bff/auth/verificar-email": { status: 400, body: { code } } });
    render(<ConfirmEmailPanel token={"t".repeat(40)} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(re);
    expect(screen.getByRole("button", { name: "Reenviar e-mail de confirmação" })).toBeTruthy();
  });

  it("recuperação mostra a mesma mensagem; redefinição valida a política e a confirmação", async () => {
    stubApi({ "/api/bff/auth/recuperar-senha": { status: 202, body: { mensagem: "Se houver uma conta para este e-mail, enviamos as instruções." } } });
    render(<ForgotPasswordForm />);
    type("E-mail", "x@example.test");
    fireEvent.click(screen.getByRole("button", { name: "Enviar instruções" }));
    await screen.findByText(/Se houver uma conta/);
    cleanup();

    const calls = stubApi({ "/api/bff/auth/redefinir-senha": { body: {} } });
    render(<ResetPasswordForm token={"t".repeat(40)} />);
    type("Nova senha", "curta");
    type("Repita a nova senha", "curta");
    fireEvent.click(screen.getByRole("button", { name: "Redefinir senha" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/ao menos 10/);
    type("Nova senha", "senha-longa-sintetica");
    type("Repita a nova senha", "outra-diferente-aaa");
    fireEvent.click(screen.getByRole("button", { name: "Redefinir senha" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/não conferem/));
    expect(calls).toHaveLength(0);
    type("Repita a nova senha", "senha-longa-sintetica");
    fireEvent.click(screen.getByRole("button", { name: "Redefinir senha" }));
    await screen.findByText("Senha redefinida. Entre com a nova senha.");
  });
});

describe("perfil restrito: inscrição já verificada para outra conta (D-040)", () => {
  it("login de conta com perfil restrito vai direto a /prazos", async () => {
    stubApi({ "/api/bff/auth/entrar": { body: { escopo: "TENANT", onboardingEstado: "ACTIVE_DECLARED" } } });
    render(<LoginForm />);
    type("E-mail", "a@example.test");
    type("Senha", "senha-sintetica-1");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/prazos"));
  });

  it("a faixa explica que a inscrição está em revisão e o que fica limitado", () => {
    render(<DeclaredBanner />);
    const note = screen.getByRole("note", { name: "Inscrição em revisão" });
    expect(note.textContent).toMatch(/já está vinculada a outra conta/);
    expect(note.textContent).toMatch(/confirmar prazos e gerir representação ficam liberados depois da revisão/);
    expect(note.textContent).not.toMatch(/autodeclarada/i);
  });

  it("o painel de onboarding mostra as restrições do perfil restrito, e nada de 'conta ativa'", async () => {
    stubApi({
      "/api/bff/auth/onboarding": {
        body: {
          estado: "ACTIVE_DECLARED",
          nivelDeIdentidade: "AUTODECLARADA",
          oab: { status: "PENDING_IDENTITY_VERIFICATION", uf: "DF", oabFinal: "••543", nome: "ADVOGADA FICTICIA", origemNome: "DJEN_REFERENCE", declaracao: { versao: "2026-11-v1", em: null } },
          aviso: "Esta inscrição OAB já está vinculada a outra conta.",
          restricoes: ["Confirmar, corrigir ou descartar prazos depende de identidade profissional verificada."],
          avisoDeBusca: "x",
        },
      },
    });
    render(<OnboardingPanel />);
    expect(await screen.findByText("Inscrição em revisão")).toBeTruthy();
    expect(screen.getByText(/Confirmar, corrigir ou descartar prazos/)).toBeTruthy();
    expect(screen.queryByText(/Sua conta está ativa/)).toBeNull();
    expect(screen.getByRole("link", { name: "Ir para Prazos" }).getAttribute("href")).toBe("/prazos");
  });

  it("a busca automática pede o início uma única vez e, concluída, mostra só contadores", async () => {
    const calls = stubApi({
      "/api/bff/auth/onboarding/descoberta": { status: 202, body: { iniciada: true, execucao: { status: "COMPLETED", etapa: "DONE", processosEncontrados: 3, processosAnalisados: 3, prazosCriados: 1, aviso: "Conferir." } } },
    });
    render(<AutoDiscovery />);
    expect(await screen.findByText(/Busca automática: Concluída/)).toBeTruthy();
    const card = screen.getByRole("region", { name: "Busca automática de processos e prazos" });
    expect(card.textContent).toMatch(/3 processo\(s\) encontrado\(s\)/);
    expect(card.textContent).toMatch(/não comprova representação processual/);
    expect(screen.queryByRole("button", { name: "Buscar novamente" })).toBeNull();
    expect(calls.filter((c) => c.url === "/api/bff/auth/onboarding/descoberta")).toHaveLength(1);
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ automatico: true });
  });

  it("busca desligada no ambiente aparece como aviso (antes ficava invisível); conta sem OAB não mostra nada", async () => {
    stubApi({ "/api/bff/auth/onboarding/descoberta": { status: 403, body: { code: "AUTOMATION_DISABLED" } } });
    render(<AutoDiscovery />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/desligada neste ambiente/);
    cleanup();

    stubApi({ "/api/bff/auth/onboarding/descoberta": { status: 403, body: { code: "NO_ACTIVE_OAB" } } });
    render(<AutoDiscovery />);
    await waitFor(() => expect(screen.queryByText(/Iniciando/)).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("em andamento mostra etapa atual, barra de progresso, tempo restante e que a busca continua fora da tela", async () => {
    const execucao = { status: "RUNNING", etapa: "ANALYSIS", processosEncontrados: 10, processosAnalisados: 4, prazosCriados: 1, aviso: "Conferir." };
    stubApi({ "/api/bff/auth/onboarding/descoberta": { status: 202, body: { iniciada: true, execucao } } });
    render(<AutoDiscovery />);
    expect(await screen.findByText("Buscando seus processos e prazos")).toBeTruthy();
    expect(screen.getByText(/Consultando o sigilo e analisando os prazos/)).toBeTruthy();
    const current = screen.getByRole("list", { name: "Etapas da busca" }).querySelector('[aria-current="step"]');
    expect(current?.textContent).toMatch(/Análise dos processos/);
    const bar = screen.getByRole("progressbar", { name: "Processos analisados" });
    expect(bar.getAttribute("aria-valuenow")).toBe("4");
    expect(bar.getAttribute("aria-valuemax")).toBe("10");
    expect(screen.getByText(/4 de 10 processo\(s\) analisado\(s\) · tempo restante: cerca de 3 minutos/)).toBeTruthy(); // 6 × 30 s
    expect(screen.getByText(/Você pode sair desta tela: a busca continua/)).toBeTruthy();
  });

  it("quando a busca termina, avisa a tela (para recarregar a lista de prazos)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const running = { status: "RUNNING", etapa: "ANALYSIS", processosEncontrados: 2, processosAnalisados: 1, prazosCriados: 0, aviso: "Conferir." };
      stubApi({
        "/api/bff/auth/onboarding/descoberta": { status: 202, body: { iniciada: true, execucao: running } },
        "/api/bff/prazos/automacao/execucoes": { body: { itens: [{ ...running, status: "COMPLETED", etapa: "DONE", processosAnalisados: 2, prazosCriados: 2 }] } },
      });
      const onFinished = vi.fn();
      render(<AutoDiscovery onFinished={onFinished} />);
      await screen.findByText("Buscando seus processos e prazos");
      await vi.advanceTimersByTimeAsync(5_000);
      await screen.findByText(/Busca automática: Concluída/);
      expect(onFinished).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("busca com falha ou interrompida oferece Buscar novamente (sem o modo automático)", async () => {
    const calls = stubApi({
      "/api/bff/auth/onboarding/descoberta": [
        { status: 200, body: { iniciada: false, execucao: { status: "FAILED", etapa: "DONE", processosEncontrados: 0, processosAnalisados: 0, prazosCriados: 0, codigoDaFalha: "DJEN_UNAVAILABLE", aviso: "Conferir." } } },
        { status: 202, body: { iniciada: true, execucao: { status: "RUNNING", etapa: "DISCOVERY", processosEncontrados: 0, processosAnalisados: 0, prazosCriados: 0, aviso: "Conferir." } } },
      ],
    });
    render(<AutoDiscovery />);
    expect(await screen.findByText(/O DJEN não respondeu/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Buscar novamente" }));
    expect(await screen.findByText(/Buscando as publicações mais recentes no DJEN/)).toBeTruthy();
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({});
  });

  it("aviso de busca em andamento (Mission Control) só aparece enquanto ela roda e leva a Prazos", async () => {
    stubApi({ "/api/bff/prazos/automacao/execucoes": { body: { itens: [{ status: "RUNNING", etapa: "ANALYSIS", processosEncontrados: 5, processosAnalisados: 2, prazosCriados: 0 }] } } });
    render(<DiscoveryInProgress />);
    const note = await screen.findByRole("status", { name: "Busca de processos em andamento" });
    expect(note.textContent).toMatch(/2 de 5 processo\(s\) analisado\(s\)/);
    expect(screen.getByRole("link", { name: "Acompanhar em Prazos" }).getAttribute("href")).toBe("/prazos");
    cleanup();

    stubApi({ "/api/bff/prazos/automacao/execucoes": { body: { itens: [{ status: "COMPLETED", etapa: "DONE", processosEncontrados: 5, processosAnalisados: 5, prazosCriados: 2 }] } } });
    render(<DiscoveryInProgress />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});
/* SECRET_SCAN_ALLOW_SYNTHETIC_END */
