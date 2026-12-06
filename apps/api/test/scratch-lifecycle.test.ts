import { afterAll, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { removeScratchDir, startEmbeddedScratchPostgres, sweepStaleScratchDirs } from "@juridico-ia/testing";

/**
 * Ciclo de vida do Postgres descartável. Causa da falha intermitente do worker (outbox.test.ts): a remoção do
 * diretório no stop() lançava EBUSY/EPERM (arquivo segurado por outro processo no Windows), quebrando o afterAll com
 * todos os testes passando e deixando o diretório órfão. Estes testes travam o comportamento corrigido.
 */
const base = mkdtempSync(path.join(os.tmpdir(), "juridico-lifecycle-test-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const ebusy = () => Object.assign(new Error("EBUSY: resource busy or locked, rmdir"), { code: "EBUSY" });

describe("removeScratchDir", () => {
  it("repete diante de EBUSY transitório e acaba removendo", async () => {
    let calls = 0;
    const ok = await removeScratchDir("x", { attempts: 6, delayMs: 1, rm: async () => { if (++calls < 4) throw ebusy(); } });
    expect(ok).toBe(true);
    expect(calls).toBe(4);
  });

  it("falha permanente NÃO lança (a limpeza não pode quebrar o teste) e devolve false", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let calls = 0;
    const ok = await removeScratchDir("x", { attempts: 3, delayMs: 1, rm: async () => { calls += 1; throw ebusy(); } });
    expect(ok).toBe(false);
    expect(calls).toBe(3);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe("sweepStaleScratchDirs", () => {
  const make = (name: string, opts: { pid?: number; ageMs: number }) => {
    const d = path.join(base, name);
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, "PG_VERSION"), "16");
    if (opts.pid !== undefined) writeFileSync(path.join(d, "postmaster.pid"), `${opts.pid}\n${d}\n`);
    const t = new Date(Date.now() - opts.ageMs);
    utimesSync(d, t, t);
    return d;
  };

  it("remove só o abandonado (antigo e sem postmaster vivo); preserva o em uso e o recém-criado", async () => {
    const dead = await new Promise<number>((resolve) => {
      const c = spawn(process.execPath, ["-e", "0"], { stdio: "ignore" });
      c.on("exit", () => resolve(c.pid!));
    });
    const staleNoPid = make("juridico-pg-staleNoPid", { ageMs: 3_600_000 });
    const staleDeadPid = make("juridico-pg-staleDead", { pid: dead, ageMs: 3_600_000 });
    const inUse = make("juridico-pg-inUse", { pid: process.pid, ageMs: 3_600_000 }); // processo vivo
    const fresh = make("juridico-pg-fresh", { ageMs: 1_000 }); // pode estar em initdb por outro processo
    const unrelated = path.join(base, "outro-diretorio");
    mkdirSync(unrelated);

    const removed = await sweepStaleScratchDirs({ baseDir: base, minAgeMs: 600_000 });
    expect(removed).toBe(2);
    expect(existsSync(staleNoPid)).toBe(false);
    expect(existsSync(staleDeadPid)).toBe(false);
    expect(existsSync(inUse)).toBe(true);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
  });
});

describe("stop() com o diretório do cluster seguido por outro processo (Windows)", () => {
  it.skipIf(process.platform !== "win32")(
    "não lança, deixa o diretório para a varredura e a varredura o remove depois que o lock some",
    async () => {
      const db = await startEmbeddedScratchPostgres();
      const owner = new pg.Client({ connectionString: db.ownerUrl });
      await owner.connect();
      const dir = (await owner.query<{ data_directory: string }>("SHOW data_directory")).rows[0]!.data_directory;
      await owner.end();
      const holder = spawn(process.execPath, ["-e", "setTimeout(()=>{},120000)"], { cwd: path.join(dir, "base"), stdio: "ignore" });
      await new Promise((r) => setTimeout(r, 800));
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

      const t0 = Date.now();
      await expect(db.stop()).resolves.toBeUndefined(); // antes: lançava EBUSY e quebrava o afterAll
      expect(Date.now() - t0).toBeLessThan(20_000); // limite do pior caso (diretório que nunca solta)
      expect(existsSync(dir)).toBe(true); // ainda seguro pelo processo externo

      holder.kill();
      await new Promise((r) => setTimeout(r, 1_000));
      const old = new Date(Date.now() - 3_600_000);
      utimesSync(dir, old, old); // abandonado há 1 h (o mtime atual vem da remoção parcial)
      const removed = await sweepStaleScratchDirs({ minAgeMs: 600_000 });
      expect(removed).toBeGreaterThanOrEqual(1);
      expect(existsSync(dir)).toBe(false);
      warn.mockRestore();
    },
    120_000,
  );
});
