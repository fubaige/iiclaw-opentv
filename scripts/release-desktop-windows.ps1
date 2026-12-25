<#
.SYNOPSIS
  OpenTV 分站桌面客户端 Windows 正式打包脚本（iiclaw / kouk / jiuye / lange）。

.DESCRIPTION
  依次为每个分站执行：
    1. 主站「系统配置 → 网站信息」品牌同步（branding-sync.mjs，无硬编码名称/图标）
    2. npm run build（web/dist）
    3. desktop/scripts/build.mjs + smoke-main.mjs
    4. desktop/scripts/pack.mjs --win nsis --x64 --publish never
  产物复制到 <repo>\dist-desktop\<site>-opentv-win-x64-setup.exe，日志写入 %TEMP%\release-desktop-windows.log（dist-desktop 只保留 exe/dmg）。

  可用 -Sites 指定单个或多个站点，例如：
    powershell -ExecutionPolicy Bypass -File scripts\release-desktop-windows.ps1 -Sites iiclaw,kouk

  注意：本脚本打包的是 OpenTV 封装端（exe 名 iiclaw-drama/kouk/jiuye/lange，appId cn.<site>.opentv）。
  主站 iiclaw 的另一个封装端（代码生视频/剪创客代码）在 D:\www\www.iiclaw.cn\scripts\release-desktop-windows.ps1。
#>
param(
  [string[]]$Sites = @('iiclaw', 'kouk', 'jiuye', 'lange'),
  [switch]$SkipWeb
)

$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$outDir = Join-Path $root 'dist-desktop'
# 日志写到临时目录，不放进 dist-desktop（该目录只保留 exe / dmg 安装包）。
$log = Join-Path $env:TEMP 'release-desktop-windows.log'

$env:OPENTV_SKIP_WINDOWS_TOOLS = if ($env:OPENTV_SKIP_WINDOWS_TOOLS) { $env:OPENTV_SKIP_WINDOWS_TOOLS } else { '1' }
$env:OPENTV_TELEMETRY = '0'
$env:DO_NOT_TRACK = '1'
$env:OPENTV_UPDATE_CHANNEL = 'none'
$env:ELECTRON_MIRROR = if ($env:ELECTRON_MIRROR) { $env:ELECTRON_MIRROR } else { 'https://npmmirror.com/mirrors/electron/' }
$env:ELECTRON_BUILDER_BINARIES_MIRROR = if ($env:ELECTRON_BUILDER_BINARIES_MIRROR) { $env:ELECTRON_BUILDER_BINARIES_MIRROR } else { 'https://npmmirror.com/mirrors/electron-builder-binaries/' }

$allSites = @{
  iiclaw = @{ url='https://www.iiclaw.cn';          slug='iiclaw-opentv'; appId='cn.iiclaw.opentv'; scheme='iiclaw-opentv'; exe='iiclaw-drama'; prefix='IiclawDrama'; desktop='opentv'; shortcut='剪创客视频' }
  kouk   = @{ url='https://kouk.hezuo123.cn';       slug='kouk-opentv';   appId='cn.kouk.opentv';   scheme='kouk-opentv';   exe='kouk';        prefix='Kouk';        desktop=''; shortcut='扣克AI漫影' }
  jiuye  = @{ url='https://www.jiuyeyingxiang.com'; slug='jiuye-opentv';  appId='cn.jiuye.opentv';  scheme='jiuye-opentv';  exe='jiuye';       prefix='Jiuye';       desktop=''; shortcut='鳞虫Ai短剧' }
  lange  = @{ url='https://lange.hezuo123.cn';      slug='lange-opentv';  appId='cn.lange.opentv';  scheme='lange-opentv';  exe='lange';       prefix='Lange';       desktop=''; shortcut='浪歌Ai短视频' }
}

foreach ($s in $Sites) {
  if (-not $allSites.ContainsKey($s)) { throw "未知站点: $s（可选: $($allSites.Keys -join ', ')）" }
}

New-Item -ItemType Directory -Force -Path $outDir | Out-Null
function Say($m) {
  $line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $m
  Write-Host $line
  Add-Content -LiteralPath $log -Value $line -Encoding utf8
}
Set-Content -LiteralPath $log -Value "=== OpenTV 桌面端 Windows 打包 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') sites=$($Sites -join ',') ===" -Encoding utf8

$failed = ''
foreach ($key in $Sites) {
  $s = $allSites[$key]
  Say "==================== [$key] $($s.url) ===================="
  $env:OPENTV_BRAND_SITE_URL = $s.url
  $env:OPENTV_BRAND_SLUG = $s.slug
  $env:OPENTV_BRAND_APP_ID = $s.appId
  $env:OPENTV_BRAND_SCHEME = $s.scheme
  $env:OPENTV_BRAND_WIN_EXECUTABLE = $s.exe
  $env:OPENTV_BRAND_ARTIFACT_PREFIX = $s.prefix
  if ($s.desktop) { $env:OPENTV_BRAND_DESKTOP = $s.desktop } else { Remove-Item Env:OPENTV_BRAND_DESKTOP -ErrorAction SilentlyContinue }

  Push-Location $root
  try {
    # 先同步本站点品牌（写入 shared/brand.generated.json），再执行 Vite 构建，
    # 否则 web/dist 会被编译成「上一个站点」的品牌（标题/logo/文案串站）。
    $brandArgs = @('--site-url', $s.url, '--slug', $s.slug, '--app-id', $s.appId, '--scheme', $s.scheme, '--artifact-prefix', $s.prefix, '--win-executable', $s.exe, '--shortcut-name', $s.shortcut)
    if ($s.desktop) { $brandArgs += @('--desktop', $s.desktop) }
    node --experimental-strip-types scripts/branding-sync.mjs @brandArgs *>> $log
    if ($LASTEXITCODE -ne 0) { $failed = "$key (branding-sync)"; break }
    if (-not $SkipWeb) {
      npm run build *>> $log
      if ($LASTEXITCODE -ne 0) { $failed = "$key (web build)"; break }
    }
    Push-Location (Join-Path $root 'desktop')
    try {
      node scripts/build.mjs *>> $log
      if ($LASTEXITCODE -ne 0) { $failed = "$key (desktop build)"; break }
      node scripts/smoke-main.mjs *>> $log
      if ($LASTEXITCODE -ne 0) { $failed = "$key (smoke-main)"; break }
      node scripts/pack.mjs --win nsis --x64 --publish never *>> $log
      if ($LASTEXITCODE -ne 0) { $failed = "$key (electron-builder)"; break }
    } finally { Pop-Location }

    $brand = Get-Content (Join-Path $root 'shared\brand.generated.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $appVersion = (Get-Content (Join-Path $root 'desktop\package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
    $exe = Join-Path $root ('desktop\release\' + $brand.artifactPrefix + '-' + $appVersion + '-win-x64-setup.exe')
    if (-not (Test-Path -LiteralPath $exe)) { $failed = "$key (missing artifact $exe)"; break }
    $dest = Join-Path $outDir ($key + '-opentv-win-x64-setup.exe')
    Copy-Item -LiteralPath $exe -Destination $dest -Force
    $mb = [math]::Round((Get-Item -LiteralPath $dest).Length / 1MB, 1)
    Say "OK $key -> $dest ($mb MB) productName=$($brand.productName) shortcut=$($brand.shortcutName) exe=$($brand.winExecutableName) favicon=$($brand.siteFavicon)"
    # dist-desktop 只保留 exe / dmg：清理 blockmap、日志、yml 等其它文件，并删除 desktop\release 中间产物。
    Get-ChildItem -LiteralPath $outDir -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Extension -notin '.exe', '.dmg' } |
      Remove-Item -Force -ErrorAction SilentlyContinue
    foreach ($f in @($exe, ($exe + '.blockmap'), (Join-Path $root 'desktop\release\latest.yml'))) {
      if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
    }
  } finally { Pop-Location }
}

Say '==================== 恢复 iiclaw（opentv 端）品牌 ===================='
$env:OPENTV_BRAND_SITE_URL = 'https://www.iiclaw.cn'
$env:OPENTV_BRAND_SLUG = 'iiclaw-opentv'
$env:OPENTV_BRAND_APP_ID = 'cn.iiclaw.opentv'
$env:OPENTV_BRAND_SCHEME = 'iiclaw-opentv'
$env:OPENTV_BRAND_DESKTOP = 'opentv'
Remove-Item Env:OPENTV_BRAND_WIN_EXECUTABLE -ErrorAction SilentlyContinue
Remove-Item Env:OPENTV_BRAND_ARTIFACT_PREFIX -ErrorAction SilentlyContinue
Push-Location $root
try {
  node --experimental-strip-types scripts/branding-sync.mjs --site-url https://www.iiclaw.cn --slug iiclaw-opentv --app-id cn.iiclaw.opentv --scheme iiclaw-opentv --desktop opentv *>> $log
} finally { Pop-Location }

if ($failed) { Say "RESULT: FAILED at $failed"; exit 1 }
Say "RESULT: OK ($($Sites -join ', '))"
