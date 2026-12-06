# ADR 013 — Análise Processual Assistida por IA (Gemini): rascunho fundamentado, revisão humana obrigatória

## Status

Proposto (aguarda revisão jurídica e da equipe). Módulo **desligado por padrão** (`AI_ANALYSIS_ENABLED`; aprovar/publicar
exigem ainda `AI_ANALYSIS_REVIEW_ENABLED`). Não liberado para produção: ver "Bloqueios".

## Data

2026-11-18

## Contexto

A coleta (ADR 011) e os prazos determinísticos (ADR 012) existem, mas falta transformar publicações e movimentos em uma
análise estruturada (resumo, comandos, candidatos de prazo, triagem) que o advogado possa conferir (RF07, EAP 1.5.6/1.5.7).
A governança de IA (ADR 005) já fixa o ciclo do `AIArtifact` e que a IA não decide. Este ADR concretiza isso com o
provedor Google Gemini, sem relaxar nenhuma regra de segurança (OWASP LLM01/LLM05, RF09, RNF06, D-015/D-018).

## Decisão

1. **Domínio e contratos puros** (`packages/domain/src/analise`, `packages/contracts/src/analise.ts`; sem rede, banco ou
   framework): schemas estritos com `zod`; `preflight` (RF09 e fontes); `validateModelAnalysis` (citações, anti-cópia);
   ponte para o motor de prazos; guarda de transições. O modelo **não define `status`**, e `CONFIRMED` não existe no schema
   do candidato de prazo da IA.
2. **Model Gateway** (`apps/api/src/modules/ai-analysis/gateway`): porta `ProcessAnalysisModelPort` com dois adaptadores
   reais — `GeminiModelAdapter` (produção; `fetch` nativo, `AbortSignal.timeout`, `responseMimeType: application/json` +
   `responseSchema`, chave só no cabeçalho `x-goog-api-key`) e `DeterministicFakeModelAdapter` (testes). Só o `gateway/`
   conhece o endpoint e a chave (teste de arquitetura). Erros tipados: `MODEL_RATE_LIMITED` (429), `MODEL_TIMEOUT` (504),
   `MODEL_UNAVAILABLE` (503), `MODEL_NOT_CONFIGURED` (503), `MODEL_INVALID_OUTPUT` (502). Mensagens de erro são texto fixo:
   nunca corpo de resposta, URL, prompt ou chave.
3. **Defesa contra injeção indireta.** `systemInstruction` fixa (sem dado do processo) separada do turno do usuário; todo teor
   externo vai em UM bloco JSON delimitado com `<`, `>` e `&` escapados, tratado como dado hostil. A saída do modelo é
   validada na borda (schema estrito + toda citação deve existir no insumo daquela requisição, com data/hash coerentes);
   afirmação sem fonte válida rebaixa o artefato para `SOURCE_INCOMPLETE`. Cópia literal do teor é rejeitada (minimização).
   `PROMPT_VERSION` identifica o texto; mudar o prompt exige nova versão.
4. **Prazos: a IA nunca calcula data.** O modelo só informa quantidade, unidade e tipo de dia; a data sai de
   `calculateDeadline` a partir da disponibilização (D0) da publicação DJEN citada, sempre `provisional` e
   `requiresHumanConfirmation`. A análise não cria nem confirma prazo (`process_deadlines` não é tocada); confirmar segue
   exigindo `deadline:confirm` no módulo de prazos.
5. **Ciclo e papéis.** Geração: `GENERATING → DRAFT → REVIEW_REQUIRED` (sistema) ou `SOURCE_INCOMPLETE`. Decisões humanas:
   `/rejeitar` (`ai:review`, justificativa obrigatória), `/aprovar` e `/publicar` (`ai:approve`, só o `lawyer`; flag
   `AI_ANALYSIS_REVIEW_ENABLED`). Estados e transições são impostos no domínio **e** por trigger no banco.
6. **Persistência** (`process_analyses`, `process_analysis_reviews`; migration `20261118120000-analise-processual`,
   aditiva): RLS ENABLE + FORCE, sem DELETE para `juridico_app`, trilha de revisão append-only, conteúdo gerado imutável,
   `juridico_worker` sem acesso. Guarda `input_sha256`, `model_id`, `prompt_version` e o resultado **validado**; nenhuma coluna
   guarda teor, prompt, resposta bruta ou chave. Auditoria (`audit_events`) com origem `ai` na geração e `human` nas decisões.
7. **API** `/v1/analises-processuais`: sessão `jid`, CSRF `jcsrf`, tenant só da sessão (alegação divergente → 403),
   `Idempotency-Key` opcional. O corpo do POST traz o insumo (inclusive teor); ele existe só em memória e no hash.

## Decisões de detalhe (registradas em `decision-log.md`)

- **Sigilo:** `RESTRICTED` (corpo **ou** `tracked_processes`) bloqueia antes de qualquer chamada ao provedor (403
  `SEGREDO_DE_JUSTICA_BLOQUEADO`, auditado como `DENIED`). `UNKNOWN` prossegue com o aviso `SIGILO_NAO_VERIFICADO` — é o
  caso comum quando `sigilo_level` é nulo. A alegação `PUBLIC` do cliente **não** substitui evidência do banco: sem
  cadastro, vale `UNKNOWN`. Se preferir fechar também `UNKNOWN`, é uma linha em `preflight`.
**Substituído pelo ADR 016 (2026-11-26):** `UNKNOWN` agora bloqueia em falha fechada (`403 SIGILO_NAO_VERIFICADO`).
- **Falha fechada sem chave:** com a flag ligada e sem `GEMINI_API_KEY`, a API responde 503 `MODEL_NOT_CONFIGURED` e nada é
  persistido.
- **Perfis:** `ai:approve` não estava em nenhum perfil; foi concedido **somente** ao `lawyer` (catálogo, matriz e migration
  aditiva, com a ressalva de dono-com-BYPASSRLS de D-017).
- **Vocabulário novo:** prioridade `BAIXA|MEDIA|ALTA|URGENTE` e impacto `BAIXO|MEDIO|ALTO|NAO_AVALIADO` são **sugestões**
  da IA (RF10), sem equivalente prévio; `TriageStatus` reutiliza os valores canônicos do GLOSSARY.
- **Mapeamento DJEN:** `id → publicationRef`, `dataDisponibilizacao → availabilityDate` (o cliente DJEN não expõe esses nomes).

## Exceção registrada (D-042, 2026-11-30)

Por decisão explícita do responsável pelo projeto, o uso LOCAL com processos reais na camada gratuita do Gemini foi
autorizado, com ciência do risco de retenção e treino pelo provedor. As mitigações de sigilo (RF09/ADR 016), minimização,
revisão humana e auditoria seguem valendo. Os bloqueios abaixo continuam valendo para ambientes compartilhados e produção.

## Bloqueios para habilitar em produção

1. **LGPD:** enviar teor de publicação a provedor externo exige decisão documentada (base legal, contrato/DPA, localização
   do tratamento, retenção do provedor). Sem ela, manter as flags desligadas. A retenção de `result` (resumo derivado) e das
   justificativas livres segue **pendente** (mesma questão de D-018; sem DELETE e trilha append-only).
2. **Autorização por processo** inexistente (só tenant + capability), como em D-016: por isso aprovar/publicar têm flag própria.
3. **Formato da API Gemini não validado contra o serviço real.** O adaptador segue o contrato REST `generateContent` e
   foi testado com `fetch` simulado, **sem chamada real** (sem chave nem rede nos testes). Antes de habilitar, fazer uma
   chamada controlada com dados sintéticos e conferir `responseSchema`, modelo (`gemini-flash-lite-latest` é o padrão, configurável) e
   cotas; o nível gratuito pode limitar vazão e reter dados para treino — **não usar teor real nele**.
4. **Revisão humana não é opcional:** todo artefato nasce `REVIEW_REQUIRED` (ou `SOURCE_INCOMPLETE`); aplicabilidade ao
   escritório é sempre `NOT_VERIFIED`.

## Fora de escopo

Tomada de Ciência (RF06) e qualquer ação no PJe; minuta de petição; uso de teor do DJEN persistido (não há teor no banco);
pesquisa semântica/vetorial; interface web.

## Consequências

- Positivas: análise rastreável (hash do insumo, modelo, versão do prompt), sem teor em repouso, com revisão humana imposta
  em três camadas (domínio, API, banco).
- Negativas/riscos: dependência de provedor externo e de cota; a validação de citações é lexical/estrutural e não prova
  que o resumo é fiel — por isso a revisão humana é obrigatória.
