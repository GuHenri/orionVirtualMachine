import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { rm as rmAsync } from "node:fs/promises";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { GenericContainer, type StartedTestContainer } from "testcontainers";
import pg from "pg";

export type ScratchDb = {
  ownerUrl: string;
  appUrl: string;
  workerUrl: string;
  host: string;
  port: number;
  containerId: string;
  stop: () => Promise<void>;
};

function randomPassword(): string {
  return randomBytes(24).toString("base64url");
}

function buildPgUrl(user: string, password: string, host: string, port: number, database: string): string {
  const url = new URL("postgresql://127.0.0.1");
  url.hostname = host;
  url.port = String(port);
  url.pathname = `/${database}`;
  url.username = user;
  url.password = password;
  return url.toString();
}

async function waitForOwner(ownerUrl: string): Promise<pg.Client> {
  // ate ~30 s: com a maquina carregada ou varios bancos subindo juntos, 8 s era pouco
  for (let i = 0; i < 60; i += 1) {
    const owner = new pg.Client({ connectionString: ownerUrl });
    try {
      await owner.connect();
      return owner;
    } catch {
      await owner.end().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error("scratch postgres did not accept connections");
}

/** Creates roles with ephemeral passwords (never printed). */
export async function provisionScratchRoles(
  owner: pg.Client,
  secrets: { appPassword: string; workerPassword: string },
): Promise<void> {
  await owner.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'juridico_app') THEN
        CREATE ROLE juridico_app NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'juridico_worker') THEN
        CREATE ROLE juridico_worker NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
      END IF;
    END $$;
  `);
  await owner.query(`ALTER ROLE juridico_app WITH LOGIN PASSWORD ${owner.escapeLiteral(secrets.appPassword)}`);
  await owner.query(
    `ALTER ROLE juridico_worker WITH LOGIN PASSWORD ${owner.escapeLiteral(secrets.workerPassword)}`,
  );
  const db = await owner.query<{ current_database: string }>(`SELECT current_database()`);
  const name = db.rows[0]!.current_database;
  await owner.query(`GRANT CONNECT ON DATABASE ${owner.escapeIdentifier(name)} TO juridico_app, juridico_worker`);
}

/**
 * Remove um diretorio de cluster descartavel SEM lancar. No Windows, antivirus, indexador ou um filho do Postgres ainda
 * saindo podem segurar arquivos por instantes (EBUSY/EPERM/ENOTEMPTY); a remocao e repetida e, se ainda assim falhar,
 * o diretorio fica para a varredura `sweepStaleScratchDirs` e o teste NAO quebra por causa da limpeza.
 * Devolve true se o diretorio foi removido.
 */
export async function removeScratchDir(
  dir: string,
  opts: { attempts?: number; delayMs?: number; rm?: (dir: string) => Promise<void> } = {},
): Promise<boolean> {
  const attempts = opts.attempts ?? 10;
  const delayMs = opts.delayMs ?? 300;
  const rm = opts.rm ?? ((d: string) => rmAsync(d, { recursive: true, force: true }));
  for (let i = 0; i < attempts; i += 1) {
    try {
      await rm(dir);
      return true;
    } catch (err) {
      if (i === attempts - 1) {
        console.warn(`[testing] nao foi possivel remover ${path.basename(dir)} (${(err as { code?: string }).code ?? "erro"}); fica para a varredura`);
        return false;
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return false;
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as { code?: string }).code === "EPERM";
  }
}

async function waitPostmasterGone(dir: string, timeoutMs = 15_000): Promise<boolean> {
  const pidFile = path.join(dir, "postmaster.pid");
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const pid = Number(readFileSync(pidFile, "utf8").split("\n")[0]);
      if (!pidAlive(pid)) return true;
    } catch {
      return true; // sem arquivo de pid: nada em execucao
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/**
 * Remove diretorios `juridico-pg-*` ABANDONADOS (execucoes interrompidas): so os mais antigos que `minAgeMs` e cujo
 * postmaster nao esta mais vivo. Nunca toca um banco em uso nem um que acabou de ser criado por outro processo.
 */
export async function sweepStaleScratchDirs(opts: { minAgeMs?: number; baseDir?: string } = {}): Promise<number> {
  const minAge = opts.minAgeMs ?? 10 * 60_000;
  const base = opts.baseDir ?? os.tmpdir();
  let removed = 0;
  let names: string[] = [];
  try {
    names = readdirSync(base).filter((n) => n.startsWith("juridico-pg-"));
  } catch {
    return 0;
  }
  for (const name of names) {
    const dir = path.join(base, name);
    try {
      if (Date.now() - statSync(dir).mtimeMs < minAge) continue;
      let alive = false;
      try {
        alive = pidAlive(Number(readFileSync(path.join(dir, "postmaster.pid"), "utf8").split("\n")[0]));
      } catch {
        alive = false;
      }
      if (alive) continue;
      if (await removeScratchDir(dir, { attempts: 3, delayMs: 200 })) removed += 1;
    } catch {
      /* outro processo pode ter removido */
    }
  }
  return removed;
}

/** Porta TCP livre no loopback para o Postgres embutido. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

function findFile(dir: string, name: string): string | null {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      const hit = findFile(full, name);
      if (hit) return hit;
    } else if (entry === name) {
      return full;
    }
  }
  return null;
}

/**
 * O Postgres embutido não traz pgvector. A migration inicial só executa `CREATE EXTENSION vector` (nenhuma tabela
 * usa o tipo nesta fase), então registramos uma extensão `vector` VAZIA para o comando passar.
 * Busca vetorial NÃO é exercitada neste modo; o CI e o modo Docker usam a imagem real pgvector/pgvector:pg16.
 */
function ensureVectorStub(): void {
  const platform = process.platform === "win32" ? "windows" : process.platform;
  const entry = createRequire(path.join(process.cwd(), "package.json")).resolve("embedded-postgres");
  const nodeModules = entry.slice(0, entry.lastIndexOf(`${path.sep}embedded-postgres${path.sep}`));
  const pkgDir = path.join(nodeModules, "@embedded-postgres", `${platform}-${process.arch}`);
  if (!existsSync(pkgDir)) throw new Error(`Binário do Postgres embutido ausente (${pkgDir}).`);
  const control = findFile(pkgDir, "pgcrypto.control");
  if (!control) throw new Error("Diretório de extensões do Postgres embutido não encontrado.");
  const extDir = path.dirname(control);
  if (existsSync(path.join(extDir, "vector.control"))) return;
  // Ordem importa com varios processos subindo juntos: o .control e o que marca "pronto"; por isso o script .sql sai
  // primeiro e ambos sao gravados de forma atomica (arquivo temporario + rename), sem janela com .control sem .sql.
  const atomic = (name: string, content: string) => {
    const tmp = path.join(extDir, `${name}.${process.pid}.tmp`);
    writeFileSync(tmp, content);
    renameSync(tmp, path.join(extDir, name));
  };
  atomic("vector--0.0.0-dev.sql", "-- stub vazio\n");
  atomic(
    "vector.control",
    "comment = 'STUB DE TESTE: pgvector indisponivel no Postgres embutido'\ndefault_version = '0.0.0-dev'\nrelocatable = true\n",
  );
}

/**
 * PostgreSQL 16 real embutido (pacote `embedded-postgres`), sem Docker. Mesmos papéis, RLS e SECURITY DEFINER.
 * Usado quando não há runtime de contêiner (ex.: PC sem Docker/admin) ou com JURIDICO_TEST_DB=embedded.
 */
export async function startEmbeddedScratchPostgres(): Promise<ScratchDb> {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  ensureVectorStub();
  await sweepStaleScratchDirs().catch(() => undefined);
  const ownerPassword = randomPassword();
  const appPassword = randomPassword();
  const workerPassword = randomPassword();
  const port = await freePort();
  const dir = mkdtempSync(path.join(os.tmpdir(), "juridico-pg-"));
  const server = new EmbeddedPostgres({
    databaseDir: dir,
    user: "juridico",
    password: ownerPassword,
    port,
    persistent: false,
    // Opt-in: JURIDICO_TEST_PG_LOW_MEMORY=1 reduz o consumo do Postgres descartável (útil em máquinas com pouca RAM livre).
    ...(process.env.JURIDICO_TEST_PG_LOW_MEMORY === "1"
      ? { postgresFlags: ["-c", "shared_buffers=16MB", "-c", "max_connections=20", "-c", "work_mem=2MB", "-c", "maintenance_work_mem=16MB", "-c", "max_wal_size=64MB", "-c", "wal_buffers=1MB"] }
      : {}),
    onLog: () => undefined,
    onError: () => undefined,
  });
  await server.initialise();
  await server.start();
  const stop = async () => {
    try {
      await server.stop();
    } catch {
      /* já parado */
    }
    await waitPostmasterGone(dir);
    await removeScratchDir(dir);
  };
  try {
    await server.createDatabase("juridico_ia_test");
    const ownerUrl = buildPgUrl("juridico", ownerPassword, "127.0.0.1", port, "juridico_ia_test");
    const owner = await waitForOwner(ownerUrl);
    try {
      await provisionScratchRoles(owner, { appPassword, workerPassword });
    } finally {
      await owner.end();
    }
    return {
      ownerUrl,
      appUrl: buildPgUrl("juridico_app", appPassword, "127.0.0.1", port, "juridico_ia_test"),
      workerUrl: buildPgUrl("juridico_worker", workerPassword, "127.0.0.1", port, "juridico_ia_test"),
      host: "127.0.0.1",
      port,
      containerId: "embedded-postgres",
      stop,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}

/**
 * Postgres embutido PERSISTENTE (diretório fixo, local e descartável pelo operador), para validações longas que
 * precisam sobreviver a uma interrupção do processo. Os dados ficam em `dir`; as credenciais, em `<dir>.creds.json`
 * (somente loopback). `stop()` para o servidor SEM apagar os dados; apague `dir` e o arquivo de credenciais à mão.
 */
export async function startPersistentScratchPostgres(dir: string): Promise<ScratchDb & { reused: boolean }> {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  ensureVectorStub();
  const credsFile = `${dir}.creds.json`;
  const reused = existsSync(path.join(dir, "PG_VERSION")) && existsSync(credsFile);
  const creds = reused
    ? (JSON.parse(readFileSync(credsFile, "utf8")) as { owner: string; app: string; worker: string })
    : { owner: randomPassword(), app: randomPassword(), worker: randomPassword() };
  const port = await freePort();
  const server = new EmbeddedPostgres({
    databaseDir: dir, user: "juridico", password: creds.owner, port, persistent: true,
    ...(process.env.JURIDICO_TEST_PG_LOW_MEMORY === "1"
      ? { postgresFlags: ["-c", "shared_buffers=16MB", "-c", "max_connections=20", "-c", "work_mem=2MB", "-c", "maintenance_work_mem=16MB", "-c", "max_wal_size=64MB", "-c", "wal_buffers=1MB"] }
      : {}),
    onLog: () => undefined, onError: () => undefined,
  });
  if (!reused) {
    await server.initialise();
    writeFileSync(credsFile, JSON.stringify(creds), { mode: 0o600 });
  }
  await server.start();
  const stop = async () => {
    try {
      await server.stop();
    } catch {
      /* já parado */
    }
  };
  try {
    if (!reused) await server.createDatabase("juridico_ia_test");
    const ownerUrl = buildPgUrl("juridico", creds.owner, "127.0.0.1", port, "juridico_ia_test");
    const owner = await waitForOwner(ownerUrl);
    try {
      if (!reused) await provisionScratchRoles(owner, { appPassword: creds.app, workerPassword: creds.worker });
    } finally {
      await owner.end();
    }
    return {
      ownerUrl, appUrl: buildPgUrl("juridico_app", creds.app, "127.0.0.1", port, "juridico_ia_test"),
      workerUrl: buildPgUrl("juridico_worker", creds.worker, "127.0.0.1", port, "juridico_ia_test"),
      host: "127.0.0.1", port, containerId: "embedded-postgres-persistent", stop, reused,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}

/**
 * Banco descartável para testes. Ordem: Docker/Testcontainers (padrão do CI) e, se não houver runtime de contêiner,
 * Postgres embutido. JURIDICO_TEST_DB=docker|embedded força um dos modos.
 */
export async function startScratchPostgres(): Promise<ScratchDb> {
  const mode = process.env.JURIDICO_TEST_DB;
  if (mode === "embedded") return startEmbeddedScratchPostgres();
  try {
    return await startDockerScratchPostgres();
  } catch (err) {
    if (mode === "docker" || !/container runtime/i.test(String((err as Error)?.message ?? err))) throw err;
    console.warn("[testing] Docker indisponível; usando PostgreSQL 16 embutido (pgvector em modo stub).");
    return startEmbeddedScratchPostgres();
  }
}

async function startDockerScratchPostgres(): Promise<ScratchDb> {
  const ownerPassword = randomPassword();
  const appPassword = randomPassword();
  const workerPassword = randomPassword();

  const container: StartedTestContainer = await new GenericContainer("pgvector/pgvector:pg16")
    .withEnvironment({
      POSTGRES_USER: "juridico",
      POSTGRES_PASSWORD: ownerPassword,
      POSTGRES_DB: "juridico_ia_test",
    })
    .withExposedPorts(5432)
    .withStartupTimeout(120_000)
    .start();

  const host = container.getHost();
  const port = container.getMappedPort(5432);
  const ownerUrl = buildPgUrl("juridico", ownerPassword, host, port, "juridico_ia_test");

  const owner = await waitForOwner(ownerUrl);
  try {
    await provisionScratchRoles(owner, { appPassword, workerPassword });
  } finally {
    await owner.end();
  }

  return {
    ownerUrl,
    appUrl: buildPgUrl("juridico_app", appPassword, host, port, "juridico_ia_test"),
    workerUrl: buildPgUrl("juridico_worker", workerPassword, host, port, "juridico_ia_test"),
    host,
    port,
    containerId: container.getId(),
    stop: async () => {
      await container.stop();
    },
  };
}

export async function withScratchPostgres<T>(fn: (db: ScratchDb) => Promise<T>): Promise<T> {
  const db = await startScratchPostgres();
  try {
    return await fn(db);
  } finally {
    await db.stop();
  }
}
