import { defineConfig } from "vitest/config";

export default defineConfig({
  // Cada arquivo sobe um Postgres descartável: rodar em série evita bancos concorrentes (memória e corridas de partida).
  test: { environment: "node", include: ["test/**/*.test.ts"], testTimeout: 120_000, fileParallelism: false, pool: "forks" },
});
