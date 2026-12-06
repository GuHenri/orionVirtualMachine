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

## 4. Backups
### Automático (diário)
```
bash instalar-backup.sh        # timer systemd: todo dia 03:30 (horário da VM), mantém os 14 mais recentes
sudo systemctl start orion-backup.service && ls -l backups     # teste imediato
systemctl list-timers orion-backup.timer                       # próxima execução
journalctl -u orion-backup.service -n 20 --no-pager            # resultado
bash instalar-backup.sh --remover                              # desativa (mantém os arquivos)
```
Backup manual: `bash backup.sh` → `backups/orion-AAAA-MM-DD-HHMM.sql.gz`. Em caso de falha, nenhum arquivo vazio fica na rotação.
**O dump contém hashes de senha e dados de clientes: trate `backups/` como sensível.**

### Cópia externa (obrigatória antes de dados reais)
Um backup só na VM se perde junto com a VM. No seu PC (PowerShell), periodicamente:
```
scp -i <chave> "<usuario>@orionjuridico.duckdns.org:orionJuridico/deploy/prod/backups/*" .\backups-orion\
scp -i <chave> "<usuario>@orionjuridico.duckdns.org:orionJuridico/deploy/prod/.env" .\cofre\orion.env   # guarde no gerenciador de senhas
```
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
`AUTH_OAB_LOOKUP=djen` liga a consulta de OAB no DJEN (a VM está no Azure: o DJEN já recusou acessos de servidores
nos EUA; teste a região da VM antes).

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

## 8. Pendências conhecidas
- Primeiro deploy na VM do Azure (ainda não executado).
- Resend: chave e remetente (cadastros novos não recebem o link e ficam presos em `/confirmar-email` até lá).
- Cópia externa dos backups e do `.env` (rotina manual com `scp`).
- `versionCode` maior que o da Play Console antes de gerar o novo AAB.
- Commit/push do branch com `deploy/prod/` para que a VM consiga fazer o `git clone`.
- Uso real com dados de clientes: exige decisão de LGPD, monitoramento e cópia externa automatizada.
