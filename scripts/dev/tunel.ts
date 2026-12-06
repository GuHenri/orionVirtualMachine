/**
 * `npm run tunel` — o sistema rodando NESTE computador, com endereço HTTPS público por um Cloudflare Tunnel temporário,
 * para testar o app Android e o cadastro com OAB sem hospedagem. Uso para testes com poucas pessoas; não é produção.
 *
 * Diferenças para `npm run dev`: modo produção, banco próprio e permanente em `.tunel-data/`, NENHUMA conta de teste,
 * `.env.local` e chaves de API não são carregados, e os e-mails (confirmação de cadastro) aparecem só neste terminal.
 *
 * `--completo` liga busca por OAB, prazos, monitoramento, coleta, laboratório e análise com IA, usando do `.env.local`
 * somente as chaves listadas em CHAVES. As consultas passam a ser reais (DJEN, DataJud, Gemini).
 * `--url=https://…` reaproveita um `cloudflared` que já está aberto, para o endereço (gravado no APK) não mudar.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import pg from "pg";
import { startPersistentScratchPostgres } from "../../packages/testing/src/index";
import { runMigrations } from "../../apps/api/src/database/migrator";
import { grantConnectOnCurrentDatabase } from "../../apps/api/src/database/provision-roles";

const ROOT = path.resolve(import.meta.dirname, "../..");
const DIR = path.join(ROOT, ".tunel-data");
const WEB_PORT = 3000;
const API_PORT = 3001;
const COMPLETO = process.argv.includes("--completo");
const URL_ABERTA = process.argv.find((a) => a.startsWith("--url="))?.slice("--url=".length).replace(/\/+$/, "");
const CHAVES = ["DATAJUD_API_KEY", "GEMINI_API_KEY", "GEMINI_MODEL", "RESEND_API_KEY", "MAIL_FROM", "MAIL_PROVIDER"];

const say = (tag: string, msg: string) => console.log(`${new Date().toLocaleTimeString("pt-BR")} [${tag}] ${msg}`);

type Secrets = { session: string; keyring: string };

/** Segredos locais, gerados uma vez. Apagar este arquivo torna ilegíveis as inscrições OAB já cadastradas. */
function secrets(): Secrets {
  const file = path.join(DIR, "secrets.json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as Secrets;
  const novo: Secrets = {
    session: randomBytes(48).toString("hex"),
    keyring: JSON.stringify({ active: "tunel1", keys: { tunel1: randomBytes(32).toString("base64") } }),
  };
  writeFileSync(file, JSON.stringify(novo), { mode: 0o600 });
  return novo;
}

/** Ambiente herdado sem credenciais da máquina: nada de IA, DataJud ou banco de outro uso atrás de um endereço público. */
function ambienteLimpo(): NodeJS.ProcessEnv {
  const permitidas = new Set(["RESEND_API_KEY", "MAIL_FROM", "MAIL_PROVIDER"]);
  return Object.fromEntries(
    Object.entries(process.env).filter(([nome]) => permitidas.has(nome) || !/(API_KEY|TOKEN|SECRET|PASSWORD|DATABASE|KEYRING|_ENABLED$)/i.test(nome)),
  ) as NodeJS.ProcessEnv;
}

function lerEnvLocal(): Record<string, string> {
  const file = path.join(ROOT, ".env.local");
  if (!existsSync(file)) return {};
  const valores: Record<string, string> = {};
  for (const linha of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(linha);
    if (m?.[2]) valores[m[1]!] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return valores;
}

/**
 * Variáveis do modo completo, entregues só à API e ao worker (o site não recebe chaves). A exceção local de sigilo não
 * verificado (AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO) fica de fora de propósito.
 */
function modoCompleto(): { api: NodeJS.ProcessEnv; resend?: Resend } {
  const local = lerEnvLocal();
  const chave = (nome: string) => process.env[nome] ?? local[nome];
  const escolhidas = Object.fromEntries(
    [...CHAVES, ...Object.keys(local).filter((n) => /^(MONITOR|AUTOMATION)_/.test(n))].flatMap((n) => (chave(n) ? [[n, chave(n)!]] : [])),
  );
  for (const n of ["DATAJUD_API_KEY", "GEMINI_API_KEY"]) if (!escolhidas[n]) say("tunel", `AVISO: ${n} ausente; a função que depende dela não vai funcionar.`);
  // O laboratório é global (não separa escritórios): nunca apontar para dados coletados de verdade atrás de um endereço público.
  const evidencias = path.join(DIR, "evidencias");
  mkdirSync(evidencias, { recursive: true });
  const cruzamento = path.join(evidencias, "cruzamento-por-processo.json");
  if (!existsSync(cruzamento)) writeFileSync(cruzamento, JSON.stringify({ geradoEm: null, processos: [] }));
  const ligadas = ["PRAZOS_ENABLED", "PRAZOS_REVIEW_ENABLED", "PRAZOS_LINKS_ENABLED", "PRAZOS_AUTOMATION_ENABLED", "PROCESS_MONITORING_ENABLED", "PROCESS_MONITORING_AUTO_ENABLE", "COLLECTION_ENABLED", "LEGAL_LAB_ENABLED", "AI_ANALYSIS_ENABLED", "AI_ANALYSIS_REVIEW_ENABLED"];
  const { MAIL_PROVIDER, RESEND_API_KEY, MAIL_FROM, ...resto } = escolhidas;
  return {
    api: { ...resto, ...Object.fromEntries(ligadas.map((n) => [n, "true"])), AUTH_OAB_LOOKUP: "djen", LAB_EVIDENCE_DIR: evidencias },
    resend: MAIL_PROVIDER === "resend" && RESEND_API_KEY && MAIL_FROM ? { chave: RESEND_API_KEY, remetente: MAIL_FROM } : undefined,
  };
}

function portaLivre(porta: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.once("listening", () => s.close(() => resolve(true)));
    s.listen(porta, "127.0.0.1");
  });
}

type Resend = { chave: string; remetente: string };

/** Recebe os e-mails que seriam enviados, mostra o link neste terminal (vale como credencial: não compartilhe a tela) e, se houver Resend, envia. */
async function caixaDeSaida(token: string, resend?: Resend): Promise<string> {
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) return void res.writeHead(401).end();
    let corpo = "";
    req.on("data", (c) => (corpo += c));
    req.on("end", () => {
      const m = JSON.parse(corpo) as { to: string; subject: string; text: string };
      const link = /https?:\/\/\S+/.exec(m.text)?.[0] ?? "(sem link)";
      say("e-mail", `para ${m.to}: ${m.subject}\n           ${link}`);
      res.writeHead(200).end();
      if (!resend) return;
      void fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${resend.chave}` },
        body: JSON.stringify({ from: resend.remetente, to: [m.to], subject: m.subject, text: m.text }),
        signal: AbortSignal.timeout(10_000),
      })
        .then((r) => say("e-mail", r.ok ? "enviado pelo Resend." : `o Resend recusou o envio (HTTP ${r.status}); use o link acima.`))
        .catch(() => say("e-mail", "o Resend não respondeu; use o link acima."));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/`;
}

function cloudflared(): string {
  const instalado = "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe";
  return process.env.CLOUDFLARED ?? (existsSync(instalado) ? instalado : "cloudflared");
}

const filhos: ChildProcess[] = [];
let pararBanco: (() => Promise<void>) | undefined;
let encerrando = false;

async function encerrar(codigo: number): Promise<void> {
  if (encerrando) return;
  encerrando = true;
  say("tunel", "encerrando…");
  for (const f of filhos) {
    if (f.exitCode !== null || !f.pid) continue;
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(f.pid), "/T", "/F"], { stdio: "ignore" });
    else f.kill("SIGTERM");
  }
  await pararBanco?.();
  process.exit(codigo);
}

function rodar(tag: string, comando: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, aoLer?: (texto: string) => void): void {
  const f = spawn(comando, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const ler = (chunk: Buffer) => {
    const texto = chunk.toString("utf8");
    if (aoLer) return aoLer(texto);
    for (const linha of texto.split(/\r?\n/)) if (linha.trim()) say(tag, linha);
  };
  f.stdout?.on("data", ler);
  f.stderr?.on("data", ler);
  f.on("error", () => {
    say(tag, `não foi possível executar ${comando}.`);
    void encerrar(1);
  });
  f.on("exit", (codigo) => {
    if (!encerrando) {
      say(tag, `encerrou inesperadamente (código ${codigo}).`);
      void encerrar(1);
    }
  });
  filhos.push(f);
}

function abrirTunel(): Promise<string> {
  return new Promise((resolve, reject) => {
    const prazo = setTimeout(() => reject(new Error("o Cloudflare Tunnel não informou o endereço em 60 s")), 60_000);
    rodar("tunel", cloudflared(), ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${WEB_PORT}`], ROOT, ambienteLimpo(), (texto) => {
      const url = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(texto)?.[0];
      if (url) {
        clearTimeout(prazo);
        resolve(url);
      }
    });
  });
}

async function esperar(url: string, nome: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(3_000) })).status < 500) return;
    } catch {
      /* ainda subindo */
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`${nome} não respondeu`);
}

async function main(): Promise<void> {
  for (const porta of [WEB_PORT, API_PORT]) {
    if (!(await portaLivre(porta))) throw new Error(`porta ${porta} em uso; feche o 'npm run dev' ou outra execução do túnel.`);
  }
  process.on("SIGINT", () => void encerrar(0));
  process.on("SIGTERM", () => void encerrar(0));
  mkdirSync(DIR, { recursive: true });
  const s = secrets();

  say("db", "iniciando o banco permanente em .tunel-data/ …");
  const db = await startPersistentScratchPostgres(path.join(DIR, "postgres"));
  pararBanco = db.stop;
  await runMigrations(db.ownerUrl);
  const owner = new pg.Client({ connectionString: db.ownerUrl });
  await owner.connect();
  try {
    await grantConnectOnCurrentDatabase(owner);
  } finally {
    await owner.end();
  }

  const next = path.join(ROOT, "node_modules/next/dist/bin/next");
  const tsx = path.join(ROOT, "node_modules/tsx/dist/cli.mjs");
  say("web", "compilando o site (leva alguns minutos)…");
  const build = spawnSync(process.execPath, [next, "build"], { cwd: path.join(ROOT, "apps/web"), env: { ...ambienteLimpo(), NODE_ENV: "production" }, stdio: "inherit" });
  if (build.status !== 0) throw new Error("falha ao compilar o site");

  const url = URL_ABERTA ?? (await abrirTunel());
  const completo = COMPLETO ? modoCompleto() : undefined;
  const base = ambienteLimpo();
  const tokenCorreio = randomBytes(24).toString("hex");
  const correio = base.MAIL_PROVIDER === "resend" ? {} : { MAIL_PROVIDER: "webhook", MAIL_WEBHOOK_URL: await caixaDeSaida(tokenCorreio, completo?.resend), MAIL_WEBHOOK_TOKEN: tokenCorreio };
  const comum: NodeJS.ProcessEnv = { ...base, NODE_ENV: "production", WEB_ORIGIN: url, SITE_URL: url, API_URL: `http://127.0.0.1:${API_PORT}` };

  rodar("api", process.execPath, [tsx, "src/main.ts"], path.join(ROOT, "apps/api"), {
    ...comum, ...correio, API_PORT: String(API_PORT), DATABASE_APP_URL: db.appUrl, SESSION_SECRET: s.session,
    COOKIE_SECURE: "true", ADVOCATE_ID_KEYRING: s.keyring, PRAZOS_ENABLED: "true", LEGAL_LAB_ENABLED: "false", ...completo?.api,
  });
  rodar("worker", process.execPath, [tsx, "src/main.ts"], path.join(ROOT, "apps/worker"), {
    ...comum, ...completo?.api, WORKER_DATABASE_URL: db.workerUrl, WORKER_LOOP: "1", ...(completo ? { WORKER_COLLECTION: "1", ADVOCATE_ID_KEYRING: s.keyring } : {}),
  });
  rodar("web", process.execPath, [next, "start", "--hostname", "127.0.0.1", "--port", String(WEB_PORT)], path.join(ROOT, "apps/web"), comum);

  await esperar(`http://127.0.0.1:${API_PORT}/v1/ready`, "API");
  await esperar(`http://127.0.0.1:${WEB_PORT}/login`, "site");

  const linha = "─".repeat(72);
  console.log(`\n${linha}\n  Orion Jurídico no ar pelo túnel\n${linha}`);
  console.log(`  Endereço:      ${url}`);
  console.log(`  Criar conta:   ${url}/cadastro`);
  console.log(`  Modo:          ${completo ? "COMPLETO (consultas reais ao DJEN, DataJud e Gemini)" : "básico (consultas externas desligadas)"}`);
  console.log(`  E-mails:       ${correio.MAIL_PROVIDER === "resend" ? "enviados pelo Resend" : completo?.resend ? "link neste terminal e envio pelo Resend" : "aparecem neste terminal"}`);
  console.log(`  App Android:   .\\build-release-aab.ps1 -ClientId "…" -WebUrl "${url}"`);
  console.log(`\n  Qualquer pessoa com o endereço pode abrir o site e criar conta enquanto isto estiver rodando.`);
  console.log(`  O endereço MUDA a cada início. Ctrl+C encerra tudo; os cadastros ficam salvos em .tunel-data/.\n${linha}\n`);
}

main().catch((err) => {
  console.error(`\nFalha ao iniciar o túnel: ${err instanceof Error ? err.message : String(err)}`);
  void encerrar(1);
});
