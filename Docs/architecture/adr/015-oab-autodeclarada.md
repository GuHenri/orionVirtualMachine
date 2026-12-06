# ADR 015 — OAB autodeclarada: ativação automática com permissões restritas

## Status

Substituído como regra geral pelo ADR 017 (o perfil restrito só vale quando a inscrição já foi verificada para outra identidade). Implementado em 2026-11-23 (aditivo). Reverte em parte o ADR 014 (a conta nova deixa de ficar sem capabilities até a verificação manual) e
mantém todo o resto dele (identidade global, sessões revogáveis, verificação independente, trilha de auditoria).

## Contexto

Exigir aprovação manual de um administrador para toda conta nova trava o início do uso. O produto quer: cadastro (e-mail, OAB, UF, senha) ->
nome associado à OAB -> declaração de titularidade -> confirmação do e-mail -> conta ativa -> descoberta de publicações e processos públicos.
A declaração e o e-mail confirmado continuam sem provar que a pessoa é a titular da inscrição.

## Decisão

1. **Duas garantias distintas.** *OAB autodeclarada* (e-mail confirmado + declaração) e *identidade profissional verificada* (revisão independente
   com evidência, política em código, dois revisores). A segunda continua existindo, intacta e prioritária.
2. **Ativação automática, sem humano.** Ao confirmar o e-mail, a transação `auth_email_verify` move o membership de `onboarding_pending`
   (zero capabilities) para `declared_lawyer`. O mesmo vale quando a caixa é provada na recuperação de senha. Fica na trilha
   (`SELF_DECLARED_ACTIVATED`, origem `self_signup`, `provesOwnership=false`).
3. **Perfil restrito.** `declared_lawyer` tem só `client:read` e `deadline:create` (ver prazos/sugestões e simular). A lista
   `RESTRICTED_FOR_DECLARED` (contratos) nomeia o que ela nunca recebe: confirmar prazo, gerir representação, administrar, auditoria etc.
   Teste de contrato e teste de banco garantem a paridade e a disjunção.
4. **Rotas sem capability própria exigem identidade verificada.** O laboratório de consultas por OAB não tem capability; passou a usar
   `resolvePrincipal({ requireVerified: true })`.
5. **Descoberta.** O módulo `deadlines-automation` não foi tocado. Um endpoint de onboarding (`POST /v1/auth/onboarding/descoberta`) chama o
   `start` existente para quem tem OAB ativa (autodeclarada ou verificada), com `automatico: true` idempotente, flags do módulo, CSRF, limite
   de uso e uma execução ativa. Como a confirmação do e-mail é por token (sem sessão), a busca inicia na primeira visita autenticada.
6. **Duplicidade.** Várias contas podem declarar a mesma inscrição; o revisor vê a contagem. Aprovar uma verificação **revoga** as demais
   declarações abertas da mesma inscrição (rebaixa a conta, anula a cifra, desativa o advogado monitorado delas), com trilha e auditoria.
   Rejeitar rebaixa a conta e desativa o advogado monitorado criado pela descoberta.
7. **Estados** (`auth_state_of_identity`): `EMAIL_UNVERIFIED`, `ACTIVE_DECLARED`, `ACTIVE`, `IDENTITY_REJECTED`.

## Consequências

- A pessoa começa a usar logo após confirmar o e-mail; confirmar prazos e gerir representação seguem exigindo identidade verificada.
- **Risco residual aceito:** quem declara a OAB de outro advogado enxerga os dados PÚBLICOS do DJEN dessa OAB (a descoberta mostra o que o módulo já
  mostra, com selo "não verificada"). Mitigações: selo, limites de uso, auditoria, laboratório fechado, sinalização de duplicidade e prevalência da
  verificação manual. Sigilo continua sob o tratamento atual do módulo (desconhecido vai para conferência humana).
- Dados descobertos numa conta rejeitada/revogada permanecem no espaço individual dela, inacessíveis (sem capabilities, RLS); a política de
  retenção e eliminação é pendência junto com a da cifra da OAB.
- Pendente: revisão jurídica da Política de Privacidade e da base legal do tratamento para a conta autodeclarada.
