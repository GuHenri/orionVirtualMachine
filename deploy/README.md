# Hospedagem e deploy

## Onde cada parte está (situação em 06/12/2026)

| Parte | Onde | Endereço | Situação |
| --- | --- | --- | --- |
| Landing page (divulgação, HTML estático, com os vídeos [promocional](https://youtu.be/zgTpyBchl1U) e de [instrução de uso](https://youtu.be/kYhO15tNZ9I)) | Render, *Static Site* | <https://orion-juridico.onrender.com> | **No ar** |
| Frontend do sistema (`apps/web`, Next.js) | Contêiner de demonstração | definido pelo Render na criação | Imagem pronta; falta criar o serviço |
| Backend (`apps/api` + `apps/worker`) | Mesmo contêiner | não exposto: só a web fala com a API | Imagem pronta; falta criar o serviço |
| Banco (PostgreSQL 16 + pgvector) | Mesmo contêiner, **descartável** | não exposto | Recriado a cada início, só com dados sintéticos |
| Dashboard de negócio | Looker Studio | link no [`README.md`](../README.md) | **No ar**, com dados reais ([`Docs/DASHBOARD.md`](../Docs/DASHBOARD.md)) |
| Aplicativo Android | `mobile/android`; testado em emulador no GitHub Actions | sem loja | Publicação na Play Console pendente (issue #36). A área Sistema do app precisa de um endereço HTTPS do Orion (ver abaixo) |

A landing page e o sistema são o mesmo produto: a primeira apresenta, o segundo é o software.

## Por que Render e não Vercel

A Vercel executa funções de curta duração. O Orion precisa de três processos permanentes (web, API e *worker*) e de um
PostgreSQL. Na Vercel caberia só a interface, e ainda seria preciso hospedar API, *worker* e banco em outro serviço.
No Render tudo roda em um contêiner, no plano gratuito.

**Limitação medida:** a API pública do DJEN respondeu a partir do Brasil e recusou (HTTP 403) um acesso feito de um
servidor nos EUA. O Render não tem região no Brasil; por isso a demonstração hospedada usa apenas dados sintéticos e a
coleta real roda a partir de uma máquina no Brasil.

## Deploy automático a partir da `main`

O workflow [`demo-smoke`](../.github/workflows/demo-smoke.yml), a cada mudança na `main`:

1. constrói a imagem (`deploy/Dockerfile`);
2. sobe o contêiner com limite de 512 MB, faz login e abre as telas principais;
3. se tudo passar, publica `ghcr.io/campusceub/orion-juridico-demo` (`latest` e o SHA do commit);
4. chama o *Deploy Hook* do Render, quando o segredo `RENDER_DEPLOY_HOOK_URL` estiver cadastrado.

### Configuração única (feita por um integrante; os valores são segredos e não entram no repositório)

1. GitHub → *Settings → Developer settings → Personal access tokens (classic)*: criar um token só com `read:packages`.
2. Render → **New → Web Service → Existing Image**: `ghcr.io/campusceub/orion-juridico-demo:latest`; em *Credential*,
   informar o usuário do GitHub e o token do passo 1. Nome `orion-juridico-demo`, plano **Free**.
3. Em *Environment*, criar `DEMO_PASSWORD` (mínimo 12 caracteres) e `SESSION_SECRET` (32 ou mais caracteres
   aleatórios). *Health Check Path*: `/login`.
4. Em *Settings → Deploy Hook*, copiar o endereço.
5. Repositório no GitHub → *Settings → Secrets and variables → Actions → New repository secret*:
   `RENDER_DEPLOY_HOOK_URL` com o endereço copiado.

A partir daí, todo merge na `main` que passar no teste de fumaça atualiza o ambiente.

**Landing page:** a fonte é a pasta [`landing/`](../landing/) deste repositório. O *Static Site* do Render publica o
repositório espelho `igorr0cha/orion-juridico-landing` (branch `main`, raiz, sem build). Para atualizar: copiar o conteúdo
de `landing/` (`index.html`, `img/`, `fonts/`) para o espelho, dar push e, no Render, **Manual Deploy → Deploy latest
commit** (o *auto-deploy* está desligado). Última publicação: 06/12/2026, commit `724977c` do espelho.

**Alternativa** (se um administrador da organização instalar o aplicativo do Render no GitHub): **New → Blueprint** com
o `render.yaml` da raiz, sem token nem *Deploy Hook*.

## Testes sem hospedagem: `npm run tunel`

Enquanto o serviço do sistema não existe no Render, `npm run tunel` (na raiz) roda o sistema neste computador e abre um
endereço HTTPS temporário com o Cloudflare Tunnel (`cloudflared`), por exemplo para testar o app Android
(`ORION_WEB_URL`). O banco fica em `.tunel-data/`, não há conta de teste e o endereço muda a cada início. É só para testes
com poucas pessoas, não é o ambiente de demonstração nem produção. Detalhes e opções:
[`mobile/android/README.md`](../mobile/android/README.md#sem-hospedagem-túnel-para-testes).

## Acesso à demonstração

- E-mail: `lawyer.alpha@example.test`
- Senha: o valor de `DEMO_PASSWORD` (não versionar nem publicar).

**Somente dados sintéticos.** O banco é recriado a cada início. IA, coleta processual e automação de prazos ficam
desligadas; o Mission Control e o Explorador mostram publicações fictícias geradas por
`scripts/dev/demo-evidencias.mjs` (para isso o laboratório de integrações fica ligado, só para quem entrou com a senha). No plano gratuito o serviço hiberna sem uso; abra o endereço alguns minutos antes de
uma apresentação.
