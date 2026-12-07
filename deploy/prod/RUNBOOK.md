# Produção no Azure: VM Ubuntu + DuckDNS + Caddy

Tudo roda em **uma VM** com `docker compose`: Postgres 16 (pgvector), migrations, API, worker, site e Caddy (HTTPS).
Só o Caddy abre portas (80 e 443). Endereço definitivo: **https://orionjuridico.duckdns.org**.

Ambiente-alvo: Ubuntu 24.04 x86_64, 2 vCPU, 8 GB de RAM, com Git, Docker Engine e Docker Compose já instalados.

> Validado localmente (x86_64 e arm64 emulado): build, migrations, roles, login, Caddy, backup e restauração. **Não foi
> exercitado ainda na VM real do Azure**: o primeiro `up` é o teste final, e `bash verificar.sh` diz o que falta.
> Use somente dados de teste até a cópia externa dos backups estar funcionando. IA, busca por OAB, laboratório e
> prazos ficam **desligados** (ver "Ligar funções").

## 0. Checklist do Azure (portal.azure.com), antes do primeiro deploy
| Item | Como conferir | Por quê |
| --- | --- | --- |
| **IP público estático** | VM → *Rede* → IP público → *Atribuição: Estática* | Com IP dinâmico, o IP muda ao desalocar a VM e o DuckDNS fica apontando para o vazio. |
| **Portas** | *Grupo de segurança de rede*: entrada TCP **22, 80, 443**. Nada mais (5432, 3000 e 3001 NUNCA) | O HTTPS automático precisa da 80 e da 443. Se possível, restrinja a 22 ao seu IP. |
| **Desligamento automático** | VM → *Desligamento automático* → **Desabilitado** | O padrão em VMs de teste desliga a VM à noite e o sistema sai do ar. |
| **DuckDNS** | duckdns.org → `orionjuridico` aponta para o IP público da VM | O Caddy valida o domínio por HTTP (porta 80). |
| **Disco** | `df -h /` na VM: pelo menos 15 GB livres | Imagem de ~2 GB, build, banco e backups. |

Na VM, uma vez (swap de segurança: o `next build` e o Postgres juntos usam bastante memória):
```
swapon --show                       # se já houver swap, pule o resto
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
sudo systemctl is-enabled docker    # deve dizer "enabled" (o Docker volta sozinho após reiniciar a VM)
docker ps                           # sem "permission denied"; se der: sudo usermod -aG docker $USER e entre de novo no ssh
```

## 1. Primeiro deploy
No seu PC (PowerShell): `ssh -i <chave> <usuario>@orionjuridico.duckdns.org`. Na VM:
```
git clone https://github.com/CAMPUSCEUB/orionJuridico.git
cd orionJuridico
git checkout <branch que contém deploy/prod>      # main, depois do merge
cd deploy/prod

bash gerar-env.sh orionjuridico.duckdns.org       # cria o .env com segredos aleatórios (permissão 600)
docker compose config -q && echo "compose ok"
docker compose up -d --build                      # 1ª vez: ~8–15 min (compila o site)
docker compose logs -f caddy                      # procure "certificate obtained successfully"; Ctrl+C sai
bash verificar.sh
```
- O repositório é privado: no `git clone`, o GitHub pede usuário e um *Personal Access Token* (somente leitura) como senha.
- **Antes do `up`, confirme o DNS** (`getent hosts orionjuridico.duckdns.org` deve mostrar o IP da VM). Com o DNS
  errado o Caddy falha na emissão e a Let's Encrypt limita tentativas por hora.
- Se o `up` terminar com "dependency failed to start: ... unhealthy", veja `docker compose logs api` (ou `web`).
  A API tem até ~2,5 min para ficar saudável na primeira subida.

### HTTPS público
O Caddy obtém e renova sozinho o certificado da Let's Encrypt para `orionjuridico.duckdns.org` (desafio HTTP na
porta 80; os certificados ficam no volume `caddy_data`). Não há nada para configurar. Confira de fora da VM:
`https://orionjuridico.duckdns.org/login` abre com cadeado válido, e `http://…` redireciona para `https://`.
Não apague o volume `caddy_data` à toa (`down -v` apaga): refazer a emissão consome o limite da Let's Encrypt.

### Teste de reinício (faça uma vez)
`sudo reboot`; após ~2 min, `bash verificar.sh` deve passar de novo sem nenhuma ação (as políticas
`restart: unless-stopped` e o Docker habilitado trazem tudo de volta).

## 2. Variáveis de ambiente (`deploy/prod/.env`)
O `gerar-env.sh` cria o arquivo; ele **recusa sobrescrever** um `.env` existente. O `.env` não vai para o Git.

| Variável | Quem define | Observação |
| --- | --- | --- |
| `ORION_DOMINIO` | `gerar-env.sh` (argumento) | `orionjuridico.duckdns.org`; vira `WEB_ORIGIN`/`SITE_URL` (HTTPS) e o endereço do Caddy. |
| `OWNER_PASSWORD`, `APP_PASSWORD`, `WORKER_PASSWORD` | `gerar-env.sh` (aleatórias) | Senhas do dono do banco e das roles de runtime. O Postgres só as lê na **primeira** criação do volume. |
| `DATABASE_URL`, `DATABASE_APP_URL`, `WORKER_DATABASE_URL` | `gerar-env.sh` | Montadas com as senhas acima; a API e o worker nunca recebem a credencial do dono. |
| `SESSION_SECRET` | `gerar-env.sh` | 96 caracteres. Trocar encerra todas as sessões. |
| `ADVOCATE_ID_KEYRING` | `gerar-env.sh` | Chave que cifra as inscrições OAB. **Perdê-la torna os dados ilegíveis**: guarde cópia fora da VM. |
| `MAIL_PROVIDER`, `MAIL_FROM`, `RESEND_API_KEY` | você, depois | Ver "E-mail (Resend)". Vazios não impedem a subida. |
| `AUTH_OAB_LOOKUP_TIMEOUT_MS` | você (opcional) | Teto da consulta do nome no cadastro: 8000 ms por padrão (1000–30000). Com a fonte fora do ar, o cadastro mostra "indisponível" nesse prazo. Lida do `.env`. |
| `DJEN_URL` | você (opcional) | **Ausente = fonte oficial** (`https://comunicaapi.pje.jus.br/api/v1/comunicacao`). `api` e `worker`. Lida do `.env`, **não** do `integracoes.env` (`environment` vence `env_file`). Só aponte para o relay em ambiente isolado (ver "Relay DJEN"). |
| `PRAZOS_ENABLED`, `AUTH_OAB_LOOKUP` | você | `false` / `off` por padrão (ver "Ligar funções"). |
| `PRAZOS_LINKS_ENABLED`, `PRAZOS_AUTOMATION_ENABLED`, `PROCESS_MONITORING_ENABLED` | você | `false` por padrão. Só o serviço `api` lê. Ver "Ligar funções". |
| `MONITOR_DJEN_INTERVAL_MIN`, `MONITOR_DATAJUD_INTERVAL_MIN` | você | Intervalos do monitoramento: 15 (1–1440) e 360 (5–10080) minutos. Só têm efeito com o monitoramento ligado. |
| `DATAJUD_API_KEY` | você | Chave pública do DataJud (CNJ). Vazia: automação e monitoramento ficam desativados. Só `api`. |
| `AI_ANALYSIS_ENABLED`, `GEMINI_API_KEY` | você | `false` / vazia por padrão. Com a flag ligada e sem chave, a API responde 503 `MODEL_NOT_CONFIGURED`. Só `api`. |
| `LEGAL_LAB_ENABLED` | você / perfil homologação | `false` por padrão; pré-requisito da consulta automática. |
| `AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO` | você / perfil homologação | `false` por padrão. `true` envia ao Gemini processo com sigilo **não verificado** (D-044): só em homologação e **somente com dados sintéticos**. |

Regras: nunca versionar o `.env`, nunca colar o conteúdo em chat, issue ou print; guardar uma cópia no gerenciador de
senhas da equipe. Para editar: `nano .env` e `docker compose up -d` (recria só o que mudou).
**Não** troque `OWNER/APP/WORKER_PASSWORD` num banco já criado: o Postgres não relê essas variáveis e a API perderia o acesso.

## 3. E-mail (Resend): pendente, sem bloquear o sistema
Sem `RESEND_API_KEY` e `MAIL_FROM`, a API **sobe normalmente** (registra o aviso `RESEND_API_KEY_ABSENT`).
Consequência, sem enfraquecer a autenticação (testado): a confirmação de e-mail continua obrigatória. Quem se cadastra
cria a conta, mas **não recebe o link** (a falha fica registrada como `auth.mail_failed`, sem destinatário nem link). Essa
conta consegue fazer login, porém fica presa na tela `/confirmar-email` (`onboardingEstado: EMAIL_UNVERIFIED`) e a API
responde 403 em todas as funções do sistema até o e-mail ser confirmado. Contas já confirmadas e o restante funcionam.

Quando resolver o Resend: preencha `MAIL_FROM` e `RESEND_API_KEY` no `.env`, rode `docker compose up -d`. Lembrete: o
remetente de teste (`onboarding@resend.dev`) só entrega ao e-mail do dono da conta Resend; para outras pessoas é
preciso um domínio próprio verificado no Resend (o DuckDNS não serve para isso).

## 3.1 Integrações externas (OAB/DJEN, DataJud, Gemini, prazos)
Elas ficam em **`deploy/prod/integracoes.env`** (modelo: `integracoes.env.example`), carregado **só pela API e pelo
worker** (`env_file` opcional do compose). O site e o banco nunca o recebem; sem o arquivo, tudo fica desligado. Os
segredos de segurança do `.env` (senhas do banco, `SESSION_SECRET`, `ADVOCATE_ID_KEYRING`) **não são tocados**.

> **Atenção (precedência):** o compose já lista, em `environment`, as flags de prazos, `AUTH_OAB_LOOKUP`, `LEGAL_LAB_ENABLED`,
> `PROCESS_MONITORING_ENABLED`, `MONITOR_*`, `AI_ANALYSIS_*`, `DATAJUD_API_KEY`, `GEMINI_API_KEY`, `DJEN_URL` e
> `AUTH_OAB_LOOKUP_TIMEOUT_MS`, lidas do **`.env`** (perfil `gerar-env.sh --homologacao`). `environment` vence `env_file`:
> essas variáveis **no `integracoes.env` são ignoradas pela API** (o `verificar.sh` avisa). O `integracoes.env` vale para as
> demais (coleta, revisão humana, `LAB_EVIDENCE_DIR`, ajustes finos).

| Variável | Onde é lida | Para quê |
| --- | --- | --- |
| `DATAJUD_API_KEY` (chave) | API e worker | DataJud/CNJ: consulta ao vivo, verificação de sigilo, automação, monitoramento e coleta |
| `GEMINI_API_KEY` (chave), `GEMINI_MODEL` (opcional) | API | Análise por IA |
| `AUTH_OAB_LOOKUP=djen` | API | Cadastro: nome de referência da OAB via DJEN (`off` = sem consulta) |
| `LEGAL_LAB_ENABLED=true`, `LAB_EVIDENCE_DIR=/data/evidencias` | API | Laboratório de integrações (DJEN/DataJud ao vivo); pré-requisito da automação e do monitoramento. A pasta é um volume que **começa vazio** |
| `PRAZOS_ENABLED`, `PRAZOS_LINKS_ENABLED`, `PRAZOS_AUTOMATION_ENABLED` | API | Prazos, vínculo com advogado (exige `ADVOCATE_ID_KEYRING`, já no `.env`) e automação OAB → prazos |
| `PROCESS_MONITORING_ENABLED`, `PROCESS_MONITORING_AUTO_ENABLE` | API | Monitoramento contínuo (exige as flags de prazos acima, o laboratório e `DATAJUD_API_KEY`) |
| `AI_ANALYSIS_ENABLED` | API | Análise por IA (exige `GEMINI_API_KEY`) |
| `PRAZOS_REVIEW_ENABLED`, `AI_ANALYSIS_REVIEW_ENABLED` | API | *Opcionais:* ações de revisão humana (aprovar/rejeitar sugestões). Desligadas no modelo |
| `COLLECTION_ENABLED=true` + `WORKER_COLLECTION=1` | API + worker | *Opcional:* coleta processual periódica em segundo plano (consultas reais contínuas) |

Só o literal `true` liga uma flag (e `1` em `WORKER_COLLECTION`). O modelo traz o perfil do desenvolvimento. Ajustes
finos (`MONITOR_*`, `AI_ANALYSIS_*`, `DATAJUD_*`…) têm padrão: nunca deixe uma variável numérica ou URL **vazia**
(`VAR=`), pois isso derruba a validação da API; omita a linha.

**Não copie do `.env.local` de desenvolvimento:**
- `AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO=true`: exceção local que manda à IA processo com sigilo **não verificado**
  (ADR 016, RF09). Em produção não pode ser ligada; o `verificar.sh` reprova se ela aparecer.
- `NEXT_PUBLIC_LAB_DEFAULT_OAB` / `_UF`: dev; são embutidas no JavaScript público do site e contêm OAB real.
- `SITE_URL` (aponta para `127.0.0.1`; em produção vem de `ORION_DOMINIO`), `AUTH_DEV_MAIL_LOG`.
- `RESEND_API_KEY`, `MAIL_FROM` e `MAIL_PROVIDER` existem no `.env.local`, mas pertencem ao **`.env`** (seção 3).

### Passo a passo (nada é exibido: só os nomes das variáveis)
No seu PC (PowerShell, na raiz do repositório). Monta o arquivo com as flags do modelo e **apenas** as 3 variáveis de
chave do `.env.local`, mostra os nomes com valor redigido, envia e apaga a cópia local:
```powershell
$chaves = Get-Content .env.local | Where-Object { $_ -match '^(DATAJUD_API_KEY|GEMINI_API_KEY|GEMINI_MODEL)=' }
$flags  = Get-Content deploy\prod\integracoes.env.example | Where-Object { $_ -notmatch '^\s*#' -and $_.Trim() -ne '' }
[IO.File]::WriteAllText("$PWD\deploy\prod\integracoes.env", ((($flags + $chaves) -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))
(Get-Content deploy\prod\integracoes.env) -replace '=.*','=<REDACTED>'     # conferência: só nomes
scp -i <chave> deploy\prod\integracoes.env <usuario>@orionjuridico.duckdns.org:orionJuridico/deploy/prod/integracoes.env
Remove-Item deploy\prod\integracoes.env
```
Na VM (o compose novo precisa estar no GitHub: `git pull`):
```
cd ~/orionJuridico && git pull && cd deploy/prod
chmod 600 integracoes.env
docker compose version                    # precisa ser 2.24 ou maior (env_file opcional)
docker compose config -q && echo "compose ok"
docker compose up -d --build              # a 1ª vez recompila (Dockerfile novo) e recria api e worker
bash verificar.sh                         # seção "Integrações externas": flags ligadas, chaves e avisos
docker compose logs --tail 40 api worker | grep -iE "collection|monitor|automation|ai|error"
```
Editar depois: `nano integracoes.env` (final de linha LF, sem aspas desnecessárias) e `docker compose up -d`.
Para desligar uma integração, apague a linha ou troque por `false`; para desligar tudo, renomeie o arquivo.

Teste de alcance a partir da VM (a região do Azure pode ser bloqueada: o DJEN já recusou servidores nos EUA).
Código `200`/`4xx` = alcançável; `403` = bloqueio da região; `000` = sem rede:
```
curl -s -o /dev/null -m 15 -w 'DJEN    %{http_code}\n' 'https://comunicaapi.pje.jus.br/api/v1/comunicacao?numeroOab=1&ufOab=DF'
curl -s -o /dev/null -m 15 -w 'DataJud %{http_code}\n' 'https://api-publica.datajud.cnj.jus.br/api_publica_tjdft/_search'
curl -s -o /dev/null -m 15 -w 'TJDFT   %{http_code}\n' 'https://jurisdf.tjdft.jus.br/api/v1/pesquisa'
curl -s -o /dev/null -m 15 -w 'Gemini  %{http_code}\n' 'https://generativelanguage.googleapis.com/v1beta/models'
```
(Sem chave, DataJud e Gemini respondem `401`/`403` por falta de autenticação: isso também prova que a rede alcança o serviço.)

## 4. Backups
### Automático (diário)
```
sudo bash instalar-backup.sh   # timer systemd: todo dia 03:30 (horário da VM, UTC), mantém os 14 mais recentes
sudo systemctl start orion-backup.service && ls -l backups     # teste imediato
systemctl list-timers orion-backup.timer                       # próxima execução
journalctl -u orion-backup.service -n 20 --no-pager            # resultado
sudo bash instalar-backup.sh --remover                         # desativa (mantém os arquivos)
```
**Nesta VM o backup roda como root** (decisão de 2026-12-06): o usuário de administração (`gustavo`) **fica fora do
grupo `docker`** por segurança (o grupo equivale a root sem senha) e usa o Docker via `sudo`. Por isso o instalador é
executado com `sudo` e a unit `orion-backup.service` recebe `User=root`. O `backup.sh` aplica `umask 077`: a pasta
`backups/` fica `700` e cada dump `600`, ambos de root (para listar: `sudo ls -l backups`; um `ls` sem `sudo` falha de
propósito). Teste de restauração validado em 2026-12-06 num Postgres descartável (34 tabelas, 15 migrations).

Backup manual: `sudo bash backup.sh` → `backups/orion-AAAA-MM-DD-HHMM.sql.gz`. Em caso de falha, nenhum arquivo vazio fica na rotação.
**O dump contém hashes de senha e dados de clientes: trate `backups/` como sensível.**

### Cópia externa (obrigatória antes de dados reais)
Um backup só na VM se perde junto com a VM. No seu PC (PowerShell), periodicamente:
```
scp -i <chave> "<usuario>@orionjuridico.duckdns.org:orionVirtualMachine/deploy/prod/.env" .\cofre\orion.env   # guarde no gerenciador de senhas
```
Os dumps em `backups/` são de root (`700`/`600`): um `scp` direto, sem `sudo`, **não** consegue lê-los, e isso é
intencional. A cópia externa deles deve sair **criptografada** por um procedimento com `sudo` na VM (pendente, ver
"Pendências conhecidas"); não afrouxe as permissões de `backups/` para copiar.
Complemento no Azure: tire *snapshot* do disco do sistema (portal → Disco → *Criar snapshot*) antes de mudanças grandes.

### Restaurar
O dump só entra em banco **vazio** (sem as tabelas que as migrations criam). Com o `.env` original:
```
docker compose down                       # NÃO use -v aqui
docker volume rm orion_pgdata             # APAGA os dados atuais do banco
docker compose up -d postgres             # recria banco e roles; NÃO suba api/migrate ainda
gunzip -c backups/<arquivo>.sql.gz | docker compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U juridico -d juridico_ia
docker compose up -d
bash verificar.sh
```
Faça um **teste de restauração** em outro momento (por exemplo num `docker compose -p teste` local), não só no dia do incidente.

## 5. Operação
| Tarefa | Comando (em `deploy/prod`) |
| --- | --- |
| Atualizar | `bash backup.sh && git pull && docker compose up -d --build && bash verificar.sh` (as migrations rodam sozinhas) |
| Limpar imagens antigas | `docker image prune -f` |
| Voltar a versão | `git checkout <commit anterior> && docker compose up -d --build`. **Migrations não são desfeitas**: se a nova versão alterou o banco, restaure o backup feito antes de atualizar. |
| Logs | `docker compose logs -f --tail 100 api web worker caddy` (rotação automática: 5 × 10 MB por serviço) |
| Estado | `docker compose ps` e `bash verificar.sh` |
| Reiniciar um serviço | `docker compose restart api` |
| Parar tudo | `docker compose down` (os dados ficam; **`down -v` APAGA banco e certificados**) |
| Memória/CPU | `docker stats --no-stream` |

## 6. App Android (já na Play Console; não recriar)
O app lê o endereço do sistema **na compilação** (`ORION_WEB_URL`); o release exige HTTPS, e a WebView só abre dentro
do app o mesmo host (`orionjuridico.duckdns.org`). Para a atualização com o endereço definitivo, no PC, em `mobile/android`:
```
.\build-release-aab.ps1 -ClientId "<ORION_GOOGLE_CLIENT_ID>" -WebUrl "https://orionjuridico.duckdns.org"
```
- **`versionCode`**: o repositório está em `7` (`mobile/android/app/build.gradle.kts`). A Play Console rejeita
  versionCode repetido: ele precisa ser **maior que o último enviado**. O script não recebe o número por parâmetro; a
  alteração é no arquivo (e `versionName`, se quiser). Esta mudança ainda **não foi feita**.
- Builds antigos apontando para o túnel temporário (`trycloudflare.com`) deixam de funcionar: o AAB novo substitui.
- O login Google dos Lembretes continua dependendo do mesmo `ORION_GOOGLE_CLIENT_ID`; nada muda com a hospedagem.
- Declare na Play Console (Segurança dos dados) o que a área Sistema trata, e mantenha a conta de teste para revisão.
- Teste antes de enviar: abra o site no celular, cadastre-se, e confira a área **Sistema** do app (login, navegação).

## 7. Ligar funções (decisão sua, uma a uma)
Edite `.env` e rode `docker compose up -d`. `PRAZOS_ENABLED=true` liga Prazos (leia `Docs/domain/regras-prazos.md`);
`AUTH_OAB_LOOKUP=djen` liga a consulta de OAB no DJEN. **Confirmado em 2026-12-06:** a VM em `eastus` recebe 403 do
CloudFront do DJEN ("configured to block access from your country"); consulta OAB, laboratório, prazos e monitoramento
ficam "indisponíveis" (sem inventar dados). O `verificar.sh` mostra esse estado na seção "Integrações (DJEN)".

### Perfil de homologação (Azure = testes, paridade com o desenvolvimento)
Em uma instalação nova: `bash gerar-env.sh <dominio> --homologacao`. Liga `PRAZOS_ENABLED`, `AUTH_OAB_LOOKUP=djen`,
`LEGAL_LAB_ENABLED`, `PRAZOS_LINKS_ENABLED`, `PRAZOS_AUTOMATION_ENABLED`, `PROCESS_MONITORING_ENABLED`,
`AI_ANALYSIS_ENABLED` e `AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO`. Depois preencha `DATAJUD_API_KEY` e `GEMINI_API_KEY`
no `.env` e rode `docker compose up -d`. Num `.env` já existente, edite as mesmas linhas à mão (o script não sobrescreve).
Sem `--homologacao` tudo nasce desligado (padrão seguro para instalações futuras/reais).

**Regras da homologação:** use **somente dados sintéticos** (processos e OAB fictícios). Nunca insira dados reais de
clientes: com `AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO=true` um processo de sigilo não verificado é enviado ao Gemini
(segredo de justiça confirmado continua bloqueado). Login, CSRF, capabilities e RLS permanecem ativos.

### Encadeamento das flags (todas lidas só pela `api`)
- **Vínculos:** `PRAZOS_LINKS_ENABLED` (exige `PRAZOS_ENABLED` e `ADVOCATE_ID_KEYRING`).
- **Consulta automática:** `PRAZOS_AUTOMATION_ENABLED` + `DATAJUD_API_KEY`; exige `PRAZOS_ENABLED`, `PRAZOS_LINKS_ENABLED` e `LEGAL_LAB_ENABLED`.
- **Monitoramento contínuo:** `PROCESS_MONITORING_ENABLED` além dos pré-requisitos da consulta automática.
- **IA:** `AI_ANALYSIS_ENABLED` + `GEMINI_API_KEY`; sem chave a API falha fechada (503).
- O worker não recebe essas variáveis; `WORKER_COLLECTION` não está ligada neste compose.
- Validar o compose: `docker compose config --quiet`.

### Relay DJEN via Tailscale (homologação isolada, só relay mock)
Situação em 2026-12-07 (D-051, D-052). **Padrão:** `DJEN_URL` ausente no `.env` = fonte oficial (403 por país a partir da VM).
O responsável informou que o CNJ autoriza o relay no PC com o DJEN **real** (`DJEN_UPSTREAM=real` + `DJEN_REAL_ACK`, ver
`deploy/relay-pc/README.md`): nesse caso a produção pode apontar `DJEN_URL` para o relay. O **mock** sintético nunca atende a
produção e só roda no stack isolado. Subir/parar o relay no PC: `npm run relay:up` / `relay:down`.
O código do relay está em `apps/djen-relay/` e o deploy do PC em `deploy/relay-pc/` (nó `djen-relay`, `tag:djen-relay`).

```
 Azure eastus (VM orion-vm, tag:orion-vm)                          Windows (Docker Desktop)
 ┌─────────────────────────────────────────────┐                  ┌──────────────────────────┐
 │ produção (projeto compose "orion")          │                  │ djen-relay (tailnet)     │
 │  api/worker ── DJEN_URL ausente ──► comunicaapi.pje.jus.br     │  100.105.5.1:8080        │
 │                 (403 por país → "indisponível")                │  /health, /api/v1/...    │
 │ isolado (projeto "orion-mock", sem portas)  │  WireGuard       │  upstream: mock          │
 │  api/worker ── DJEN_URL=http://100.105.5.1:8080/api/v1/comunicacao ──►  (dados sintéticos)│
 │  postgres próprio (volume orion-mock_pgdata)│  (tailscale0)    └──────────────────────────┘
 └─────────────────────────────────────────────┘
```
- **Tailscale na VM:** `tailscale up --hostname=orion-vm --advertise-tags=tag:orion-vm --shields-up --accept-dns=false
  --accept-routes=false --ssh=false`. Shields-up: nada na tailnet inicia conexão com a VM; sem Tailscale SSH, sem DNS/rotas
  da tailnet e sem exit node (o tráfego de internet da VM não passa pelo Windows). Os containers saem para `100.x` pelo
  NAT do Docker no host. A política (ACL) da tailnet deve liberar só `tag:orion-vm` → relay na porta 8080.
- **Autenticação:** identidade de dispositivo do Tailscale (WireGuard) + ACL; a porta do relay não é exposta na internet.
- **Relay desligado/PC desligado:** a fonte vira `TIMEOUT`/`NETWORK`; cadastro responde "indisponível" em até
  `AUTH_OAB_LOOKUP_TIMEOUT_MS`; laboratório informa a falha; prazos terminam `FAILED`/`DJEN_UNAVAILABLE`; monitoramento
  fica `DJEN_UNAVAILABLE` sem avançar a janela (recupera o período quando o relay volta). Logs sanitizados (só código):
  `auth.oab_lookup.unavailable`, `process_monitoring.djen_unavailable`, `deadline_automation.unsuccessful`.
- **Por que o mock nunca atende a produção:** ele responde `FOUND` para qualquer OAB (validaria um advogado real com nome
  sintético) e gravaria dados sintéticos no banco de produção.
- **Stack isolado:** fica em **`~/orion-mock/`** na VM (fora do repositório; pasta `700`, arquivos `600`): `docker-compose.yml`
  com `name: orion-mock`, `.env` com segredos **próprios** (nunca os da produção), `.senha-sintetica` e `validacao/`
  (scripts de teste). Mesma imagem, `postgres` com volume próprio (`orion-mock_pgdata`), sem `caddy`/`web` e sem portas
  publicadas. Subir: `cd ~/orion-mock && sudo docker compose up -d`; parar preservando dados: `sudo docker compose down`
  (sem `-v`). Contas de teste só `@example.test`; OAB fictícia 12345/DF.

**Rollback** (cada passo é independente; nenhum apaga volume da produção):
1. *Produção voltou a apontar para o relay por engano:* remova a linha `DJEN_URL=` do `.env` e rode
   `docker compose up -d api worker`. Confirme com `bash verificar.sh` ("DJEN_URL aponta para a fonte oficial").
2. *Voltar o código (logs/timeout da consulta OAB) ao estado anterior:* o código está na **imagem**, não no compose.
   A imagem anterior ao deploy de 2026-12-06 foi preservada como `orion-juridico:pre-deploy-20261206`:
   `sudo docker tag orion-juridico:pre-deploy-20261206 orion-juridico:prod && sudo docker compose up -d --no-build`.
   Não apague essa tag enquanto o deploy não for considerado estável. Restaurar só o `docker-compose.yml`
   (`git restore`) remove `DJEN_URL`/`AUTH_OAB_LOOKUP_TIMEOUT_MS` do ambiente, mas **não** muda o código: sem as
   variáveis, ele usa os padrões (fonte oficial e 8 s).
3. *Restaurar o `.env`:* `cp -p .env.bak-<data> .env` (permissão 600) e `docker compose up -d`. Os backups ficam em
   `deploy/prod/.env.bak-*` (ignorados pelo Git).
4. *Desligar o stack isolado:* `docker compose -p orion-mock down` (mantém dados); `down -v` só para apagar o volume
   sintético `orion-mock_pgdata`.
5. *Remover a VM da tailnet:* `sudo tailscale down` (pausa) ou `sudo tailscale logout` e remover `orion-vm` no
   console; para desinstalar: `sudo apt-get remove tailscale`. A API não depende do Tailscale com `DJEN_URL` ausente.

## 8. Pendências conhecidas
- Primeiro deploy na VM do Azure: **feito** (2026-12-06, VM `eastus`); `bash verificar.sh` sem falhas.
- DJEN bloqueado por país na VM `eastus` (403): consulta OAB, laboratório, prazos e monitoramento ficam "indisponíveis"
  até haver autorização do CNJ ou mudança de região (ver "Relay DJEN").
- Resend: chave e remetente (cadastros novos não recebem o link e ficam presos em `/confirmar-email` até lá).
- Cópia externa **criptografada** dos backups e do `.env` (rotina manual com `scp`): ainda não preparada.
- `versionCode` maior que o da Play Console antes de gerar o novo AAB.
- Commit/push das mudanças de integrações (compose, Dockerfile, `integracoes.env.example`, `verificar.sh`): a VM só as recebe com `git pull` depois do push.
- Criar `integracoes.env` na VM (seção 3.1) e testar o alcance de DJEN, DataJud, TJDFT e Gemini a partir do Azure.
- Uso real com dados de clientes: exige decisão de LGPD, monitoramento e cópia externa automatizada.
