# Branch / head-office sync (module 32) with two DistroERP servers:
# the running API (port 3000, the real database) acts as head office; a second API on port 3012 runs on a throw-away
# copy of the database (distro_erp_synctest) and acts as a branch. Checks masters coming down, the branch refusing
# head-office changes, bills going up, cancel, working offline with a queue, wrong key, switched-off branch, stale
# documents and conflict logging. Afterwards the test branch and everything it sent are removed from head office,
# the role and the changed price are put back, and the copy is dropped. Needs a built API (apps/api/dist).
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
$src = $m.Groups[5].Value; $copy = 'distro_erp_synctest'
$dump = Join-Path $env:TEMP 'distro_synctest.dump'
function Sql($db, $q) { (& "$pgBin\psql.exe" @pgArgs -d $db -t -A -c $q) }

$hq = 'http://localhost:3000/api'
$br = 'http://localhost:3012/api'
$null = Invoke-RestMethod "$hq/health"

& "$pgBin\dropdb.exe" @pgArgs --if-exists $copy
& "$pgBin\createdb.exe" @pgArgs $copy
& "$pgBin\pg_dump.exe" @pgArgs -Fc -f $dump $src
& "$pgBin\pg_restore.exe" @pgArgs -d $copy --no-owner $dump
Remove-Item $dump
# The copy starts as a plain company (whatever the real one is), with no branches of its own.
$null = Sql $copy 'UPDATE "SyncConfig" SET role = ''STANDALONE'', "hqUrl" = NULL, "branchCode" = NULL, "branchKey" = NULL, "pullVersion" = NULL, "lastPullAt" = NULL, "collectedUpto" = NULL; DELETE FROM "SyncOutbox"; DELETE FROM "BranchDoc"; DELETE FROM "BranchStock"; DELETE FROM "BranchOutstanding"; DELETE FROM "SyncBranch";'

$env:DATABASE_URL = $url.Replace("/$src", "/$copy"); $env:PORT = '3012'; $env:BACKUP_AUTO = 'false'; $env:SYNC_AUTO = 'false'
$proc = Start-Process node -ArgumentList 'dist/main.js' -WorkingDirectory $api -PassThru -WindowStyle Hidden
Remove-Item Env:PORT, Env:BACKUP_AUTO, Env:SYNC_AUTO; $env:DATABASE_URL = $url
for ($i = 0; $i -lt 30; $i++) { try { $null = Invoke-RestMethod "$br/health"; break } catch { Start-Sleep 1 } }

$results = @()
function Check($name, [scriptblock]$fn) {
  try { $d = & $fn; $script:results += [pscustomobject]@{ Test = $name; Result = 'PASS'; Detail = $d } }
  catch { $e = $_.ErrorDetails.Message; if ($e) { try { $e = (($e | ConvertFrom-Json).message) -join '; ' } catch {} } else { $e = $_.Exception.Message }; $script:results += [pscustomobject]@{ Test = $name; Result = 'FAIL'; Detail = $e } }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Login($base) {
  $c = Invoke-RestMethod "$base/auth/companies"
  $y = ($c[0].years | Sort-Object name -Descending | Select-Object -First 1).id
  @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username = 'admin'; password = $pw; companyId = $c[0].id; fyId = $y } | ConvertTo-Json)).token }
}
function Call($base, $h, $method, $path, $body) {
  if ($null -ne $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) }
  else { Invoke-RestMethod "$base$path" -Method $method -Headers $h }
}
# Status code and message of a call that should be refused.
function Refused([scriptblock]$fn) {
  try { & $fn | Out-Null; return $null } catch { $msg = $_.ErrorDetails.Message; try { $msg = (($msg | ConvertFrom-Json).message) -join '; ' } catch {}; return [pscustomobject]@{ code = [int]$_.Exception.Response.StatusCode; message = $msg } }
}

$hh = Login $hq
$bh = Login $br
$today = (Get-Date).ToString('yyyy-MM-dd')
$code = 'T' + (Get-Date -Format 'HHmmss')
$roleBefore = (Call $hq $hh GET '/sync/status').role
$branch = $null; $key = $null
$product = (Call $hq $hh GET '/masters/products?q=Vanilla').rows[0]
$rateBefore = [double]$product.saleRate
$altBefore = $product.altName
$sale1 = $null; $sale2 = $null
function BranchSale($qty) {
  $p = (Call $br $bh GET '/sales/products') | Where-Object id -eq $product.id
  $b = (Call $br $bh GET "/sales/batches?productId=$($product.id)") | Sort-Object { -[double]$_.qty } | Select-Object -First 1
  $cash = (Call $br $bh GET '/sales/customers') | Where-Object code -eq 'CASH'
  Call $br $bh POST '/sales' @{ docDate = $today; customerId = $cash.id; billType = 'CASH'; lines = @(@{ productId = $p.id; batchId = $b.batchId; qty = $qty; rate = [math]::Min([double]$p.mrp, 20) }) }
}
function HqBranchRow { (Call $hq $hh GET "/sync/reports/sales?from=$today&to=$today").rows | Where-Object code -eq $code }

try {
  Check 'head office: make it the head office and add a branch (key shown once, stored only as a hash)' {
    if ($roleBefore -ne 'HQ') { $null = Call $hq $hh POST '/sync/role' @{ role = 'HQ' } }
    $script:branch = Call $hq $hh POST '/sync/branches' @{ code = $code; name = 'Sync test outlet' }
    $script:key = $branch.key
    $stored = Sql $src "SELECT ""keyHash"" FROM ""SyncBranch"" WHERE code = '$code'"
    Assert ($key.Length -ge 24 -and $stored -ne $key -and $stored.Length -eq 64) 'key not hashed'
    $dup = Refused { Call $hq $hh POST '/sync/branches' @{ code = $code; name = 'again' } }
    Assert ($dup.code -eq 400) 'duplicate code allowed'
    "branch $code added; duplicate refused: $($dup.message)"
  }
  Check 'wrong key and unknown branch are refused by head office' {
    $a = Refused { Invoke-RestMethod "$hq/sync/hq/hello" -Headers @{ 'X-Branch-Code' = $code; 'X-Branch-Key' = 'wrong-key' } }
    $b = Refused { Invoke-RestMethod "$hq/sync/hq/masters" -Headers @{ 'X-Branch-Code' = 'NOSUCH'; 'X-Branch-Key' = $key } }
    $c = Refused { Call $br $bh POST '/sync/connect' @{ hqUrl = $hq; branchCode = $code; branchKey = 'wrong-key' } }
    Assert ($a.code -eq 401 -and $b.code -eq 401 -and $c.code -eq 400) "codes $($a.code) $($b.code) $($c.code)"
    "401: $($a.message) | connect: $($c.message)"
  }
  Check 'branch connects: first sync pulls the masters and sends stock and outstanding' {
    $r = Call $br $bh POST '/sync/connect' @{ hqUrl = $hq; branchCode = $code; branchKey = $key; sendFrom = $today; autoMinutes = 0 }
    Assert $r.first.ok "first sync: $($r.first.message)"
    $s = Call $hq $hh GET '/sync/status'
    $row = $s.branches | Where-Object code -eq $code
    Assert ($row.lastPushAt -and $row.mastersUpToDate) 'head office does not see the branch up to date'
    $st = (Call $hq $hh GET '/sync/reports/stock').outlets
    Assert ($st -contains $code) 'no stock column for the branch'
    $bs = Call $br $bh GET '/sync/status'
    Assert ($bs.role -eq 'BRANCH' -and -not $bs.hasKey -eq $false) 'branch status'
    "connected to $($r.connectedTo) as $($r.branch); $($r.first.pulled); $($r.first.sent) document(s) sent; queue $($bs.queue.pending)"
  }
  Check 'price changed at head office reaches the branch on the next sync' {
    $script:newRate = $rateBefore - 0.5
    $null = Call $hq $hh PUT "/masters/products/$($product.id)" @{ saleRate = $newRate }
    $r = Call $br $bh POST '/sync/now'
    Assert $r.ok "sync: $($r.message)"
    $p = Call $br $bh GET "/masters/products/$($product.id)"
    Assert ([double]$p.saleRate -eq $newRate) "branch rate $($p.saleRate), want $newRate"
    "$($product.name): ₹ $rateBefore → ₹ $newRate at the branch ($($r.pulled))"
  }
  Check 'branch cannot change head-office masters or prices, but can set its own rack and stock levels' {
    $a = Refused { Call $br $bh PUT "/masters/products/$($product.id)" @{ saleRate = 1 } }
    $b = Refused { Call $br $bh POST '/masters/manufacturers' @{ code = "X$code"; name = 'Branch mfr' } }
    $lvl = (Call $br $bh GET '/masters/priceLevels').rows[0]
    $c = Refused { Call $br $bh PUT "/price-lists/$($lvl.id)" @{ rates = @() } }
    Assert ($a.code -eq 403 -and $b.code -eq 403) "codes $($a.code) $($b.code)"
    $ok = Call $br $bh PUT "/masters/products/$($product.id)" @{ rackNo = 'BR-7'; reorderLevel = 12 }
    Assert ($ok.rackNo -eq 'BR-7') 'rack not saved'
    "refused: $($a.message) | price list: $(if ($c) { $c.code } else { 'n/a' }) | rack BR-7 saved"
  }
  Check 'the branch rack survives the next masters change from head office' {
    $null = Call $hq $hh PUT "/masters/products/$($product.id)" @{ rackNo = 'HQ-1' }
    $null = Call $hq $hh PUT "/masters/products/$($product.id)" @{ saleRate = $rateBefore - 0.25 }
    $r = Call $br $bh POST '/sync/now'
    $p = Call $br $bh GET "/masters/products/$($product.id)"
    Assert ($r.ok -and $p.rackNo -eq 'BR-7' -and [double]$p.saleRate -eq ($rateBefore - 0.25)) "rack $($p.rackNo), rate $($p.saleRate)"
    "rate ₹ $($p.saleRate) taken, rack stays $($p.rackNo)"
  }
  Check 'a bill made at the branch shows in head office''s consolidated sales' {
    $before = HqBranchRow
    $script:sale1 = BranchSale 2
    $r = Call $br $bh POST '/sync/now'
    $after = HqBranchRow
    Assert ($r.ok -and $after.bills -eq $before.bills + 1 -and [math]::Abs($after.sales - $before.sales - [double]$sale1.netAmount) -lt 0.01) "bills $($before.bills) → $($after.bills), sales $($before.sales) → $($after.sales)"
    $items = (Call $hq $hh GET "/sync/reports/items?from=$today&to=$today").rows | Where-Object code -eq $product.code
    Assert ($items.byOutlet.$code.qty -ge 2) 'item sales by outlet'
    "$($sale1.docNo) ₹ $($sale1.netAmount) → head office: $code $($after.bills) bill(s), ₹ $($after.sales)"
  }
  Check 'cancelling the bill at the branch takes it out at head office' {
    $before = HqBranchRow
    $null = Call $br $bh POST "/sales/$($sale1.id)/cancel" @{ reason = 'sync test' }
    $r = Call $br $bh POST '/sync/now'
    $after = HqBranchRow
    $st = Sql $src "SELECT d.status FROM ""BranchDoc"" d JOIN ""SyncBranch"" b ON b.id = d.""branchId"" WHERE b.code = '$code' AND d.""docNo"" = '$($sale1.docNo)'"
    Assert ($r.ok -and $st -eq 'CANCELLED' -and $after.bills -eq $before.bills - 1) "status $st, bills $($before.bills) → $($after.bills)"
    "$($sale1.docNo) CANCELLED at head office; bills $($before.bills) → $($after.bills)"
  }
  Check 'head office unreachable: the branch keeps billing and queues; everything goes once it is back' {
    $null = Sql $copy "UPDATE ""SyncConfig"" SET ""hqUrl"" = 'http://localhost:3999/api'"
    try {
      $script:sale2 = BranchSale 1
      $r = Call $br $bh POST '/sync/now'
      $s = Call $br $bh GET '/sync/status'
      $q = (Call $br $bh GET '/sync/queue') | Where-Object docNo -eq $sale2.docNo
    } finally { $null = Sql $copy "UPDATE ""SyncConfig"" SET ""hqUrl"" = '$hq'" }
    Assert (-not $r.ok -and $r.pending -ge 1 -and $s.lastError -and $q.attempts -ge 1) "ok $($r.ok), pending $($r.pending), lastError $($s.lastError), queued $($q.docNo) tries $($q.attempts)"
    $msg = $r.message
    $before = HqBranchRow
    $r2 = Call $br $bh POST '/sync/now'
    $after = HqBranchRow
    $s2 = Call $br $bh GET '/sync/status'
    Assert ($r2.ok -and $r2.pending -eq 0 -and -not $s2.lastError -and $after.bills -eq $before.bills + 1) "after: ok $($r2.ok), pending $($r2.pending), bills $($before.bills) → $($after.bills)"
    "offline: $msg | back: $($r2.sent) sent, queue empty"
  }
  Check 'an older copy of a bill arriving late is ignored (newer kept, logged)' {
    $doc = @{ type = 'SALE'; docNo = $sale2.docNo; docDate = $today; partyName = 'Old copy'; taxable = 1; tax = 0; net = 1; status = 'SAVED'; version = '2001-01-01T00:00:00Z'; lines = @() }
    $r = Invoke-RestMethod "$hq/sync/hq/push" -Method Post -ContentType 'application/json' -Headers @{ 'X-Branch-Code' = $code; 'X-Branch-Key' = $key } -Body (@{ docs = @($doc) } | ConvertTo-Json -Depth 6)
    $net = Sql $src "SELECT d.net FROM ""BranchDoc"" d JOIN ""SyncBranch"" b ON b.id = d.""branchId"" WHERE b.code = '$code' AND d.""docNo"" = '$($sale2.docNo)'"
    $log = (Call $hq $hh GET '/sync/status').logs | Where-Object { $_.direction -eq 'RECEIVE' -and $_.branchCode -eq $code } | Select-Object -First 1
    Assert ($r.results[0].result -eq 'STALE' -and [double]$net -eq [double]$sale2.netAmount -and $log.conflicts.Count -ge 1) "result $($r.results[0].result), net $net"
    "STALE; head office keeps ₹ $net; logged: $($log.conflicts[0].rule)"
  }
  Check 'a master changed at the branch and at head office: head office wins, the conflict is logged' {
    # A change made at the branch behind the screens' back (e.g. an old import) after the last sync.
    $null = Sql $copy "UPDATE ""Product"" SET ""altName"" = 'BRANCH EDIT', ""updatedAt"" = now() + interval '5 seconds' WHERE id = $($product.id)"
    $null = Call $hq $hh PUT "/masters/products/$($product.id)" @{ saleRate = $rateBefore }
    Start-Sleep 6
    $r = Call $br $bh POST '/sync/now'
    $p = Call $br $bh GET "/masters/products/$($product.id)"
    $log = (Call $br $bh GET '/sync/status').logs | Where-Object direction -eq 'PULL' | Select-Object -First 1
    $c = $log.conflicts | Where-Object key -eq $product.code
    Assert ($r.ok -and $p.altName -ne 'BRANCH EDIT' -and [double]$p.saleRate -eq $rateBefore -and $c) "alt $($p.altName), rate $($p.saleRate), conflict $([bool]$c)"
    "$($product.code): $($c.rule) ($($c.detail))"
  }
  Check 'head office switches the branch off: its sync is refused; back on, it syncs again' {
    $null = Call $hq $hh POST "/sync/branches/$($branch.id)/active" @{ active = $false }
    $r = Call $br $bh POST '/sync/now'
    $null = Call $hq $hh POST "/sync/branches/$($branch.id)/active" @{ active = $true }
    $r2 = Call $br $bh POST '/sync/now'
    Assert (-not $r.ok -and $r.message -like '*switched this branch off*' -and $r2.ok) "off: $($r.message); on: $($r2.ok)"
    "off: $($r.message) | on again: synced"
  }
  Check 'new key: the old key stops working' {
    $old = $key
    $nk = Call $hq $hh POST "/sync/branches/$($branch.id)/key"
    $a = Refused { Invoke-RestMethod "$hq/sync/hq/hello" -Headers @{ 'X-Branch-Code' = $code; 'X-Branch-Key' = $old } }
    $b = Invoke-RestMethod "$hq/sync/hq/hello" -Headers @{ 'X-Branch-Code' = $code; 'X-Branch-Key' = $nk.key }
    Assert ($a.code -eq 401 -and $b.branch) 'key rotation'
    "old key 401, new key accepted ($($b.branch))"
  }
  Check 'consolidated reports at head office: sales, stock, outstanding include the branch; a branch cannot open them' {
    $s = Call $hq $hh GET "/sync/reports/sales?from=$today&to=$today"
    $o = Call $hq $hh GET '/sync/reports/outstanding'
    $x = Refused { Call $br $bh GET '/sync/reports/sales' }
    Assert (($s.rows.code -contains 'HQ') -and ($s.rows.code -contains $code) -and ($o.outlets.code -contains $code) -and $x.code -eq 400) "rows $($s.rows.code -join ','); branch: $($x.code)"
    "outlets: $($s.rows.code -join ', '); total ₹ $($s.total.netSales); branch refused: $($x.message)"
  }
  Check 'disconnect at the branch: masters are editable again there' {
    $null = Call $br $bh POST '/sync/disconnect'
    $p = Call $br $bh PUT "/masters/products/$($product.id)" @{ altName = 'local again' }
    Assert ($p.altName -eq 'local again') 'still locked'
    'branch standalone again; product edit allowed'
  }
}
finally {
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  try { $null = Call $hq $hh PUT "/masters/products/$($product.id)" @{ saleRate = $rateBefore; altName = $altBefore; rackNo = $product.rackNo } } catch { "could not restore $($product.code): $_" }
  if ($branch) {
    $null = Sql $src "DELETE FROM ""BranchDoc"" WHERE ""branchId"" = $($branch.id); DELETE FROM ""BranchStock"" WHERE ""branchId"" = $($branch.id); DELETE FROM ""BranchOutstanding"" WHERE ""branchId"" = $($branch.id); DELETE FROM ""SyncLog"" WHERE ""branchCode"" = '$code'; DELETE FROM ""SyncBranch"" WHERE id = $($branch.id);"
  }
  if ($roleBefore -ne 'HQ') { try { $null = Call $hq $hh POST '/sync/role' @{ role = $roleBefore } } catch { "could not restore the role: $_" } }
  Start-Sleep 1
  & "$pgBin\dropdb.exe" @pgArgs --if-exists --force $copy
  Remove-Item Env:PGPASSWORD
}
$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
