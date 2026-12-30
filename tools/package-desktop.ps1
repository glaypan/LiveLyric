param(
  [string]$Version,           # 默认取 desktop/package.json 的 version
  [switch]$NoZip
)

# 把 Electron 26 运行时 + desktop/ 壳 + llengine.exe + LiveLyric.html 拼成可直接双击的绿色包。
# 不用 electron-builder / electron-packager：两者要联网装依赖，这里全是本机已有文件，零新依赖。
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path $root 'desktop'
$engineExe = Join-Path $root 'engine\target\release\llengine.exe'
$elecDist = Join-Path $desktop 'node_modules\electron\dist'

if (-not $Version) {
  $Version = (Get-Content (Join-Path $desktop 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
}
if (-not (Test-Path -LiteralPath $engineExe)) { throw "缺少引擎：$engineExe（先 cd engine; cargo build --release）" }
if (-not (Test-Path -LiteralPath $elecDist)) { throw "缺少 Electron 运行时：$elecDist（先 cd desktop; npm i）" }

$name = "LiveLyric-Desktop-v$Version-win-x64"
$distDir = Join-Path $root 'dist'
$stage = Join-Path $distDir $name
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

# 1. Electron 运行时（debug.log 是运行时垃圾，不带）
Copy-Item -Path (Join-Path $elecDist '*') -Destination $stage -Recurse -Force
Remove-Item -LiteralPath (Join-Path $stage 'debug.log') -Force -ErrorAction SilentlyContinue
# 2. 用我们的 app 顶掉默认 app
Remove-Item -LiteralPath (Join-Path $stage 'resources\default_app.asar') -Force -ErrorAction SilentlyContinue
# 3. exe 改名（Electron 不要求叫 electron.exe）
Rename-Item -LiteralPath (Join-Path $stage 'electron.exe') -NewName 'LiveLyric.exe'

$res = Join-Path $stage 'resources'
New-Item -ItemType Directory -Path (Join-Path $res 'app') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $res 'engine') -Force | Out-Null

# 4. 桌面壳
foreach ($f in 'main.js','preload.js','package.json') {
  Copy-Item -LiteralPath (Join-Path $desktop $f) -Destination (Join-Path $res 'app') -Force
}
Copy-Item -LiteralPath (Join-Path $desktop 'mixer') -Destination (Join-Path $res 'app\mixer') -Recurse -Force

# 5. 引擎 + 页面服务 + 单文件页面
Copy-Item -LiteralPath $engineExe -Destination (Join-Path $res 'engine\llengine.exe') -Force
Copy-Item -LiteralPath (Join-Path $root 'LiveLyricServer.js') -Destination $res -Force
Copy-Item -LiteralPath (Join-Path $root 'LiveLyric.html') -Destination $res -Force

# 6. 启动说明
$readme = @"
LiveLyric 桌面版 v$Version（Windows x64 绿色包）

双击 LiveLyric.exe 启动：脚本会自动起页面服务（127.0.0.1:17321，被占用则往上找）、
起音频引擎 llengine.exe，并用 ws://127.0.0.1:17322 把播放位置广播给歌词页。

第一次用：
1. 主窗（控制台）时间码源选「网络桥」，地址 ws://127.0.0.1:17322。
2. 调音台窗点「加载音轨」，选 wav/aiff/flac/mp3/m4a。
3. 每轨选设备端点与通道对，然后 ■ ▶ ⏸。

说明：
- 音频引擎取不到设备时，调音台会显示「引擎未在线」，此时歌词功能仍可单独使用。
- 需要 ASIO：本包内置的引擎已带 ASIO 支持，设环境变量 LL_HOST=asio 再启动即可。
- 数据（歌词、工程、缓存）仍存在浏览器 local storage 里，换机器请用工程导出/导入。
"@
Set-Content -LiteralPath (Join-Path $stage '启动说明.txt') -Value $readme -Encoding UTF8

# 7. 清单与校验
$files = Get-ChildItem $stage -Recurse -File
$bytes = ($files | Measure-Object Length -Sum).Sum
Write-Output ("staged: {0}" -f $stage)
Write-Output ("files : {0}  bytes: {1:N0}" -f $files.Count, $bytes)

if (-not $NoZip) {
  $zip = Join-Path $distDir "$name.zip"
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
  Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
  $zi = Get-Item -LiteralPath $zip
  $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
  Write-Output ("zip   : {0} ({1:N0} bytes)" -f $zi.Name, $zi.Length)
  Write-Output ("sha256: {0}" -f $hash)
}
