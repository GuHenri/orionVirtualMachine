#!/usr/bin/env bash
# Verificação pós-deploy (somente leitura). Uso, na VM: bash verificar.sh
# Sai com código 0 se tudo essencial passou; "AVISO" não reprova (ex.: e-mail ainda sem Resend).
set -uo pipefail
cd "$(dirname "$0")"

[ -f .env ] || { echo "FALHA: .env ausente (rode: bash gerar-env.sh <dominio>)"; exit 1; }
val() { grep -m1 "^$1=" .env | cut -d= -f2-; }
DOM="$(val ORION_DOMINIO)"
falhas=0
ok()    { echo "OK     $1"; }
falha() { echo "FALHA  $1"; falhas=$((falhas + 1)); }
aviso() { echo "AVISO  $1"; }

estado() { docker inspect -f "$2" "$(docker compose ps -aq "$1" 2>/dev/null)" 2>/dev/null; }

echo "== Contêineres"
for s in postgres api web; do
  [ "$(estado $s '{{.State.Health.Status}}')" = healthy ] && ok "$s saudável" || falha "$s não está healthy (docker compose logs $s)"
done
for s in worker caddy; do
  [ "$(estado $s '{{.State.Status}}')" = running ] && ok "$s rodando" || falha "$s não está rodando (docker compose logs $s)"
done
[ "$(estado migrate '{{.State.ExitCode}}')" = 0 ] && ok "migrations concluídas (migrate saiu com 0)" || falha "migrate não concluiu (docker compose logs migrate)"

echo "== Banco"
roles="$(docker compose exec -T postgres psql -U juridico -d juridico_ia -Atc "select count(*) from pg_roles where rolname in ('juridico_app','juridico_worker') and rolcanlogin and not rolsuper and not rolbypassrls" 2>/dev/null | tr -d '\r')"
[ "$roles" = 2 ] && ok "roles juridico_app e juridico_worker com login, sem superuser nem bypass de RLS" || falha "roles de runtime incorretas (veja o init do Postgres: docker compose logs postgres)"
mig="$(docker compose exec -T postgres psql -U juridico -d juridico_ia -Atc "select count(*) from schema_migrations" 2>/dev/null | tr -d '\r')"
[ "${mig:-0}" -gt 0 ] 2>/dev/null && ok "$mig migrations registradas" || falha "nenhuma migration registrada"

echo "== Rede e HTTPS ($DOM)"
ip_dns="$(getent hosts "$DOM" | awk '{print $1; exit}')"
# IP público de ENTRADA (o que o DNS deve apontar). Com IP público SKU Standard o IMDS deixa publicIpAddress vazio na
# interface e informa o IP no endpoint de load balancer (frontendIpAddress). O IP de SAÍDA é só último recurso: com NAT
# gateway ele difere do de entrada, então divergência nesse caso é aviso, não falha.
imds() { curl -s -m 3 -H Metadata:true "http://169.254.169.254/metadata/$1"; }
ip_vm="$(imds 'instance/network/interface/0/ipv4/ipAddress/0/publicIpAddress?api-version=2021-02-01&format=text')"
origem="IP público da interface"
if [ -z "$ip_vm" ]; then
  ip_vm="$(imds 'loadbalancer?api-version=2021-02-01' | grep -oE '"frontendIpAddress":"[0-9.]+"' | head -1 | cut -d'"' -f4)"
  origem="IP público de entrada (IMDS, load balancer)"
fi
ip_saida=""
[ -n "$ip_vm" ] || ip_saida="$(curl -s -m 5 https://api.ipify.org | grep -oE '^[0-9.]+$')"
if [ -z "$ip_dns" ]; then falha "o DNS de $DOM não resolve"
elif [ -n "$ip_vm" ] && [ "$ip_dns" = "$ip_vm" ]; then ok "DNS aponta para o $origem desta VM ($ip_vm)"
elif [ -n "$ip_vm" ]; then falha "DNS aponta para $ip_dns, mas o $origem da VM é $ip_vm (atualize o DuckDNS)"
elif [ -n "$ip_saida" ] && [ "$ip_dns" = "$ip_saida" ]; then ok "DNS aponta para $ip_dns, igual ao IP de SAÍDA da VM (IMDS não informou o IP de entrada)"
elif [ -n "$ip_saida" ]; then aviso "DNS aponta para $ip_dns; o IP de SAÍDA da VM é $ip_saida (pode diferir do de entrada com NAT gateway; confira no portal)"
else aviso "DNS aponta para $ip_dns (não consegui obter o IP público de entrada nem o de saída para comparar)"
fi
code="$(curl -s -m 15 -o /dev/null -w '%{http_code}' "https://$DOM/login")"
[ "$code" = 200 ] && ok "https://$DOM/login responde 200 com certificado válido" || falha "https://$DOM/login respondeu '$code' (certificado ainda não emitido? veja: docker compose logs caddy)"
red="$(curl -s -m 15 -o /dev/null -w '%{http_code}' "http://$DOM/login")"
case "$red" in 301|302|307|308) ok "HTTP redireciona para HTTPS ($red)";; *) falha "HTTP não redireciona (código '$red')";; esac
curl -s -m 15 "https://$DOM/api/bff/health" | grep -q '"status":"ok"' && ok "site alcança a API (/api/bff/health)" || falha "site não alcança a API"
pub="$(docker ps --format '{{.Ports}}' | grep -E '0\.0\.0\.0:(3000|3001|5432)->' || true)"
[ -z "$pub" ] && ok "Postgres, API e site não estão publicados no host" || falha "porta interna publicada: $pub"

echo "== Configuração"
[ "$(stat -c %a .env)" = 600 ] && ok ".env com permissão 600" || falha ".env deveria ter permissão 600 (chmod 600 .env)"
for v in SESSION_SECRET ADVOCATE_ID_KEYRING OWNER_PASSWORD; do [ -n "$(val $v)" ] || falha "$v vazio no .env"; done
if [ -z "$(val RESEND_API_KEY)" ] || [ -z "$(val MAIL_FROM)" ]; then
  aviso "e-mail não configurado (RESEND_API_KEY/MAIL_FROM vazios): o sistema funciona, mas contas novas não recebem o link de confirmação e ficam presas em /confirmar-email"
else
  ok "e-mail configurado (Resend)"
fi
systemctl is-active --quiet orion-backup.timer 2>/dev/null && ok "backup automático ativo (orion-backup.timer)" || aviso "backup automático não instalado (bash instalar-backup.sh)"

echo "== Integrações externas (somente nomes; nenhum valor é exibido)"
if [ ! -f integracoes.env ]; then
  aviso "integracoes.env ausente: todas as integrações externas estão desligadas (ver RUNBOOK.md, 'Integrações externas')"
else
  [ "$(stat -c %a integracoes.env)" = 600 ] && ok "integracoes.env com permissão 600" || falha "integracoes.env deveria ter permissão 600 (chmod 600 integracoes.env)"
  if grep -q $'\r' integracoes.env; then aviso "integracoes.env tem final de linha do Windows (CRLF); o Compose tolera, mas converta: sed -i 's/\\r\$//' integracoes.env"; else ok "integracoes.env com final de linha LF"; fi
  ienv() { grep -E "^$1=" integracoes.env | tail -1 | cut -d= -f2-; }
  tem() { [ -n "$(ienv "$1")" ]; }
  on()  { [ "$(ienv "$1")" = true ]; }
  ligadas="$(grep -E '^[A-Z0-9_]+_(ENABLED|AUTO_ENABLE)=true$|^AUTH_OAB_LOOKUP=djen$|^WORKER_COLLECTION=(1|true)$' integracoes.env | cut -d= -f1 | tr '\n' ' ')"
  echo "       ligadas: ${ligadas:-nenhuma}"
  echo "       chaves definidas: $(for k in DATAJUD_API_KEY GEMINI_API_KEY; do tem $k && printf '%s ' "$k"; done)"
  if on AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO; then falha "AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO=true é exceção só de desenvolvimento (ADR 016): remova em produção"; fi
  if grep -qE '^(NEXT_PUBLIC_|AUTH_DEV_MAIL_LOG|SITE_URL|WEB_ORIGIN|SESSION_SECRET|ADVOCATE_ID_KEYRING|DATABASE|WORKER_DATABASE|OWNER_PASSWORD)' integracoes.env; then falha "integracoes.env contém variável que pertence ao .env ou só ao desenvolvimento (NEXT_PUBLIC_*, SITE_URL, segredos, bancos)"; fi
  on AI_ANALYSIS_ENABLED && ! tem GEMINI_API_KEY && aviso "AI_ANALYSIS_ENABLED=true sem GEMINI_API_KEY: a análise por IA não vai funcionar"
  { on PRAZOS_AUTOMATION_ENABLED || on PROCESS_MONITORING_ENABLED || on COLLECTION_ENABLED; } && ! tem DATAJUD_API_KEY && aviso "automação/monitoramento/coleta ligados sem DATAJUD_API_KEY: ficam desativados"
  on PROCESS_MONITORING_ENABLED && { on PRAZOS_AUTOMATION_ENABLED && on PRAZOS_ENABLED && on PRAZOS_LINKS_ENABLED && on LEGAL_LAB_ENABLED; } || { on PROCESS_MONITORING_ENABLED && aviso "monitoramento exige PRAZOS_ENABLED, PRAZOS_LINKS_ENABLED, PRAZOS_AUTOMATION_ENABLED e LEGAL_LAB_ENABLED: sem todas ele fica desligado"; }
  { on PRAZOS_AUTOMATION_ENABLED && ! { on PRAZOS_ENABLED && on PRAZOS_LINKS_ENABLED && on LEGAL_LAB_ENABLED; }; } && aviso "automação exige PRAZOS_ENABLED, PRAZOS_LINKS_ENABLED e LEGAL_LAB_ENABLED"
  on COLLECTION_ENABLED && ! { [ "$(ienv WORKER_COLLECTION)" = 1 ] || on WORKER_COLLECTION; } && aviso "COLLECTION_ENABLED sem WORKER_COLLECTION=1: a API aceita a coleta, mas o worker não a executa"
  for s in api worker; do
    n="$(docker compose exec -T $s sh -c 'env | grep -cE "^(DATAJUD_API_KEY|GEMINI_API_KEY)="' 2>/dev/null | tr -d '\r')"
    [ "${n:-0}" -ge 0 ] 2>/dev/null && echo "       $s recebe $n chave(s) de integração"
  done
  [ "$(docker compose exec -T web sh -c 'env | grep -cE "^(DATAJUD_API_KEY|GEMINI_API_KEY|DATABASE|OWNER_PASSWORD)"' 2>/dev/null | tr -d '\r')" = 0 ] && ok "o site (web) não recebe chaves nem credenciais de banco" || falha "o site recebeu chave ou credencial de banco"
  ign="$(grep -E '^(DJEN_URL|AUTH_OAB_LOOKUP_TIMEOUT_MS|PRAZOS_ENABLED|PRAZOS_LINKS_ENABLED|PRAZOS_AUTOMATION_ENABLED|LEGAL_LAB_ENABLED|AUTH_OAB_LOOKUP|PROCESS_MONITORING_ENABLED|MONITOR_DJEN_INTERVAL_MIN|MONITOR_DATAJUD_INTERVAL_MIN|DATAJUD_API_KEY|AI_ANALYSIS_ENABLED|AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO|GEMINI_API_KEY)=' integracoes.env | cut -d= -f1 | tr '
' ' ')"
  [ -z "$ign" ] || aviso "no integracoes.env, a API IGNORA (o compose lê do .env, que vence o env_file): $ign"
fi

echo "== Integrações (DJEN)"
# Só aviso, nunca falha: a fonte é externa. Consulta /comunicacao/tribunal, que não consome a janela de taxa nem envia dado de consulta.
# Sem DJEN_URL no contêiner (criado antes desta variável), o código usa a fonte oficial: o teste segue com ela.
DJEN_OFICIAL="https://comunicaapi.pje.jus.br/api/v1/comunicacao"
djen_url="$(docker compose exec -T api printenv DJEN_URL 2>/dev/null | tr -d '\r')"
djen_url="${djen_url:-$DJEN_OFICIAL}"
case "$djen_url" in
  https://comunicaapi.pje.jus.br/*) ok "DJEN_URL aponta para a fonte oficial" ;;
  *) aviso "DJEN_URL aponta para endereço NÃO oficial (relay/mock): não use com usuários reais; rollback em RUNBOOK.md, \"Relay DJEN\"" ;;
esac
djen="$(docker compose exec -T -e DJEN_PROBE_URL="$djen_url" api node -e '
  const base = process.env.DJEN_PROBE_URL.replace(/\/comunicacao\/?$/, "");
  fetch(base + "/comunicacao/tribunal", { signal: AbortSignal.timeout(10000) })
    .then((r) => console.log(r.status), (e) => console.log(e.name === "TimeoutError" ? "TIMEOUT" : "NETWORK"));' 2>/dev/null | tr -d '\r')"
case "$djen" in
  2??) ok "DJEN alcançável a partir da API (HTTP $djen)" ;;
  403) aviso "DJEN recusou a API (403; bloqueio por país da VM): consulta OAB, laboratório, prazos e monitoramento ficam indisponíveis" ;;
  *) aviso "DJEN inalcançável a partir da API ($djen): relay desligado ou fonte fora do ar; as funções ficam indisponíveis (log: *.djen_unavailable / auth.oab_lookup.unavailable)" ;;
esac

echo
[ "$falhas" -eq 0 ] && echo "Resultado: tudo essencial passou." || echo "Resultado: $falhas falha(s)."
exit "$falhas"
