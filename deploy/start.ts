/**
 * Início do ambiente de DEMONSTRAÇÃO (ver deploy/README.md): migrations, papéis de runtime, seed sintético,
 * API, worker e web. A senha das contas de demonstração vem de DEMO_PASSWORD; a senha sintética pública do
 * repositório nunca fica válida no ambiente hospedado.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { hash } from "bcryptjs";
import pg from "pg";
import { runMigrations } from "../apps/api/src/database/migrator";
import { grantConnectOnCurrentDatabase, provisionRuntimeRoles } from "../apps/api/src/database/provision-roles";
import { seedSyntheticTenants } from "../apps/api/test/fixtures";

const ROOT = "/app";
const rnd = (bytes: number) => randomBytes(bytes).toString("hex");

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} ausente`);
  return value;
}

function dbUrl(user: string, password: string): string {
  const url = new URL("postgresql://127.0.0.1:5432/juridico_ia");
  url.username = user;
  url.password = password;
  return url.toString();
}

async function prepareDatabase(ownerUrl: string, appPassword: string, workerPassword: string): Promise<void> {
  await runMigrations(ownerUrl);
  const owner = new pg.Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    await provisionRuntimeRoles(owner, { appPassword, workerPassword });
    await grantConnectOnCurrentDatabase(owner);
    await seedSyntheticTenants(ownerUrl);
    await owner.query("UPDATE users SET password_hash = $1", [await hash(required("DEMO_PASSWORD"), 10)]);
  } finally {
    await owner.end();
  }
}

async function main(): Promise<void> {
  const webOrigin = process.env.WEB_ORIGIN ?? required("RENDER_EXTERNAL_URL");
  const ownerUrl = dbUrl("juridico", required("ORION_OWNER_PW"));
  const appPassword = rnd(24);
  const workerPassword = rnd(24);
  await prepareDatabase(ownerUrl, appPassword, workerPassword);

  // Os processos de runtime nunca recebem a credencial owner nem a senha de demonstração.
  const base: NodeJS.ProcessEnv = { ...process.env };
  delete base.ORION_OWNER_PW;
  delete base.DEMO_PASSWORD;
  Object.assign(base, {
    NODE_ENV: "production",
    API_PORT: "3001",
    API_URL: "http://127.0.0.1:3001",
    WEB_ORIGIN: webOrigin,
    COOKIE_SECURE: "true",
    SESSION_SECRET: process.env.SESSION_SECRET ?? rnd(48),
    ADVOCATE_ID_KEYRING: JSON.stringify({ active: "demo", keys: { demo: randomBytes(32).toString("base64") } }),
    PRAZOS_ENABLED: process.env.PRAZOS_ENABLED ?? "true",
  });

  // Publicações e andamentos 100% fictícios, para o Mission Control e o Explorador não abrirem vazios.
  const evidencias = "/tmp/orion-evidencias";
  if (!base.LAB_EVIDENCE_DIR && spawnSync(process.execPath, [`${ROOT}/scripts/dev/demo-evidencias.mjs`, evidencias], { stdio: "inherit" }).status === 0) {
    base.LAB_EVIDENCE_DIR = evidencias;
    // O Mission Control e o Explorador só leem as evidências com o laboratório ligado (exige login na demonstração).
    base.LEGAL_LAB_ENABLED ??= "true";
  }

  const children: ChildProcess[] = [];
  let stopping = false;
  const stop = (code: number) => {
    if (stopping) return;
    stopping = true;
    children.forEach((c) => c.kill("SIGTERM"));
    setTimeout(() => process.exit(code), 2_000);
  };
  process.on("SIGTERM", () => stop(0));
  process.on("SIGINT", () => stop(0));

  const run = (name: string, cwd: string, args: string[], heapMb: number, extra: NodeJS.ProcessEnv) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${heapMb}`, ...args], { cwd, env: { ...base, ...extra }, stdio: "inherit" });
    child.on("exit", (code) => {
      if (!stopping) console.error(`[demo] ${name} encerrou (código ${code})`);
      stop(1);
    });
    children.push(child);
  };

  run("api", `${ROOT}/apps/api`, ["--import", "tsx", "src/main.ts"], 140, { DATABASE_APP_URL: dbUrl("juridico_app", appPassword) });
  run("worker", `${ROOT}/apps/worker`, ["--import", "tsx", "src/main.ts"], 80, { WORKER_DATABASE_URL: dbUrl("juridico_worker", workerPassword), WORKER_LOOP: "1" });
  run("web", `${ROOT}/apps/web`, [`${ROOT}/node_modules/next/dist/bin/next`, "start", "--hostname", "0.0.0.0", "--port", process.env.PORT ?? "10000"], 160, {});
}

main().catch((err) => {
  console.error(`[demo] falha ao iniciar: ${err instanceof Error ? err.message : "erro"}`);
  process.exit(1);
});
