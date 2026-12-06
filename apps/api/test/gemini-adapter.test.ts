import { describe, expect, it } from "vitest";
import { analysisInputSchema } from "@juridico-ia/contracts";
import { GeminiConfig } from "../src/modules/ai-analysis/gateway/gemini.config";
import { GeminiModelAdapter } from "../src/modules/ai-analysis/gateway/gemini.adapter";
import { ModelGatewayError } from "../src/modules/ai-analysis/gateway/model-gateway.port";

/** Adaptador Gemini sem rede e sem banco: o `fetch` é injetado e devolve respostas sintéticas. */
/* SECRET_SCAN_ALLOW_SYNTHETIC_BEGIN */
const config = new GeminiConfig("FAKE-GEMINI-KEY-NAO-REAL-0002", "gemini-flash-lite-latest", 5_000);
/* SECRET_SCAN_ALLOW_SYNTHETIC_END */

const input = analysisInputSchema.parse({
  processNumber: "00000000000000000001",
  confidentiality: "PUBLIC",
  coverage: { djen: "ok", datajud: "ok" },
  publications: [{ publicationRef: "djen:1", availabilityDate: "2026-03-10", communicationType: "Intimação", text: "Manifeste-se no prazo de 5 dias." }],
  movements: [],
  decisions: [],
});

const respond = (payload: unknown) => async () => new Response(JSON.stringify(payload), { status: 200 });
const answer = { summary: "ok" };

describe("GeminiModelAdapter (resposta do provedor)", () => {
  it("ignora partes de raciocínio (`thought`) e monta o JSON só com as partes de resposta", async () => {
    const parts = [{ thought: true, text: "pensando {nao e json" }, { text: JSON.stringify(answer) }];
    const adapter = new GeminiModelAdapter(config, { fetchImpl: respond({ candidates: [{ finishReason: "STOP", content: { parts } }] }) });
    expect((await adapter.analyze(input)).raw).toEqual(answer);
  });

  it("só partes de raciocínio = saída inválida (falha fechada)", async () => {
    const parts = [{ thought: true, text: JSON.stringify(answer) }];
    const adapter = new GeminiModelAdapter(config, { fetchImpl: respond({ candidates: [{ finishReason: "STOP", content: { parts } }] }) });
    await expect(adapter.analyze(input)).rejects.toBeInstanceOf(ModelGatewayError);
  });

  it("grava a versão concreta informada pelo provedor; fora do formato ou acima de 80 caracteres (limite da coluna) usa o alias configurado", async () => {
    const ok = (modelVersion: unknown) =>
      new GeminiModelAdapter(config, { fetchImpl: respond({ modelVersion, candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(answer) }] } }] }) });
    expect((await ok("gemini-2.5-flash-lite-001").analyze(input)).modelId).toBe("gemini-2.5-flash-lite-001");
    expect((await ok("x".repeat(81)).analyze(input)).modelId).toBe("gemini-flash-lite-latest");
    expect((await ok("modelo com espaço").analyze(input)).modelId).toBe("gemini-flash-lite-latest");
    expect((await ok(undefined).analyze(input)).modelId).toBe("gemini-flash-lite-latest");
  });
});
