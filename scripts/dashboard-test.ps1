# Dashboard test: figures agree with the reports and books. Read-only.
$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3000/api'
$pw = ((Get-Content (Join-Path $PSScriptRoot '..\apps\api\.env') | Where-Object { $_ -match '^SEED_ADMIN_PASSWORD=' }) -replace '^SEED_ADMIN_PASSWORD=', '').Trim('"')
$c = Invoke-RestMethod "$base/auth/companies"
$h = @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username='admin'; password=$pw; companyId=$c[0].id; fyId=$c[0].years[0].id } | ConvertTo-Json)).token }
$results = @()
function Check($name, [scriptblock]$fn) {
  try { $d = & $fn; $script:results += [pscustomobject]@{ Test = $name; Result = 'PASS'; Detail = $d } }
  catch { $m = $_.ErrorDetails.Message; if ($m) { try { $m = (($m | ConvertFrom-Json).message) -join '; ' } catch {} } else { $m = $_.Exception.Message }; $script:results += [pscustomobject]@{ Test = $name; Result = 'FAIL'; Detail = $m } }
}
function Get-Api($path) { Invoke-RestMethod "$base$path" -Headers $h }
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Round2([double]$x) { [math]::Round($x, 2) }
function Sum($rows, $key) { Round2 ((@($rows) | ForEach-Object { [double]$_.$key } | Measure-Object -Sum).Sum) }

$d = Get-Api '/reports/dashboard'
$day = $d.today
Check 'four boxes present for the admin' {
  foreach ($k in 'tiles','cashBank') { Assert ($null -ne $d.$k) "missing $k" }
  "today $day; tiles: " + (($d.tiles | ForEach-Object { "$($_.label) $($_.value)" }) -join ', ')
}
Check 'sales today = sales register for today' {
  $r = (Get-Api "/reports/sales-register?from=$day&to=$day").rows
  $t = $d.tiles | Where-Object key -eq 'sales'
  Assert ((Sum $r 'net') -eq [double]$t.value -and @($r).Count -eq $t.count) "register $(Sum $r 'net') / $(@($r).Count) bills vs tile $($t.value) / $($t.count)"
  "₹ $($t.value), $($t.count) bills"
}
Check 'cash & bank = cash book closing balances' {
  $bad = @()
  foreach ($a in $d.cashBank) {
    $cb = Get-Api "/books/cashbook?accountId=$($a.id)&to=$day"
    if ([double]$cb.closing -ne [double]$a.balance) { $bad += "$($a.name): book $($cb.closing) vs $($a.balance)" }
  }
  Assert (-not $bad) ($bad -join '; ')
  ($d.cashBank | ForEach-Object { "$($_.name) $($_.balance)" }) -join ', '
}
Check 'a past date shows that day' {
  $p = Get-Api "/reports/dashboard?on=$(([datetime]$day).AddDays(-1).ToString('yyyy-MM-dd'))"
  Assert ($p.today -eq ([datetime]$day).AddDays(-1).ToString('yyyy-MM-dd')) "today = $($p.today)"
  "yesterday's sales ₹ $(($p.tiles | Where-Object key -eq 'sales').value)"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
