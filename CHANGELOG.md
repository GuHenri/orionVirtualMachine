# Histórico de mudanças

Registro das mudanças relevantes por marco, da mais recente para a mais antiga. Reconstruído a partir do histórico do Git e das pull requests; o detalhe de cada mudança está no commit e nas [issues](https://github.com/CAMPUSCEUB/orionJuridico/issues). Os termos seguem o [GLOSSARY.md](GLOSSARY.md).

## Entrega final (02/12 a 06/12/2026)

- **Aplicativo Android 0.3.4:** o app passa a abrir o sistema web (área **Sistema**, `WebView` em `SistemaWeb.java`, conta Orion) ao lado dos **Lembretes** nativos (RF019/RF020), com o tema do site (cores `navy`, fontes Inter e Plus Jakarta Sans). Os lembretes continuam sem calcular prazos. O endereço do sistema é definido na compilação (`ORION_WEB_URL`). Publicação na Play Console pendente.
- **`npm run tunel`:** sobe o sistema neste computador com endereço HTTPS temporário (Cloudflare Tunnel), para testar o app e o cadastro sem hospedagem. Apenas para testes.
- **Site no celular:** ajuste de layout em telas pequenas e redirecionamento pelo host público.
- **Documentação:** `REQUISITOS.md` e `ARQUITETURA.md` na raiz do repositório; links dos dois vídeos (promocional e de instrução de uso) no README; `Docs/TESTES.md` e `mobile/android/README.md` atualizados.
- **Monitoramento e pesquisa:** monitoramento contínuo de processos em segundo plano (DJEN a cada 15 minutos, DataJud a cada 6 horas), notificações de publicação e de prazo, aba de pesquisa em processos e novo padrão visual das telas (ADR 018).
- **Ambiente de demonstração:** imagem única publicada a cada mudança na `main` (GitHub Container Registry) após teste de fumaça, com dados sintéticos; criação do serviço no Render pendente de um integrante.
- **Testes:** Test Run 3 (cenários negativos, 17/17) e Test Run 4 (app Android em emulador, 4/4); suíte automatizada com 1.020 testes aprovados no commit `ed8fcac`.
- **Entrega:** dashboard com dados reais (Looker Studio), landing page publicada em <https://orion-juridico.onrender.com>, plano de marketing e roteiros de vídeo.
- **Repositório:** limpeza e reorganização sem mudar funcionalidade; consolidação em uma única branch permanente (`main`).

## Sprints de novembro de 2026

- **Autenticação e cadastro (22/11):** identidade global, sessões revogáveis, cadastro com OAB autodeclarada, e-mail de confirmação e login (ADR 014, 015 e 017).
- **Prazos (18 a 24/11):** extração de prazos sugeridos, vínculos de polo, calendário forense do TJDFT, descoberta automática de processos pela OAB e confirmação humana do Prazo Fatal (ADR 012).
- **Análise com IA (18 a 30/11):** análise processual assistida por Gemini com revisão humana obrigatória, sigilo não verificado bloqueando a análise e cotas de consumo (ADR 013 e 016); Legal Decision Workspace.
- **Mission Control, notificações e Explorador (nov.):** prioridades do escritório, central de notificações de prazos e acervo por processo.
- **Segurança e API (nov.):** idempotência, Outbox resiliente, isolamento por `tenant_id` com RLS e CSRF.

## Sprint 00 - Planejamento

- Criação do repositório (04/08/2026).
- Definição do problema, da equipe, dos papéis e do backlog inicial.
