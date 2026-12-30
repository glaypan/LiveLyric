param(
  [switch]$StopOnFail
)

# 跑 tests/ 下全部回归：每项自己给出 RESULT 与非零退出码，这里只做汇总。
# 用法：pwsh -File tools\test.ps1    （有任何 FAIL → 退出码 1，可直接进 CI / 发版前卡口）
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$files = Get-ChildItem (Join-Path $root 'tests\_test_*.js') | Sort-Object Name
if (-not $files) { throw 'tests 下没有 _test_*.js' }

$rows = @()
foreach ($f in $files) {
  $out = & node $f.FullName 2>&1
  $code = $LASTEXITCODE
  $verdict = ($out | Where-Object { $_ -match 'RESULT' } | Select-Object -Last 1)
  $rows += [pscustomobject]@{ Test = $f.Name; Exit = $code; Line = ($verdict -replace '^RESULT\s*', '') }
  if ($code -ne 0 -and $StopOnFail) { break }
}

$rows | Format-Table -AutoSize | Out-String -Width 200 | Write-Output
$bad = $rows | Where-Object { $_.Exit -ne 0 }
if ($bad) {
  Write-Output ("失败：" + ($bad.Test -join ', '))
  exit 1
}
Write-Output ("全部通过：{0}/{0}" -f $rows.Count)
exit 0
