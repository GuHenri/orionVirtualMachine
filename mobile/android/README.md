# Orion Jurídico — app Android

App Android híbrido (0.3.4), com duas áreas na barra inferior:

| Área | O que é | Login | Onde ficam os dados |
| :-- | :-- | :-- | :-- |
| **Sistema** | o próprio site do Orion dentro do app (`SistemaWeb.java`): mesmas telas, permissões e regras do servidor | conta Orion (e-mail e senha) | servidor do Orion; cookies e cache no aparelho |
| **Lembretes** | telas nativas: Início (resumo Vencidos / Próx. 7 dias / Total), Novo/Editar lembrete e Sobre (RF019/RF020) | Google (nome e e-mail) | somente no aparelho |

"Sair" (em Lembretes > Sobre) encerra a sessão Google e apaga cookies, armazenamento e cache da área Sistema.

**Limites:** os lembretes são informados pelo usuário; eles **não** calculam prazos. O que a área Sistema oferece depende do que estiver ligado no servidor. Notificações push e triagem móvel nativa continuam pós-MVP (RF014/RF015); não há modo offline do sistema.

- Plano e situação da atualização (fases 1 a 4 feitas; publicação pendente): [`PLANO-ATUALIZACAO.md`](PLANO-ATUALIZACAO.md). Verificações em emulador: [`Docs/TESTES.md`](../../Docs/TESTES.md#aplicativo-android-rf019-e-rf020).
- Pacote (applicationId): `orion.juridico` · código-fonte em `br.ceub.orionjuridico` (namespace) · minSdk 26 · targetSdk 36 · Java 17 · sem dependências externas.
- Cores copiadas do tema `navy` de `packages/design-system` (`Tema.java`, `res/values/colors.xml`); fontes Inter e Plus Jakarta Sans em `app/src/main/assets/fonts` (licença OFL ao lado).

## Endereço do sistema (`ORION_WEB_URL`)
Definido na compilação, nunca fixo no código:

```
set ORION_WEB_URL=https://<endereço do Orion>
```
Sem a variável, a área Sistema mostra "Sistema não configurado" e o app abre nos Lembretes. O release aceita somente HTTPS.

Para testar no emulador contra o site local, use o APK de debug com `ORION_WEB_URL=http://10.0.2.2:3000` (HTTP é liberado apenas no debug e apenas para a própria máquina de desenvolvimento).

### Sem hospedagem: túnel para testes
`npm run tunel` (na raiz) compila o site, sobe API, worker e um banco permanente em `.tunel-data/` neste computador e abre um endereço HTTPS temporário com o [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/). Não há conta de teste, `.env.local` não é carregado e o link de confirmação de cadastro aparece no terminal. O endereço muda a cada início, e cada mudança exige um novo AAB; Ctrl+C encerra. Laboratório, análise com IA e busca automática ficam desligados, a menos que se use `npm run tunel -- --completo`, que liga tudo com as chaves do `.env.local` e faz consultas reais (o laboratório usa uma pasta vazia, nunca `evidencias/`). `--url=https://…` reaproveita um `cloudflared` já aberto. Serve para testes, não para uso real.

Proteções da WebView: só o domínio do Orion abre dentro do app (`Enderecos.java`), os demais links vão para o navegador, certificado inválido interrompe a conexão, sem ponte JavaScript, sem acesso a arquivos do aparelho e sem depuração no release.

## Build
Requer JDK 17 e Android SDK (plataforma 36 e build-tools 36.0.0).

```
set ANDROID_HOME=<caminho do SDK>
gradlew.bat bundleRelease     # gera app/build/outputs/bundle/release/app-release.aab
gradlew.bat assembleRelease   # gera o .apk
```

## Assinatura (nunca commitar segredos)
O keystore e as senhas ficam **fora do repositório**, em variáveis de ambiente lidas por `app/build.gradle.kts`:
`ORION_KEYSTORE`, `ORION_KEYSTORE_PASSWORD`, `ORION_KEY_ALIAS`, `ORION_KEY_PASSWORD`.
Sem elas, o build de release sai sem assinatura.

## Login com Google (sem dependências)
OAuth 2.0 Authorization Code + PKCE via navegador (`GoogleAuth.java`). No Google Cloud Console crie um **OAuth client ID do tipo Android** (pacote `orion.juridico` + SHA-1 do certificado de upload e, depois, o de assinatura do Play App Signing) e compile com:

```
set ORION_GOOGLE_CLIENT_ID=<id>.apps.googleusercontent.com
```
Sem a variável o botão de login fica indisponível. Declare no Play Console (Segurança dos dados) a coleta de nome/e-mail **e os dados tratados pela área Sistema** (conta Orion e dados processuais enviados ao servidor), informe a URL da política de privacidade e forneça uma conta de teste para a revisão.

## Publicação
`build-release-aab.ps1 -WebUrl https://<endereço do Orion>` (ou a variável `ORION_WEB_URL`) gera o AAB assinado; o script recusa endereço sem HTTPS. Com `-SemSistema` o AAB sai só com os lembretes.
