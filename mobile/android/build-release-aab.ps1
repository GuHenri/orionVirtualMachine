# Gera o AAB assinado para o Play Console.
# Segredos: as senhas são pedidas no terminal e vivem só neste processo (nada é gravado em disco ou no Git).
param(
    [string]$Keystore = "$HOME\orion-upload.jks",
    [string]$Alias = "orion",
    [string]$ClientId = $env:ORION_GOOGLE_CLIENT_ID,
    [string]$WebUrl = $env:ORION_WEB_URL,
    [switch]$SemSistema   # gera o app só com os lembretes, enquanto o sistema não estiver hospedado
)
$ErrorActionPreference = "Stop"

if ($ClientId -notmatch '^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$') {
    throw "Defina ORION_GOOGLE_CLIENT_ID (ou -ClientId) com o Client ID OAuth Android real."
}
if ($SemSistema) {
    $WebUrl = ""
    Write-Warning "AAB sem o endereço do Orion: a área Sistema mostrará 'Sistema não configurado'."
} elseif (-not $WebUrl -or -not $WebUrl.StartsWith("https://")) {
    throw "Defina ORION_WEB_URL (ou -WebUrl) com o endereço HTTPS do Orion publicado."
}
if (-not (Test-Path $Keystore)) { throw "Keystore não encontrado: $Keystore" }

function Read-Plain([string]$prompt) {
    $s = Read-Host $prompt -AsSecureString
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

$storePass = Read-Plain "Senha do keystore"
$keyPass = Read-Plain "Senha da chave (Enter = igual à do keystore)"
if (-not $keyPass) { $keyPass = $storePass }

$env:ORION_GOOGLE_CLIENT_ID = $ClientId
$env:ORION_WEB_URL = $WebUrl
$env:ORION_KEYSTORE = (Resolve-Path $Keystore).Path
$env:ORION_KEYSTORE_PASSWORD = $storePass
$env:ORION_KEY_ALIAS = $Alias
$env:ORION_KEY_PASSWORD = $keyPass
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$HOME\android-sdk" }

try {
    Write-Host "`nSHA-1 da chave de upload (compare com o do Google Cloud):"
    & keytool -list -v -keystore $env:ORION_KEYSTORE -alias $Alias -storepass $storePass | Select-String "SHA1|SHA-1"

    Push-Location $PSScriptRoot
    & .\gradlew.bat clean bundleRelease --console=plain
    if ($LASTEXITCODE -ne 0) { throw "Build falhou" }
    Pop-Location

    $aab = Join-Path $PSScriptRoot "app\build\outputs\bundle\release\app-release.aab"
    Write-Host "`nVerificando assinatura..."
    & jarsigner -verify $aab | Select-Object -First 1
    Write-Host "`nAAB pronto: $aab"
} finally {
    Remove-Item Env:ORION_KEYSTORE_PASSWORD, Env:ORION_KEY_PASSWORD -ErrorAction SilentlyContinue
}
