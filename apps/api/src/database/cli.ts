import { loadMigratorEnv } from "@juridico-ia/config";
import { grantReviewer, revokeReviewer } from "./provision-reviewer";
import { pendingCount, runMigrations, schemaFingerprint, showMigrations } from "./migrator";

async function main() {
  const cmd = process.argv[2] ?? "show";
  const env = loadMigratorEnv(process.env);
  if (cmd === "run") {
    const result = await runMigrations(env.DATABASE_URL);
    console.log(JSON.stringify({ ...result, fingerprint: schemaFingerprint() }));
    return;
  }
  if (cmd === "show") {
    console.log(JSON.stringify(await showMigrations(env.DATABASE_URL), null, 2));
    return;
  }
  if (cmd === "pending") {
    const n = await pendingCount(env.DATABASE_URL);
    console.log(JSON.stringify({ pending: n, fingerprint: schemaFingerprint() }));
    if (n !== 0) process.exit(1);
    return;
  }
  if (cmd === "fingerprint") {
    console.log(schemaFingerprint());
    return;
  }
  if (cmd === "reviewer:grant" || cmd === "reviewer:revoke") {
    const email = process.argv[3];
    if (!email) throw new Error("Informe o e-mail da identidade");
    const ok = cmd === "reviewer:grant" ? await grantReviewer(env.DATABASE_URL, email) : await revokeReviewer(env.DATABASE_URL, email);
    console.log(JSON.stringify({ ok }));
    if (!ok) process.exit(1);
    return;
  }
  throw new Error(`Unknown command ${cmd}`);
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
