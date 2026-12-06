#!/usr/bin/env bash
# Executa em um emulador os 4 casos de teste do aplicativo (Qase, suíte 09: RF019 e RF020) com adb + uiautomator.
# Precondição simulada: a sessão é gravada direto nas preferências do APK de debug (o login Google NÃO é exercitado).
set -u
PKG=orion.juridico
ACT=$PKG/br.ceub.orionjuridico.MainActivity
OUT=${OUT:-evidencias-app}
mkdir -p "$OUT"
exec > >(tee "$OUT/casos.log") 2>&1
FALHAS=0
ERROS=0

dump() { adb exec-out uiautomator dump /dev/tty 2>/dev/null | sed 's/UI hierchary dumped to.*//' | tr '>' '\n'; }
# Centro do primeiro nó cujo text ou content-desc é exatamente o valor informado.
centro() {
  dump | grep -F -m1 -e "text=\"$1\"" -e "content-desc=\"$1\"" |
    sed -E 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/' |
    awk '{print int(($1+$3)/2), int(($2+$4)/2)}'
}
tocar() {
  local p="" i
  for i in 1 2 3 4 5 6; do
    p=$(centro "$1")
    [ -n "$p" ] && break
    adb shell input swipe 500 1400 500 700 250
    sleep 1
  done
  if [ -z "$p" ]; then echo "  !! elemento não encontrado: $1"; ERROS=1; return 1; fi
  adb shell input tap $p
  sleep 1
}
digitar() { adb shell input text "${1// /%s}"; sleep 1; }
teclado_fechar() { if adb shell dumpsys input_method | grep -q 'mInputShown=true'; then adb shell input keyevent 4; sleep 1; fi; }
existe() { dump | grep -qF -e "$1"; }
verificar() { if existe "$2"; then echo "  ok: $1"; else echo "  FALHOU: $1 (esperado: $2)"; ERROS=1; fi; }
ausente() { if existe "$2"; then echo "  FALHOU: $1 (não deveria existir: $2)"; ERROS=1; else echo "  ok: $1"; fi; }
foto() { adb exec-out screencap -p > "$OUT/$1.png"; }

reiniciar() { # $1 = JSON dos lembretes
  adb shell am force-stop $PKG
  local json
  json=$(printf '%s' "$1" | sed 's/"/\&quot;/g')
  printf '<?xml version="1.0" encoding="utf-8"?>\n<map><string name="sessao_nome">Teste Automatizado</string><string name="sessao_email">teste@example.test</string><string name="lembretes">%s</string></map>\n' "$json" > prefs.xml
  adb push prefs.xml /data/local/tmp/orion_prefs.xml > /dev/null
  adb shell "run-as $PKG sh -c 'mkdir -p shared_prefs && cp /data/local/tmp/orion_prefs.xml shared_prefs/orion_prefs.xml'"
  adb shell am start -W -n $ACT > /dev/null
  sleep 3
  tocar "Lembretes" # área dos lembretes (a barra inferior também tem a área Sistema)
}
escolher_hoje() { tocar "Selecionar data"; tocar "OK"; }
fechar_caso() {
  if [ $ERROS -eq 0 ]; then echo "RESULTADO $1: PASSOU"; else echo "RESULTADO $1: FALHOU"; FALHAS=$((FALHAS + 1)); fi
  ERROS=0
}

CNJ="0712345-67.2026.8.07.0001"
CAMPO_CNJ="$CNJ" # o content-desc do campo é a própria dica, igual a um número CNJ de exemplo
CAMPO_DESC="Ex.: Intimação para contestar"

echo "== CASO 1 [RF019] registrar, alterar e excluir lembrete"
reiniciar '[]'
tocar "Novo lembrete"
tocar "$CAMPO_CNJ"; digitar "0700001-11.2026.8.07.0001"; teclado_fechar
tocar "$CAMPO_DESC"; digitar "Contestacao teste"; teclado_fechar
escolher_hoje
tocar "Salvar lembrete"; sleep 2
verificar "lembrete salvo aparece no início" "0700001-11.2026.8.07.0001"
verificar "descrição exibida" "Contestacao teste"
foto caso1a-salvo
tocar "Editar"
tocar "$CAMPO_DESC"; adb shell input keyevent 123; digitar " alterada"; teclado_fechar
tocar "Salvar lembrete"; sleep 2
verificar "alteração exibida" "Contestacao teste alterada"
foto caso1b-alterado
tocar "Excluir"
foto caso1c-confirmacao
tocar "EXCLUIR"; sleep 2 # botão de confirmação do diálogo (exibido em maiúsculas)
verificar "lembrete deixa de ser listado" "Nenhum lembrete registrado"
foto caso1c-excluido
fechar_caso 1

echo "== CASO 2 [RF019] negativo: número fora do padrão CNJ do TJDFT"
for numero in "0700001-11.2026" "0700001-11.2026.8.26.0001"; do
  reiniciar '[]'
  tocar "Novo lembrete"
  tocar "$CAMPO_CNJ"; digitar "$numero"; teclado_fechar
  tocar "Salvar lembrete"; sleep 1
  # O balão de erro do EditText não entra no dump do uiautomator: fica registrado na captura de tela.
  foto "caso2-$numero"
  verificar "permanece no formulário ($numero)" "Salvar lembrete"
  tocar "Início"; sleep 1
  verificar "nada foi salvo ($numero)" "Nenhum lembrete registrado"
done
fechar_caso 2

echo "== CASO 3 [RF019] negativo: sem descrição ou sem data"
reiniciar '[]'
tocar "Novo lembrete"
tocar "$CAMPO_CNJ"; digitar "0700001-11.2026.8.07.0001"; teclado_fechar
tocar "Salvar lembrete"; sleep 1
foto caso3a-sem-descricao
verificar "sem descrição: permanece no formulário" "Salvar lembrete"
tocar "$CAMPO_DESC"; digitar "Sem data"; teclado_fechar
tocar "Salvar lembrete"
foto caso3b-sem-data
sleep 1
verificar "sem data: permanece no formulário" "Salvar lembrete"
tocar "Início"; sleep 1
verificar "nada foi salvo" "Nenhum lembrete registrado"
fechar_caso 3

echo "== CASO 4 [RF020] resumo de lembretes"
ontem=$(adb shell date -d @$(($(adb shell date +%s | tr -d '\r') - 86400)) +%Y-%m-%d | tr -d '\r')
tres=$(adb shell date -d @$(($(adb shell date +%s | tr -d '\r') + 259200)) +%Y-%m-%d | tr -d '\r')
reiniciar "[{\"processo\":\"0700001-11.2026.8.07.0001\",\"descricao\":\"Vencido\",\"prazoFatal\":\"$ontem\"},{\"processo\":\"0700002-22.2026.8.07.0001\",\"descricao\":\"A vencer\",\"prazoFatal\":\"$tres\"}]"
foto caso4-resumo
verificar "1 vencido" 'content-desc="1 Vencidos"'
verificar "1 nos próximos 7 dias" 'content-desc="1 Próx. 7 dias"'
verificar "total 2" 'content-desc="2 Total"'
verificar "lista com a data do Prazo Fatal" "Prazo Fatal: $(date -d "$tres" +%d/%m/%Y)"
fechar_caso 4

echo "== falhas: $FALHAS de 4"
exit $FALHAS
