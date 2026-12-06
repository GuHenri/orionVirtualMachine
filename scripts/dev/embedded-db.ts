/**
 * Banco de desenvolvimento sem Docker: PostgreSQL 16 real embutido (pacote `embedded-postgres`).
 * Mantém roles, RLS e SECURITY DEFINER idênticos aos do ambiente com Docker.
 * Uso exclusivo de desenvolvimento local; nada aqui roda em produção.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { runMigrations } from "../../apps/api/src/database/migrator";
import { grantConnectOnCurrentDatabase, provisionRuntimeRoles } from "../../apps/api/src/database/provision-roles";
import { fixtures, seedSyntheticTenants, SYNTHETIC_PASSWORD } from "../../apps/api/test/fixtures";

export const DEV_DIR = path.resolve(import.meta.dirname, "../../.dev-data");
const DB_NAME = "juridico_ia";
const OWNER = "juridico";

export type DevSecrets = { ownerPassword: string; appPassword: string; workerPassword: string; sessionSecret: string; advocateKeyringKey?: string };

/** Segredos locais descartáveis, gerados uma vez e guardados em `.dev-data/` (ignorado pelo git). */
export function loadOrCreateSecrets(): DevSecrets {
  const file = path.join(DEV_DIR, "secrets.json");
  if (existsSync(file)) {
    const existing = JSON.parse(readFileSync(file, "utf8")) as DevSecrets;
    if (!existing.advocateKeyringKey) {
      // Banco local criado antes do cadastro: acrescenta a chave local (descartavel) sem tocar nos demais segredos.
      existing.advocateKeyringKey = randomBytes(32).toString("base64");
      writeFileSync(file, JSON.stringify(existing, null, 2), { mode: 0o600 });
    }
    return existing;
  }
  mkdirSync(DEV_DIR, { recursive: true });
  const rnd = () => randomBytes(24).toString("hex");
  const secrets: DevSecrets = { ownerPassword: rnd(), appPassword: rnd(), workerPassword: rnd(), sessionSecret: rnd() + rnd(), advocateKeyringKey: randomBytes(32).toString("base64") };
  writeFileSync(file, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  return secrets;
}

export function resetDevData(): void {
  rmSync(DEV_DIR, { recursive: true, force: true });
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
 * O Postgres embutido não traz pgvector. A migration inicial apenas habilita a extensão (nenhuma tabela a
 * usa nesta fase), então registramos uma extensão `vector` VAZIA, só para o `CREATE EXTENSION` passar.
 * Busca vetorial NÃO funciona neste modo; para isso use o Postgres com Docker (`npm run db:up`).
 */
export function ensureVectorStub(): boolean {
  const platform = process.platform === "win32" ? "windows" : process.platform;
  const pkgDir = path.resolve(import.meta.dirname, "../../node_modules/@embedded-postgres", `${platform}-${process.arch}`);
  if (!existsSync(pkgDir)) {
    throw new Error(`Binário do Postgres embutido ausente (${pkgDir}). Rode 'npm install --include=optional'.`);
  }
  const control = findFile(pkgDir, "pgcrypto.control");
  if (!control) throw new Error("Diretório de extensões do Postgres embutido não encontrado.");
  const extDir = path.dirname(control);
  const stubControl = path.join(extDir, "vector.control");
  if (existsSync(stubControl)) return false;
  writeFileSync(
    stubControl,
    "comment = 'STUB DE DESENVOLVIMENTO: pgvector indisponivel no Postgres embutido (sem tipos nem funcoes)'\ndefault_version = '0.0.0-dev'\nrelocatable = true\n",
  );
  writeFileSync(path.join(extDir, "vector--0.0.0-dev.sql"), "-- stub vazio\n");
  return true;
}

/** Monta a URL de conexão local sem embutir credenciais em literal de string. */
function localUrl(port: number, user: string, password: string, database: string): string {
  const url = new URL(`postgresql://127.0.0.1:${port}/${database}`);
  url.username = user;
  url.password = password;
  return url.toString();
}

export type DevDatabase = {
  ownerUrl: string;
  appUrl: string;
  workerUrl: string;
  port: number;
  seeded: boolean;
  stop: () => Promise<void>;
};

export async function startDevDatabase(secrets: DevSecrets, port: number, log: (msg: string) => void): Promise<DevDatabase> {
  if (ensureVectorStub()) log("pgvector indisponível no Postgres embutido: registrada extensão-stub vazia (busca vetorial desativada em dev).");

  const dataDir = path.join(DEV_DIR, "postgres");
  const server = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: OWNER,
    password: secrets.ownerPassword,
    port,
    persistent: true,
    onLog: () => undefined,
    onError: (e) => {
      const text = String(e).trim();
      if (text && !/^LOG:|^NOTICE:/.test(text)) log(`postgres: ${text.slice(0, 200)}`);
    },
  });

  if (!existsSync(path.join(dataDir, "PG_VERSION"))) {
    log("inicializando banco local em .dev-data/postgres (primeira execução)…");
    await server.initialise();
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
    const ownerAdmin = new pg.Client({ connectionString: localUrl(port, OWNER, secrets.ownerPassword, "postgres") });
    await ownerAdmin.connect();
    try {
      const exists = await ownerAdmin.query("SELECT 1 FROM pg_database WHERE datname = $1", [DB_NAME]);
      if (exists.rowCount === 0) await ownerAdmin.query(`CREATE DATABASE ${DB_NAME}`);
    } finally {
      await ownerAdmin.end();
    }

    const ownerUrl = localUrl(port, OWNER, secrets.ownerPassword, DB_NAME);
    const result = await runMigrations(ownerUrl);
    if (result.applied.length) log(`migrations aplicadas: ${result.applied.length}`);

    const owner = new pg.Client({ connectionString: ownerUrl });
    await owner.connect();
    let seeded = false;
    try {
      await provisionRuntimeRoles(owner, { appPassword: secrets.appPassword, workerPassword: secrets.workerPassword });
      await grantConnectOnCurrentDatabase(owner);
      const tenants = await owner.query<{ n: string }>("SELECT count(*) AS n FROM tenants");
      if (Number(tenants.rows[0]?.n ?? 0) === 0) {
        await seedSyntheticTenants(ownerUrl);
        seeded = true;
      }
      // SÓ no banco local de desenvolvimento: a gestão de vínculos exige `representation:manage`, que o catálogo não concede
      // a nenhum perfil (D-021, decisão de governança pendente). Sem isto, nenhum usuário de dev consegue usar
      // /v1/prazos/vinculos/*. Idempotente; nunca roda em migrations nem em ambiente hospedado.
      await owner.query(
        `INSERT INTO profile_capabilities (profile_id, capability)
         SELECT id, 'representation:manage' FROM access_profiles WHERE code = 'tenant_admin'
         ON CONFLICT DO NOTHING`,
      );
    } finally {
      await owner.end();
    }

    return {
      ownerUrl,
      appUrl: localUrl(port, "juridico_app", secrets.appPassword, DB_NAME),
      workerUrl: localUrl(port, "juridico_worker", secrets.workerPassword, DB_NAME),
      port,
      seeded,
      stop,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}

export const DEV_LOGIN = { email: fixtures.tenantA.email, password: SYNTHETIC_PASSWORD, tenantSlug: fixtures.tenantA.slug };
