import type { AnalysisInput } from "@juridico-ia/contracts";
import { buildSourceIndex, sourceKey } from "@juridico-ia/domain";
import { ModelGatewayError, type ModelAnalysisResponse, type ProcessAnalysisModelPort } from "./model-gateway.port";
import { PROMPT_VERSION } from "./prompt";

/**
 * Adaptador determinístico para testes: sem rede, sem chave, sem aleatoriedade. `calls` permite provar (spy) que o
 * provedor NÃO foi chamado (ex.: Segredo de Justiça). `mode` simula respostas hostis/defeituosas do modelo.
 */
export type FakeMode = "ok" | "invented-citation" | "forged-status" | "invalid-json" | "rate-limited" | "timeout" | "unavailable";

const DEADLINE_RE = /prazo\s+de\s+(\d{1,3})\s*\(?[^)\d]{0,20}\)?\s*dias/i;

export class DeterministicFakeModelAdapter implements ProcessAnalysisModelPort {
  calls = 0;

  constructor(private readonly mode: FakeMode = "ok") {}

  async analyze(input: AnalysisInput): Promise<ModelAnalysisResponse> {
    this.calls += 1;
    if (this.mode === "rate-limited") throw new ModelGatewayError("MODEL_RATE_LIMITED", "MODEL_RATE_LIMITED", 429);
    if (this.mode === "timeout") throw new ModelGatewayError("MODEL_TIMEOUT");
    if (this.mode === "unavailable") throw new ModelGatewayError("MODEL_UNAVAILABLE", "MODEL_UNAVAILABLE", 503);
    if (this.mode === "invalid-json") throw new ModelGatewayError("MODEL_INVALID_OUTPUT");
    return { raw: this.build(input), modelId: "fake-deterministic", promptVersion: PROMPT_VERSION };
  }

  private build(input: AnalysisInput): unknown {
    const index = buildSourceIndex(input);
    const cite = (source: "djen" | "datajud" | "jurisprudencia", refId: string) => {
      const entry = index.get(sourceKey(source, refId));
      return { source, refId, ...(entry ? { date: entry.date, sha256: entry.sha256 } : {}) };
    };
    const pub = input.publications.find((p) => p.text && p.text.trim());
    const mov = input.movements.find((m) => m.description && m.description.trim());
    const dec = input.decisions.find((d) => d.summary && d.summary.trim());
    const first = pub ? cite("djen", pub.publicationRef) : mov ? cite("datajud", mov.refId) : dec ? cite("jurisprudencia", dec.refId) : null;
    const citations = first ? [first] : [];

    const match = pub?.text ? DEADLINE_RE.exec(pub.text) : null;
    const deadline = match ? { quantity: Number(match[1]), unit: "DIAS", dayKind: "NAO_INFORMADO", status: "VERIFICATION_REQUIRED" } : null;
    const pubCite = pub ? [cite("djen", pub.publicationRef)] : [];

    const out = {
      processSummary: {
        overview: `Análise preliminar de ${citations.length} fonte(s) do processo.`,
        stage: { value: "INDETERMINADA", rationale: "Fase não determinada pelo adaptador de teste.", citations: [] },
        currentSituation: "Aguarda revisão humana.",
        keyEvents: mov ? [{ date: mov.date, description: "Movimentação registrada", citations: [cite("datajud", mov.refId)] }] : [],
        citations,
      },
      assistedSuggestions: {
        nextActions: first ? [{ priority: deadline ? "ALTA" : "MEDIA", description: "Conferir a publicação", rationale: "Sugestão de teste", citations }] : [],
        obligations: pub ? [{ type: "MANIFESTAR", description: "Verificar necessidade de manifestação", addresseePole: "INDETERMINADO", applicability: "NOT_VERIFIED", deadline, citations: pubCite }] : [],
        risks: [],
        triage: { status: "EM_ANALISE", priority: deadline ? "ALTA" : "MEDIA", impact: "NAO_AVALIADO", confidence: 0.5, rationale: "Triagem sugerida para revisão humana", citations: citations.length ? citations : [{ source: "djen", refId: "SEM-FONTE" }] },
      },
      warnings: [],
      reviewReasons: [],
    };
    if (this.mode === "invented-citation") {
      // Citação inventada nas DUAS seções: o artefato inteiro precisa cair para SOURCE_INCOMPLETE.
      const invented = [{ source: "djen", refId: "REF-INVENTADA-999" }];
      return { ...out, processSummary: { ...out.processSummary, citations: invented }, assistedSuggestions: { ...out.assistedSuggestions, triage: { ...out.assistedSuggestions.triage, citations: invented } } };
    }
    if (this.mode === "forged-status") return { ...out, status: "PUBLISHED" };
    return out;
  }
}
