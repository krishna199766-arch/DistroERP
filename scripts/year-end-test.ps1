# Year end on a throw-away copy of the database (the real data is never touched):
# copies distro_erp to distro_erp_yetest, runs a second API on port 3011 against it with YEAR_END_ANY_TIME=true,
# closes the year, checks the next year's books, reopens, then drops the copy. Needs a built API (apps/api/dist).
$ErrorActionPreference = 'Stop'
$api = Join-Path $PSScriptRoot '..\apps\api'
$envLines = Get-Content (Join-Path $api '.env')
function Get-EnvValue($name) { $l = $envLines | Where-Object { $_ -match "^$name=" } | Select-Object -First 1; if ($l) { ($l -replace "^$name=", '').Trim('"') } else { '' } }
$url = Get-EnvValue 'DATABASE_URL'
$pw = Get-EnvValue 'SEED_ADMIN_PASSWORD'
$pgBin = Get-EnvValue 'PG_BIN'
if (-not $pgBin) { $pgBin = (Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName + '\bin' }
$m = [regex]::Match($url, 'postgresql://([^:]+):([^@]+)@([^:/]+):(\d+)/([^?]+)')
$env:PGPASSWORD = [uri]::UnescapeDataString($m.Groups[2].Value)
$pgArgs = @('-U', $m.Groups[1].Value, '-h', $m.Groups[3].Value, '-p', $m.Groups[4].Value)
$src = $m.Groups[5].Value; $copy = 'distro_erp_yetest'
$dump = Join-Path $env:TEMP 'distro_yetest.dump'

& "$pgBin\dropdb.exe" @pgArgs --if-exists $copy
& "$pgBin\createdb.exe" @pgArgs $copy
& "$pgBin\pg_dump.exe" @pgArgs -Fc -f $dump $src
& "$pgBin\pg_restore.exe" @pgArgs -d $copy --no-owner $dump
Remove-Item $dump

$env:DATABASE_URL = $url.Replace("/$src", "/$copy"); $env:PORT = '3011'; $env:YEAR_END_ANY_TIME = 'true'; $env:BACKUP_AUTO = 'false'
$proc = Start-Process node -ArgumentList 'dist/main.js' -WorkingDirectory $api -PassThru -WindowStyle Hidden
Remove-Item Env:YEAR_END_ANY_TIME, Env:PORT, Env:BACKUP_AUTO; $env:DATABASE_URL = $url
$base = 'http://localhost:3011/api'
for ($i = 0; $i -lt 30; $i++) { try { $null = Invoke-RestMethod "$base/health"; break } catch { Start-Sleep 1 } }

$results = @()
function Check($name, [scriptblock]$fn) {
  try { $d = & $fn; $script:results += [pscustomobject]@{ Test = $name; Result = 'PASS'; Detail = $d } }
  catch { $e = $_.ErrorDetails.Message; if ($e) { try { $e = (($e | ConvertFrom-Json).message) -join '; ' } catch {} } else { $e = $_.Exception.Message }; $script:results += [pscustomobject]@{ Test = $name; Result = 'FAIL'; Detail = $e } }
}
function Login($fyId) {
  $c = Invoke-RestMethod "$base/auth/companies"
  $y = if ($fyId) { $fyId } else { ($c[0].years | Sort-Object name | Select-Object -First 1).id }
  @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username = 'admin'; password = $pw; companyId = $c[0].id; fyId = $y } | ConvertTo-Json)).token }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }

try {
  $h = Login
  # Year end refuses to close with a stock count in draft (the sample data leaves one for the user to count).
  # This is a throw-away copy, so its drafts are cancelled first, as the user would before closing.
  $drafts = @((Invoke-RestMethod "$base/stock-counts?status=DRAFT" -Headers $h))
  foreach ($d in $drafts) { $null = Invoke-RestMethod "$base/stock-counts/$($d.id)/cancel" -Method Post -Headers $h -ContentType 'application/json' -Body '{}' }
  $bs0 = Invoke-RestMethod "$base/books/balance-sheet" -Headers $h
  $pl0 = Invoke-RestMethod "$base/books/profit-loss" -Headers $h
  $close = $null
  Check 'close the year: next year opened, P&L ledgers moved to Profit & Loss A/c, year locked' {
    $script:close = Invoke-RestMethod "$base/closing/year-end/close" -Method Post -Headers $h
    $s = Invoke-RestMethod "$base/closing/status" -Headers $h
    Assert ($s.year.isClosed -and $s.next) 'not closed / no next year'
    "$(if ($drafts.Count) { "$($drafts.Count) draft count(s) cancelled on the copy; " })$($close.closed) closed → $($close.nextYear.name); ₹ $($close.transferredToReserves) of ledger profit to reserves (net profit ₹ $($close.netProfit) incl. stock)"
  }
  Check 'closed year refuses changes; its own reports are unchanged' {
    $x = try { Invoke-RestMethod "$base/closing/lock" -Method Post -Headers $h -ContentType 'application/json' -Body '{"upto":null}' | Out-Null; 'allowed' } catch { (($_.ErrorDetails.Message | ConvertFrom-Json).message) }
    $pl = Invoke-RestMethod "$base/books/profit-loss" -Headers $h
    $bs = Invoke-RestMethod "$base/books/balance-sheet" -Headers $h
    Assert ($x -ne 'allowed') 'lock change allowed'
    Assert ($pl.netProfit -eq $pl0.netProfit -and $bs.balanced -and $bs.totalAssets -eq $bs0.totalAssets) "P&L $($pl.netProfit) vs $($pl0.netProfit); BS $($bs.totalAssets) vs $($bs0.totalAssets)"
    "unlock: $x; P&L ₹ $($pl.netProfit) and balance sheet ₹ $($bs.totalAssets) as before"
  }
  Check 'next year: balance sheet balances, carries reserves and stock, P&L starts at zero' {
    $h2 = Login $close.nextYear.id
    $bs = Invoke-RestMethod "$base/books/balance-sheet" -Headers $h2
    $pl = Invoke-RestMethod "$base/books/profit-loss" -Headers $h2
    $tb = Invoke-RestMethod "$base/books/trial-balance" -Headers $h2
    Assert $bs.balanced "BS liabilities $($bs.totalLiabilities) vs assets $($bs.totalAssets)"
    Assert ([math]::Abs($pl.netProfit) -lt 0.01 -and $pl.openingStock.value -eq $pl0.closingStock.value) "P&L $($pl.netProfit), opening stock $($pl.openingStock.value) vs $($pl0.closingStock.value)"
    Assert $tb.balanced 'trial balance'
    $res = ($bs.liabilities | ForEach-Object { $_.ledgers } | Where-Object { $_.name -like 'Profit*' -or $_.name -like 'Stock built*' } | ForEach-Object { "$($_.name) ₹ $($_.amount)" }) -join ', '
    "$($close.nextYear.name): BS ₹ $($bs.totalAssets) balanced; opening stock ₹ $($pl.openingStock.value); $res"
  }
  Check 'reopen the year: closing entry removed, year editable again' {
    $id = (Invoke-RestMethod "$base/closing/status" -Headers $h).year.id
    $r = Invoke-RestMethod "$base/closing/year-end/$id/reopen" -Method Post -Headers $h
    $s = Invoke-RestMethod "$base/closing/status" -Headers $h
    Assert (-not $s.year.isClosed -and -not $s.closingEntry) 'still closed'
    $h2 = Login $close.nextYear.id
    $bs = Invoke-RestMethod "$base/books/balance-sheet" -Headers $h2
    Assert $bs.balanced 'next year BS after reopen'
    $earlier = ($bs.liabilities | ForEach-Object { $_.ledgers } | Where-Object name -like 'Profit of earlier*').amount
    "reopened $($r.reopened); next year shows profit of earlier years (not yet closed) ₹ $earlier, still balanced"
  }
}
finally {
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  Start-Sleep 1
  & "$pgBin\dropdb.exe" @pgArgs --if-exists --force $copy
  Remove-Item Env:PGPASSWORD
}
$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
