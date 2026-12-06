# ADR 014 — Identidade global, cadastro com OAB e verificação independente da titularidade

## Status

Revisto pelos ADRs 015 e 017 (o ADR 017 libera o perfil completo ao confirmar o nome da OAB e o e-mail). Antes: parcialmente revisto pelo ADR 015 (OAB autodeclarada): a conta nova deixa de ficar sem capabilities até a verificação manual; a verificação independente continua valendo para operações que exigem representação comprovada.

Implementado em 2026-11-22 (aditivo). Pendências: revisão jurídica da Política de Privacidade (base legal), política de retenção
da cifra da OAB, adaptadores automáticos de evidência (CNA oficial, ICP-Brasil) e provedor de e-mail de produção.

## Contexto

O login exigia o `tenantSlug`, a sessão era um JWT sem revogação, não havia cadastro, confirmação de e-mail, recuperação de senha
nem identidade profissional verificada, e as páginas internas só dependiam de a API responder 401. A descoberta automática por OAB
já existe (`deadlines-automation`) e não pode ser recriada nem alterada.

## Decisão

1. **Três conceitos separados**: inscrição encontrada em fonte (referência), e-mail confirmado e titularidade verificada. A
   declaração do usuário não prova a terceira (`proves_ownership=false`, por CHECK).
2. **Identidade global** (`identities`) sobre `users` por tenant. Contas antigas continuam funcionando e migram na primeira
   autenticação por e-mail e senha (ou na recuperação de senha). Escolha de escritório só depois de autenticar.
3. **Sessões revogáveis** com `jti`. Sessão sem tenant só escolhe o escritório. Tokens antigos valem até expirar (8h).
4. **Conta nova sem capabilities**; liberação só após verificação independente. `resolvePrincipal` aplica isso a todos os controllers.
5. **Fonte da OAB**: não há API pública do CNA; nada de raspagem. O DJEN dá só um nome de referência (desligado por padrão).
6. **Verificação administrativa**: revisores de plataforma, evidência registrada, política em código puro, dois revisores distintos
   por padrão, trilha append-only e auditoria no tenant. A promoção a `solo_lawyer` só ocorre na aprovação.
7. **Web**: negação por padrão, `returnTo` seguro, páginas conferem a sessão no servidor, BFF com lista fechada de ações.

## Consequências

- Enquanto não houver verificação independente automática, a descoberta de cadastros novos depende de revisão humana: é proposital
  (evita que alguém cadastre a OAB de outro advogado e veja os processos dele).
- O HMAC global usa o mesmo chaveiro (`ADVOCATE_ID_KEYRING`); sem ele o cadastro fica indisponível (falha fechada).
- O limitador de tentativas é em memória por instância; o bloqueio progressivo de login é durável no banco.
