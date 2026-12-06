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
ip_vm="$(curl -s -m 3 -H Metadata:true 'http://169.254.169.254/metadata/instance/network/interface/0/ipv4/ipAddress/0/publicIpAddress?api-version=2021-02-01&format=text')"
if [ -z "$ip_dns" ]; then falha "o DNS de $DOM não resolve"
elif [ -z "$ip_vm" ]; then aviso "DNS aponta para $ip_dns (não consegui consultar o IP público da VM para comparar)"
elif [ "$ip_dns" = "$ip_vm" ]; then ok "DNS aponta para o IP público desta VM ($ip_vm)"
else falha "DNS aponta para $ip_dns, mas a VM tem $ip_vm (atualize o DuckDNS)"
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

echo
[ "$falhas" -eq 0 ] && echo "Resultado: tudo essencial passou." || echo "Resultado: $falhas falha(s)."
exit "$falhas"
