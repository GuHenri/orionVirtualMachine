/**
 * Gera Docs/data-model/schema.sql (só estrutura, sem dados) para a documentação do modelo de dados.
 *
 * Sobe um PostgreSQL embutido DESCARTÁVEL numa pasta temporária, aplica as migrations do projeto,
 * roda `pg_dump --schema-only` e apaga tudo. Não toca no banco de desenvolvimento (.dev-data/),
 * no Docker nem em nenhum outro Postgres; a senha é aleatória e não é gravada.
 *
 * Requer `pg_dump` 16 ou mais novo: no PATH, em PG_DUMP, ou numa instalação padrão do PostgreSQL no Windows.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { runMigrations } from "../../apps/api/src/database/migrator";
import { ensureVectorStub } from "../dev/embedded-db";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "Docs", "data-model", "schema.sql");
const OWNER = "juridico";
const DB = "juridico_ia";

function findPgDump(): string {
  const candidates = [process.env.PG_DUMP, "pg_dump"].filter(Boolean) as string[];
  if (process.platform === "win32") {
    const base = "C:/Program Files/PostgreSQL";
    if (existsSync(base)) {
      for (const v of readdirSync(base).sort((a, b) => Number(b) - Number(a))) candidates.push(path.join(base, v, "bin", "pg_dump.exe"));
    }
  }
  for (const c of candidates) {
    const r = spawnSync(c, ["--version"], { encoding: "utf8" });
    const major = Number(r.stdout?.match(/(\d+)\.\d+/)?.[1] ?? 0);
    if (r.status === 0 && major >= 16) return c;
  }
  throw new Error("pg_dump 16+ não encontrado. Instale o cliente do PostgreSQL ou defina PG_DUMP com o caminho do executável.");
}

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

/** Remove linhas que mudam a cada dump (chave aleatória do \restrict) para o diff só mostrar mudanças reais. */
function normalize(sql: string): string {
  return sql
    .split(/\r?\n/)
    .filter((l) => !/^\\(un)?restrict\b/.test(l))
    .join("\n");
}

async function main(): Promise<void> {
  const pgDump = findPgDump();
  const port = await freePort();
  const password = randomBytes(24).toString("hex");
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "oj-data-model-"));
  const url = (db: string) => {
    const u = new URL(`postgresql://127.0.0.1:${port}/${db}`);
    u.username = OWNER;
    u.password = password;
    return u.toString();
  };

  ensureVectorStub();
  const server = new EmbeddedPostgres({ databaseDir: dataDir, user: OWNER, password, port, persistent: false, onLog: () => undefined, onError: () => undefined });
  console.log("subindo Postgres descartável…");
  await server.initialise();
  await server.start();
  try {
    const admin = new pg.Client({ connectionString: url("postgres") });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${DB}`);
    await admin.end();

    const res = await runMigrations(url(DB));
    console.log(`migrations aplicadas no banco descartável: ${res.applied.length}`);

    const tmp = path.join(dataDir, "schema.sql");
    const r = spawnSync(pgDump, ["--schema-only", "--no-owner", "--no-privileges", "-E", "UTF8", "-h", "127.0.0.1", "-p", String(port), "-U", OWNER, "-d", DB, "-f", tmp], {
      env: { ...process.env, PGPASSWORD: password },
      encoding: "utf8",
    });
    if (r.status !== 0) throw new Error(`pg_dump falhou: ${r.stderr}`);
    writeFileSync(OUT, normalize(readFileSync(tmp, "utf8")));
    console.log(`schema gerado em ${path.relative(ROOT, OUT)}`);
  } finally {
    await server.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
