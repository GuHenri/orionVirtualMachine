---
trigger: always_on
description: Diretrizes inegociáveis de segurança, isolamento multi-tenant RLS, LGPD, proteção contra Prompt Injection e trava de Tomada de Ciência.
---

# Regras de Segurança, LGPD e IA Jurídica Responsável

## 1. Zero Segredos e Redação (`Redact First`)
- Nunca versione ou exiba em logs/prompts: credenciais OAB/PJe, certificados A1/A3, chaves de API (Claude/Gemini), DSNs com senha ou arquivos `.env`.
- Em diagnósticos, substitua dados sensíveis por `<REDACTED>`. Toda alteração deve passar no `npm run secret-scan` (`scripts/secret-scan.cjs`).

## 2. Isolamento Multi-Tenant e Controle de Acesso (EAP 1.5.2 / 1.5.8)
- **PostgreSQL RLS:** `tenant_id` vem exclusivamente da sessão autenticada (`SET LOCAL app.tenant_id` na transação), nunca do body ou query string.
- **Autenticação & Autorização:** AuthN via JWT em cookie HttpOnly `jid` + CSRF duplo `jcsrf`; AuthZ por capabilities do perfil ativo; erro `403` nunca deve ser mascarado como lista vazia.
- **SQL Parametrizado:** Use exclusivamente queries parametrizadas via `pg` (sem concatenação de strings e sem TypeORM).
- **Auditoria Imutável (`RNF06`):** Mutações críticas registram `audit_events` (quem, quando, o quê, correlationId, origem humana vs. IA) sem `UPDATE`/`DELETE` na role de runtime `juridico_app` e sem gravar segredos ou íntegra privilegiada.

## 3. Guardrails Jurídicos e Segurança em LLM (OWASP LLM01 / LLM05)
- **Tomada de Ciência (`RF06`):** Proibido automatizar tomada de ciência formal no PJe sem confirmação humana explícita e alerta de deflagração antecipada de prazo.
- **Segredo de Justiça (`RF09`):** Processos sigilosos restringem o processamento aos metadados públicos da **Publicação Judicial** até validação de habilitação.
- **Decisão e Publicação Humana (`EAP 1.5.6` / `AIArtifact`):** IA não confirma prazo fatal, não limpa conflito de interesses e não publica `Minuta de Petição` sem aprovação humana auditada.
- **Prompt Injection Indireto:** Trate teores do DJDFT/PJe/DataJud e respostas de LLM como input hostil; isole textos externos com delimitadores estruturais e valide saídas contra schemas tipados na borda.
