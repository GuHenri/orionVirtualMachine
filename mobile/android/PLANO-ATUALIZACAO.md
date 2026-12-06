# Plano de atualização do app Android

- **Data:** 2026-12-05
- **Status:** fases 1 a 4 implementadas e verificadas em emulador (ver [`Docs/TESTES.md`](../../Docs/TESTES.md)); fase 5 (publicação) pendente
- **Decisões:** arquitetura híbrida; dois logins (Google só nos lembretes, conta Orion no Sistema), sem mudar o RF019
- **Pendências:** hospedar o sistema com HTTPS; teste em aparelho físico e do login Google; publicação no Play Console
- **Diferenças do planejado:** fontes em `assets/fonts` (não em `res/font`); toque mínimo de 44 px no site; compilado com JDK 21
- As seções 1, 2 e 7 abaixo descrevem a situação anterior à implementação
- **Meta:** o app oferecer o que o site oferece hoje, com as mesmas cores e o mesmo desenho.

## 1. Situação atual

| Aspecto | App (0.2.0, versionCode 2) | Site |
| :-- | :-- | :-- |
| Telas | Entrar (Google), Início, Novo/Editar lembrete, Sobre | Mission Control, Prazos, Decisões, Notificações, Pesquisa, Laboratório, Explorador, cadastro e login, onboarding, verificação (admin), termos e privacidade |
| Dados | só no aparelho | API do Orion |
| Login | Google (apenas nome e e-mail) | conta Orion (e-mail e senha, cookie de sessão) |
| Cores | tema antigo: `#1B2430`, `#9A4D14`, papel `#F4EFE6` | tema `navy`: `#25345A`, `#3F5FC4`, fundo `#FAF8F5` |
| Fontes | do sistema | Inter e Plus Jakarta Sans |
| Código | 2 classes Java, sem dependências | - |

## 2. Bloqueio: o sistema ainda não está hospedado

Só a landing page está no ar. `deploy/README.md` e `README.md` registram o serviço do sistema como não criado.
Um app instalado no celular precisa de um endereço HTTPS público.

| Ambiente | Serve para | Limites |
| :-- | :-- | :-- |
| Local (emulador em `http://10.0.2.2:3000`, só no APK de debug) | desenvolver e testar | não serve para distribuir |
| Demonstração no Render (imagem já pronta) | entrega, avaliação, Play Console em teste | dados sintéticos, banco recriado a cada início, plano gratuito; DJEN recusou acesso de servidor nos EUA |
| Hospedagem no Brasil com banco persistente | uso real | custo, operação e obrigações de LGPD |

"Tudo funcional como no site" vale para o que estiver ligado no ambiente escolhido. Prazos, laboratório, análise com IA
(Gemini) e monitoramento dependem de variáveis e chaves do servidor.

## 3. Arquitetura recomendada: híbrida

| Opção | Prós | Contras |
| :-- | :-- | :-- |
| **A. Híbrida (recomendada):** `WebView` do sistema do Android para o site, mais os lembretes nativos | paridade imediata e permanente; uma só regra de negócio; sem dependências; preserva RF019/RF020 | exige internet; o site precisa ficar bom em tela de celular |
| B. Telas nativas consumindo a API | experiência mais nativa, possível uso offline | reescrever todas as telas e o login; duas interfaces para manter |
| C. Trusted Web Activity | usa o Chrome; pouco código | adiciona dependência e verificação de domínio; lembretes nativos ficam mais difíceis |

### Desenho do app

- Barra inferior com duas áreas: **Sistema** (site) e **Lembretes** (nativo, como hoje).
- A navegação entre as telas do sistema continua sendo a do próprio site.
- Login do Orion na área Sistema. Login Google continua só nos Lembretes, como pede o RF019.
- Endereço do sistema definido na compilação (`ORION_WEB_URL`), nunca fixo no código.

## 4. Fases

### Fase 0: preparação

1. Commitar a limpeza do repositório que está pendente na `main`.
2. Abrir a Issue e a branch `feature/<issue>-app-android-paridade`.
3. Decidir e publicar o ambiente (seção 2).
4. Conferir SDK em `%USERPROFILE%\android-sdk` e usar JDK 17 (a máquina tem Java 21).

### Fase 1: site em tela de celular (`apps/web`)

- Auditar todas as telas em 360×800 e 412×915.
- O CSS já tem pontos de quebra em 1100 e 820 px; abaixo de 820 px o menu lateral vira faixa horizontal rolável.
- Ajustar menu, tabelas, calendários, painéis laterais e área de toque (mínimo 48 px).
- Regra para não quebrar o desktop: mudanças apenas dentro de `@media (max-width: 600px)`, com capturas antes e depois em 1366×768 e 1920×1080.
- Aceite: nenhuma rolagem horizontal da página e todas as ações alcançáveis em 360 px.

### Fase 2: casca do app

- `WebView` com cookies, JavaScript e armazenamento local.
- Botão voltar do Android percorre o histórico.
- Telas de carregando, sem conexão e servidor iniciando, com "tentar de novo".
- Links externos (DJEN, tribunal) abrem no navegador.
- Sessão preservada ao girar a tela e ao reabrir.

Segurança, obrigatória nesta fase:

- somente HTTPS no release; texto claro liberado apenas no debug para `10.0.2.2`;
- navegação restrita ao domínio do Orion;
- nunca ignorar erro de certificado;
- sem ponte JavaScript (`addJavascriptInterface`), sem acesso a arquivos, sem depuração no release;
- "Sair" limpa cookies e armazenamento.

### Fase 3: identidade visual

- Cores copiadas de `packages/design-system` (tema `navy` e severidade crítico/atenção) para `res/values/colors.xml`.
- Inter e Plus Jakarta Sans em `res/font` (arquivos TTF, com a licença OFL; o Android não lê o WOFF2 do site).
- Refazer os Lembretes com o mesmo padrão de cartões, indicadores e etiquetas do Mission Control.
- Novo ícone, tela de abertura e barras do sistema nas cores novas.
- Cor nunca é o único sinal de urgência.

### Fase 4: testes

| Verificação | Como |
| :-- | :-- |
| ORION-56 a 59 (lembretes) | ajustar `casos-manuais.sh` para a nova navegação, sem afrouxar as verificações |
| Dados antigos | instalar o 0.3.0 por cima do 0.2.0 e confirmar que os lembretes permanecem |
| Sistema no app | casos novos: abrir, entrar, abrir cada tela, voltar, sair, sem conexão, link externo |
| Segurança | domínio externo bloqueado; HTTP recusado no release |
| Site | portões do monorepo e capturas de desktop sem diferença |
| Aparelho real | pelo menos um celular, além do emulador API 34 |

### Fase 5: publicação (issue #36)

- versionCode 3, versionName 0.3.0.
- AAB assinado por quem guarda o keystore (`build-release-aab.ps1`).
- Play Console: atualizar Segurança dos dados (o app passa a enviar dados ao servidor), política de privacidade, capturas e conta de teste para a revisão.
- Atualizar o texto "Sobre", `mobile/android/README.md`, `Docs/REQUISITOS.md`, `Docs/TESTES.md` e o manifesto: hoje todos afirmam que nenhum dado de processo sai do aparelho.

## 5. Ordem e dependências

```text
Fase 0 ─┬─> Fase 1 (site no celular) ─┐
        └─> Fase 2 (casca) ──> Fase 3 ┴─> Fase 4 ──> Fase 5
```

Fases 1 e 2 podem ser feitas em paralelo. A fase 1 é a de maior esforço.

## 6. Fora deste plano

- Notificações push (RF014): exigem Firebase, dependência nova e envio pelo servidor. A central de notificações do site fica disponível dentro do app.
- Triagem móvel própria (RF015) e uso offline do sistema.
- Abrir e-mails de confirmação direto no app (App Links): por ora abrem no navegador.
- iOS.

## 7. Decisões pendentes

1. Arquitetura: híbrida, como recomendado?
2. Ambiente: demonstração com dados sintéticos ou hospedagem no Brasil com dados reais?
3. Lembretes: manter locais com login Google (recomendado) ou unificar com a conta Orion, o que muda o RF019 e exige API nova?
