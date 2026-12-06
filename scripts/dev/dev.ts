/**
 * `npm run dev` — sobe banco local (sem Docker), migrations, seed sintético, API e web com um comando.
 * `npm run dev:reset` apaga o banco local (.dev-data/) antes de subir.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { DEV_LOGIN, loadOrCreateSecrets, resetDevData, startDevDatabase, type DevDatabase } from "./embedded-db";

const ROOT = path.resolve(import.meta.dirname, "../..");

const API_PORT = Number(process.env.API_PORT ?? 3001);
const WEB_PORT = Number(process.env.WEB_PORT ?? 3000);
const DB_PORT = Number(process.env.DEV_DB_PORT ?? 54329);

const stamp = () => new Date().toLocaleTimeString("pt-BR");
const say = (tag: string, msg: string) => console.log(`${stamp()} [${tag}] ${msg}`);

/**
 * Lê `.env.local` na raiz (ignorado pelo git) sem sobrescrever variáveis já definidas no terminal ou no sistema.
 * Devolve também as que foram IGNORADAS por já existirem com outro valor (só os nomes): uma variável antiga do sistema
 * sobrepondo o arquivo é difícil de perceber (#72: chave do Gemini recusada sem pista nenhuma).
 */
function loadEnvLocal(): { loaded: string[]; overridden: string[] } {
  const file = path.join(ROOT, ".env.local");
  if (!existsSync(file)) return { loaded: [], overridden: [] };
  const loaded: string[] = [];
  const overridden: string[] = [];
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    const value = m[2]!.replace(/^(['"])(.*)\1$/, "$2");
    if (value === "") continue;
    const current = process.env[m[1]!];
    if (current === undefined) {
      process.env[m[1]!] = value;
      loaded.push(m[1]!);
    } else if (current !== value) {
      overridden.push(m[1]!);
    }
  }
  return { loaded, overridden };
}

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}

function run(tag: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcess {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const pipe = (stream: NodeJS.ReadableStream | null) => {
    let buf = "";
    stream?.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const l of lines) if (l.trim()) console.log(`${stamp()} [${tag}] ${l}`);
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);
  return child;
}

async function waitFor(url: string, label: string, timeoutMs = 120_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3_000) });
      if (res.status < 500) return;
    } catch {
      /* ainda subindo */
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`${label} não respondeu em ${Math.round(timeoutMs / 1000)} s (${url})`);
}

let activeDb: DevDatabase | undefined;

/** No Windows um bind em 127.0.0.1 convive com o curinga; testa os dois para não dar falso "livre". */
function canListen(port: number, host?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, host);
  });
}

async function portFree(port: number): Promise<boolean> {
  return (await canListen(port, "127.0.0.1")) && (await canListen(port));
}

/** Falha cedo e com instrução clara se uma execução anterior ficou pendurada. */
async function assertPortsFree(): Promise<void> {
  const busy: string[] = [];
  for (const [label, port] of [["Web", WEB_PORT], ["API", API_PORT], ["Banco", DB_PORT]] as const) {
    if (!(await portFree(port))) busy.push(`${label} (${port})`);
  }
  if (busy.length) {
    throw new Error(
      `Porta(s) em uso: ${busy.join(", ")}. Provavelmente há outra execução do 'npm run dev' aberta; feche-a (Ctrl+C) ou encerre o processo que usa a porta (netstat -ano | findstr :PORTA).`,
    );
  }
}

async function main() {
  if (process.argv.includes("--reset")) {
    resetDevData();
    say("dev", "banco local apagado (.dev-data/).");
  }
  await assertPortsFree();
  const fromFile = loadEnvLocal();
  if (fromFile.loaded.length) say("dev", `variáveis de .env.local: ${fromFile.loaded.join(", ")}`);
  if (fromFile.overridden.length) {
    say("dev", `AVISO: ${fromFile.overridden.join(", ")} já existe(m) no terminal/sistema com outro valor; o .env.local foi ignorado para ela(s).`);
    say("dev", "       Se não for intencional, remova a variável do sistema ou abra um terminal novo.");
  }

  const secrets = loadOrCreateSecrets();
  say("db", "iniciando PostgreSQL 16 embutido (sem Docker)…");
  const db: DevDatabase = await startDevDatabase(secrets, DB_PORT, (m) => say("db", m));
  activeDb = db;
  say("db", `pronto na porta ${db.port}${db.seeded ? " — dados sintéticos criados" : ""}.`);

  const children: ChildProcess[] = [];
  let stopping = false;
  const shutdown = async (code: number) => {
    if (stopping) return;
    stopping = true;
    say("dev", "encerrando…");
    children.forEach(killTree);
    await db.stop();
    process.exit(code);
  };
  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));

  const sharedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "development",
    API_PORT: String(API_PORT),
    WEB_ORIGIN: `http://127.0.0.1:${WEB_PORT}`,
    DATABASE_URL: db.ownerUrl,
    DATABASE_APP_URL: db.appUrl,
    WORKER_DATABASE_URL: db.workerUrl,
    SESSION_SECRET: secrets.sessionSecret,
    // Chaveiro local descartavel (so dev): habilita o cadastro e a identidade global. Nunca vai para o git.
    ADVOCATE_ID_KEYRING: process.env.ADVOCATE_ID_KEYRING ?? JSON.stringify({ active: "dev1", keys: { dev1: secrets.advocateKeyringKey } }),
    COOKIE_SECURE: "false",
    AUTH_DEV_MAIL_LOG: process.env.AUTH_DEV_MAIL_LOG ?? "true", // imprime o link de confirmacao no console (sem provedor de e-mail)
    LEGAL_LAB_ENABLED: process.env.LEGAL_LAB_ENABLED ?? "true",
    API_URL: `http://127.0.0.1:${API_PORT}`,
    NEXT_DIST_DIR: ".next-dev",
  };

  // Caminhos diretos: os pacotes restringem `exports`, então require.resolve não alcança os binários.
  const tsx = path.join(ROOT, "node_modules/tsx/dist/cli.mjs");
  const next = path.join(ROOT, "node_modules/next/dist/bin/next");
  const api = run("api", [tsx, "watch", "src/main.ts"], path.join(ROOT, "apps/api"), sharedEnv);
  const web = run("web", [next, "dev", "--port", String(WEB_PORT)], path.join(ROOT, "apps/web"), sharedEnv);
  // Worker em laço: sem ele o outbox não é processado e nada chega à central de notificações (#79). A coleta
  // processual segue desligada por padrão (WORKER_COLLECTION=1 liga).
  const worker = run("worker", [tsx, "watch", "src/main.ts"], path.join(ROOT, "apps/worker"), { ...sharedEnv, WORKER_LOOP: "1" });
  children.push(api, web, worker);
  for (const [tag, child] of [["api", api], ["web", web], ["worker", worker]] as const) {
    child.on("exit", (code) => {
      if (!stopping) {
        say(tag, `encerrou inesperadamente (código ${code}).`);
        void shutdown(1);
      }
    });
  }

  await waitFor(`http://127.0.0.1:${API_PORT}/v1/ready`, "API");
  await waitFor(`http://127.0.0.1:${WEB_PORT}/`, "Web");

  const line = "─".repeat(64);
  console.log(`\n${line}\n  Orion Jurídico pronto (modo desenvolvimento, sem Docker)\n${line}`);
  console.log(`  Web:        http://127.0.0.1:${WEB_PORT}      (use 127.0.0.1, não localhost)`);
  console.log(`  API:        http://127.0.0.1:${API_PORT}/v1/health`);
  console.log(`  Explorador: http://127.0.0.1:${WEB_PORT}/laboratorio/explorador`);
  console.log(`\n  Login de teste (dados sintéticos):`);
  console.log(`    e-mail:    ${DEV_LOGIN.email}`);
  console.log(`    senha:     ${DEV_LOGIN.password}`);
  console.log(`    escritório: ${DEV_LOGIN.tenantSlug}`);
  if (!process.env.DATAJUD_API_KEY) console.log(`\n  Aviso: DATAJUD_API_KEY ausente — a aba de consulta ao vivo do DataJud não funciona (o Explorador sim).`);
  console.log(`\n  Ctrl+C encerra tudo. 'npm run dev:reset' recria o banco local.\n${line}\n`);
}

main().catch(async (err) => {
  console.error(`\nFalha ao iniciar: ${err instanceof Error ? err.message : String(err)}`);
  await activeDb?.stop();
  process.exit(1);
});
