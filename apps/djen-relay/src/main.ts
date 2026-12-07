import { loadRelayConfig } from "./config";
import { createRelay } from "./relay";

const cfg = loadRelayConfig();
createRelay(cfg).listen(cfg.port, cfg.host, () => {
  // Sem corpos nem parâmetros nos logs: contêm dados pessoais de terceiros.
  console.log(`[djen-relay] ouvindo em ${cfg.host}:${cfg.port} | fonte: ${cfg.upstream.toUpperCase()}${cfg.upstream === "mock" ? " (dados sintéticos)" : ""}`);
});
