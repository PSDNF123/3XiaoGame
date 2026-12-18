# Generate a permanent Android release signing keystore for GitHub Actions
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/gen-keystore.ps1

param(
    [string]$OutFile = "",
    [string]$Alias = "xianxia_release"
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($OutFile)) {
    $OutFile = Join-Path $ProjectRoot "release.keystore"
}

function Find-Keytool {
    $cmd = Get-Command keytool -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }

    if ($env:JAVA_HOME) {
        $p = Join-Path $env:JAVA_HOME "bin\keytool.exe"
        if (Test-Path $p) { return $p }
    }

    $roots = @(
        "C:\Program Files\Java",
        "C:\Program Files\Eclipse Adoptium",
        "C:\Program Files\Microsoft",
        "C:\Program Files\Android\Android Studio\jbr"
    )
    foreach ($r in $roots) {
        if (Test-Path $r) {
            $hit = Get-ChildItem -Path $r -Recurse -Filter "keytool.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($hit) { return $hit.FullName }
        }
    }
    return $null
}

$keytoolPath = Find-Keytool
if (-not $keytoolPath) {
    Write-Host "[ERROR] 未找到 keytool.exe，请先安装 JDK 17+ 或设置 JAVA_HOME。" -ForegroundColor Red
    exit 1
}
Write-Host "[INFO] 使用 keytool: $keytoolPath" -ForegroundColor Cyan

if (Test-Path $OutFile) {
    Write-Host "[WARN] $OutFile 已存在，请勿覆盖正式签名证书，否则新版本 APK 将无法覆盖安装！" -ForegroundColor Yellow
    exit 1
}

$storePass = Read-Host "请输入 Keystore 密码（至少 6 位，请妥善保存）"
if ($storePass.Length -lt 6) {
    Write-Host "[ERROR] 密码长度至少 6 位。" -ForegroundColor Red
    exit 1
}

& $keytoolPath -genkeypair -v `
    -keystore $OutFile `
    -keyalg RSA `
    -keysize 2048 `
    -validity 10000 `
    -alias $Alias `
    -storepass $storePass `
    -keypass $storePass `
    -dname "CN=XianxiaShop, OU=Game, O=XianxiaShop, L=Shanghai, S=Shanghai, C=CN"

if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] keytool 执行失败（退出码 $LASTEXITCODE）。" -ForegroundColor Red
    exit $LASTEXITCODE
}

$bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $OutFile))
$b64 = [System.Convert]::ToBase64String($bytes)
$b64File = Join-Path $ProjectRoot "release.keystore.base64.txt"
Set-Content -Path $b64File -Value $b64 -Encoding Ascii

Write-Host ""
Write-Host "================ 配置完成 ================" -ForegroundColor Green
Write-Host "证书路径: $OutFile"
Write-Host "Base64 文件: $b64File"
Write-Host ""
Write-Host "1. 请在 GitHub 仓库 -> Settings -> Secrets and variables -> Actions 中新增以下 4 个 Secrets："
Write-Host "   - ANDROID_KEYSTORE_BASE64   : 复制 release.keystore.base64.txt 中的全部内容"
Write-Host "   - ANDROID_KEYSTORE_PASSWORD : $storePass"
Write-Host "   - ANDROID_KEY_ALIAS         : $Alias"
Write-Host "   - ANDROID_KEY_PASSWORD      : $storePass"
Write-Host "2. release.keystore 和 release.keystore.base64.txt 严禁提交到 Git，配置完 Secrets 后请备份到安全网盘并删除 base64.txt。" -ForegroundColor Yellow
