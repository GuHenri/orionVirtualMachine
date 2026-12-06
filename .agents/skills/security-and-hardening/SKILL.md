---
name: security-and-hardening
description: >-
  Audita e blinda código contra OWASP Top 10, vazamento multi-tenant RLS, falhas de LGPD, Prompt Injection (OWASP LLM) e exposição de segredos.
  USE ao implementar auth, RBAC, RLS, queries pg, upload/export, endpoints BFF, pipelines de IA jurídica ou revisar riscos de segurança.
  NÃO USE para ajustes puramente visuais de CSS/layout sem entrada de usuário, dados sensíveis ou efeitos colaterais.
---

# Security, Hardening, LGPD & IA Jurídica

Trate toda entrada externa (HTTP, formulários, retornos do TJDFT/DJEN/DataJud e respostas de LLM) como hostil, e toda checagem de autorização e isolamento como obrigatória.

## 1. Threat Model Rápido (STRIDE) & Limites
Antes de implementar superfície exposta, mapeie **fronteiras de confiança**, **ativos** (credenciais OAB/PJe, certificados A1/A3, autos sob sigilo, tokens) e passe o filtro **STRIDE**.
- **Peça aprovação explícita antes de:** alterar auth (`jid`/`jcsrf`), ampliar capabilities/RBAC, armazenar novas categorias de PII, abrir CORS ou conectar provedor externo de IA fora do gateway.
- **Nunca faça:** commitar segredos (`secret-scan`), logar PII/conteúdo privilegiado, confiar em validação client-side, mascarar `403` como lista vazia ou retornar stack traces.

## 2. Controles Obrigatórios no Orion Jurídico
- **Multi-Tenancy & RLS (`EAP 1.5.2`):** `tenant_id` vem sempre da sessão; aplique `SET LOCAL app.tenant_id` na transação com `RLS` + `FORCE RLS` e SQL 100% parametrizado via `pg`.
- **Auditoria Imutável (`EAP 1.5.8`):** Mutações críticas gravam `audit_events` com ator, `correlationId` e origem, sem permissão de `UPDATE`/`DELETE` para a role `juridico_app`.
- **Segredo de Justiça (`RF09`) & Tomada de Ciência (`RF06`):** Bloqueie exibição integral sem habilitação validada e exija confirmação humana explícita antes de deflagrar ciência formal.
- **IA & Prompt Injection (`OWASP LLM01/LLM05` / `EAP 1.5.7`):** Isole textos de decisões judiciais com delimitadores estruturais, valide respostas de LLM contra schema tipado antes de persistir/renderizar e exija aprovação humana antes de publicar `AIArtifact`.
- **Dependências & Supply Chain:** Execute auditoria sobre o lockfile (`npm run audit:deps`) e nunca deixe segredos ou strings de conexão em `.env` fora do `.gitignore`.

## 3. Padrões Concretos de Implementação
Para receitas específicas de validação, SSRF, headers, uploads e hardening de LLM, leia apenas a seção necessária em:
- [references/hardening-patterns.md](references/hardening-patterns.md)
