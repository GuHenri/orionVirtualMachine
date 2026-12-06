# Governança de IA

Nenhum módulo chama provedor diretamente. Única exceção: o Model Gateway da Análise Processual
(`apps/api/src/modules/ai-analysis/gateway`, ADR 013), **desligado por padrão** (`AI_ANALYSIS_ENABLED`) e restrito a
processos que não estejam sob Segredo de Justiça (RF09).

Proibido: treino com dados de cliente, telemetria de prompt, persistir ou logar teor, prompt, resposta bruta ou chave de API.
Chamadas externas só pelo gateway; testes nunca usam rede nem chave real.

Estados de `AIArtifact` em `packages/domain`. Publicação exige humano.
