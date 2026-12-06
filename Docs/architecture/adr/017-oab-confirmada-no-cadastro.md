# ADR 017 — Nome da OAB confirmado no cadastro: conta ativa com perfil completo

## Status

Implementado em 2026-11-24 (aditivo). Substitui o perfil restrito do ADR 015 como regra geral e **reverte a proteção central do ADR 014**
(conta nova sem permissões até a verificação independente). Mantém identidade global, sessões revogáveis, trilha de auditoria e a
verificação independente como mecanismo de resolução de conflito.

## Contexto

O produto entende que o cadastro já termina quando o sistema mostra o nome associado à OAB e a pessoa confirma que é ela. Não deve
haver estado "autodeclarado" visível: a conta começa a buscar processos e prazos e opera normalmente logo depois de confirmar o e-mail.

## Decisão

1. Ao confirmar o e-mail (ou provar a caixa na recuperação de senha), a conta com declaração registrada recebe o perfil **`solo_lawyer`**
   no espaço individual (capabilities do `lawyer` + `representation:manage`), sem aprovação humana. Estado `ACTIVE`, nível `VERIFICADA`.
2. A trilha continua honesta: evento `NAME_CONFIRMED_ACTIVATED` e auditoria `oab.name_confirmed_activated` (origem `self_signup`,
   `provesOwnership=false`, `level=NOME_CONFIRMADO`). O pedido segue `PENDING_IDENTITY_VERIFICATION`, de modo que o revisor ainda pode
   verificar ou rejeitar.
3. **Exceção:** se a inscrição já foi verificada para outra identidade, a conta nova fica no perfil restrito (`declared_lawyer`,
   `ACTIVE_DECLARED`) até a revisão.
4. A verificação independente continua prevalecendo: aprovar revoga as demais declarações da mesma inscrição e rebaixa essas contas;
   rejeitar rebaixa a conta e desativa o advogado monitorado dela.
5. Contas já ativas como autodeclaradas são promovidas pela migration `20261124120000-auth-oab-confirmada` (com trilha `backfill`).

## Consequências

- **Risco aceito pelo produto:** o nome exibido vem da própria OAB digitada; confirmar o nome não prova a titularidade. Quem digita a
  OAB de outro advogado, ainda não verificada, recebe permissões completas no próprio espaço individual: confirma prazos, gere vínculos de
  representação e usa o laboratório de consultas por OAB. Mitigações restantes: e-mail confirmado, limites de uso, auditoria, sinalização
  de duplicidade ao revisor e revogação por verificação independente.
- Mais de uma conta pode ficar ativa com a mesma inscrição até que uma seja verificada.
- Pendente: revisão jurídica da Política de Privacidade e da base legal, agora com permissões completas antes de qualquer prova.
