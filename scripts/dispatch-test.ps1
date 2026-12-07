# Dispatch & logistics (36): pending list, pick slip, trip (load sheet) through checking, sending, delivery and closing.
# Cancels the bills / challan it makes at the end.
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
function Send($method, $path, $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 6) }
function Refused($status, [scriptblock]$fn) {
  try { & $fn | Out-Null; throw 'expected the request to be refused' }
  catch { if ($_.Exception.Message -eq 'expected the request to be refused') { throw }
          $code = [int]$_.Exception.Response.StatusCode; if ($code -ne $status) { throw "got HTTP $code, expected $status" }
          (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; ' }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }

$today = (Get-Date).ToString('yyyy-MM-dd')
$ganesh = (Get-Api '/sales/customers') | Where-Object code -eq 'C00001'
$vanilla = (Get-Api '/sales/products') | Where-Object name -like 'Vanilla*'
$vb = (Get-Api "/sales/batches?productId=$($vanilla.id)") | Where-Object { -not $_.expiryDate -or [datetime]$_.expiryDate -gt (Get-Date).AddDays(60) } | Sort-Object { -[double]$_.qty } | Select-Object -First 1
$bill = { Send Post '/sales' @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 2; rate = 20 }) } }
$b1 = & $bill; $b2 = & $bill
$dc = Send Post '/delivery-challans' @{ docDate = $today; customerId = $ganesh.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 2; rate = 20 }) }
$trip = $null

Check 'bills and challans waiting to go out are listed' {
  $p = Get-Api '/dispatch/pending'
  $mine = $p | Where-Object { ($_.sourceType -eq 'SALE' -and $_.sourceId -in @($b1.id, $b2.id)) -or ($_.sourceType -eq 'DELIVERY_CHALLAN' -and $_.sourceId -eq $dc.id) }
  Assert (@($mine).Count -eq 3) "found $(@($mine).Count) of 3"
  "$(@($p).Count) pending; mine: $(($mine | ForEach-Object docNo) -join ', ')"
}
Check 'pick slip by rack adds up the three documents' {
  $s = Get-Api "/dispatch/pick-slip?docs=SALE:$($b1.id),SALE:$($b2.id),DC:$($dc.id)&by=rack"
  $row = $s.rows | Where-Object { $_.product -eq $vanilla.name -and $_.batchNo -eq $vb.batchNo }
  Assert ($row.total -eq 6 -and $row.docs -like "*$($dc.docNo)*") "total $($row.total), docs $($row.docs)"
  $byDoc = Get-Api "/dispatch/pick-slip?docs=SALE:$($b1.id),SALE:$($b2.id),DC:$($dc.id)&by=document"
  "$($vanilla.name) $($vb.batchNo): 6 from $($row.docs) (rack '$($row.rack)'); by document $(@($byDoc.rows).Count) lines"
}
Check 'trip made: documents leave the pending list; a second trip for them is refused' {
  $script:trip = Send Post '/dispatch' @{ docDate = $today; vehicleNo = 'tn 09 ab 4321'; driverName = 'Murugan'; deliveryBy = 'Ravi'; route = 'North'; items = @(@{ sourceType = 'SALE'; sourceId = $b1.id }, @{ sourceType = 'SALE'; sourceId = $b2.id }, @{ sourceType = 'DELIVERY_CHALLAN'; sourceId = $dc.id }) }
  Assert ($trip.docNo -like 'DS/*' -and $trip.status -eq 'PLANNED' -and @($trip.items).Count -eq 3) "$($trip.docNo) $($trip.status)"
  $p = Get-Api '/dispatch/pending'
  Assert (-not ($p | Where-Object { $_.sourceType -eq 'SALE' -and $_.sourceId -eq $b1.id })) 'still pending'
  $x = Refused 400 { Send Post '/dispatch' @{ docDate = $today; items = @(@{ sourceType = 'SALE'; sourceId = $b1.id }) } }
  "$($trip.docNo) vehicle $($trip.vehicleNo), ₹ $($trip.totals.amount); again: $x"
}
Check 'a bill on a trip cannot be cancelled' { Refused 400 { Send Post "/sales/$($b1.id)/cancel" @{} } }
Check 'checking: loading needs every document ticked; then loaded with packages' {
  $a = Refused 400 { Send Post "/dispatch/$($trip.id)/load" @{ items = @(@{ id = $trip.items[0].id; checked = $true }) } }
  $b = Refused 400 { Send Post "/dispatch/$($trip.id)/send" @{} }
  $items = @($trip.items | ForEach-Object { @{ id = $_.id; checked = $true; packages = 2 } })
  $script:trip = Send Post "/dispatch/$($trip.id)/load" @{ items = $items }
  Assert ($trip.status -eq 'LOADED' -and $trip.totals.packages -eq 6) "$($trip.status) pkgs $($trip.totals.packages)"
  "not all ticked: $a | send before loading: $b | loaded, 6 packages"
}
Check 'sent out; deliveries need a reason when not delivered; nothing collected on an undelivered bill' {
  $script:trip = Send Post "/dispatch/$($trip.id)/send" @{}
  Assert ($trip.status -eq 'OUT') $trip.status
  $i1 = $trip.items | Where-Object sourceId -eq $b1.id | Where-Object sourceType -eq 'SALE'
  $i2 = $trip.items | Where-Object sourceId -eq $b2.id | Where-Object sourceType -eq 'SALE'
  $i3 = $trip.items | Where-Object sourceType -eq 'DELIVERY_CHALLAN'
  $a = Refused 400 { Send Post "/dispatch/$($trip.id)/deliver" @{ items = @(@{ id = $i2.id; status = 'NOT_DELIVERED' }) } }
  $b = Refused 400 { Send Post "/dispatch/$($trip.id)/close" @{} }
  $script:trip = Send Post "/dispatch/$($trip.id)/deliver" @{ items = @(
    @{ id = $i1.id; status = 'DELIVERED'; receivedBy = 'Owner'; collected = 47 },
    @{ id = $i2.id; status = 'NOT_DELIVERED'; reason = 'Shop closed' },
    @{ id = $i3.id; status = 'DELIVERED'; receivedBy = 'Counter staff' }) }
  Assert ($trip.totals.collected -eq 47) "collected $($trip.totals.collected)"
  "no reason: $a | close too early: $b | 2 delivered, 1 not, ₹ 47 collected"
}
Check 'closed: the undelivered bill is back on the pending list, the delivered one is not' {
  $script:trip = Send Post "/dispatch/$($trip.id)/close" @{}
  Assert ($trip.status -eq 'CLOSED') $trip.status
  $p = Get-Api '/dispatch/pending'
  Assert ($p | Where-Object { $_.sourceType -eq 'SALE' -and $_.sourceId -eq $b2.id }) 'undelivered not back'
  Assert (-not ($p | Where-Object { $_.sourceType -eq 'SALE' -and $_.sourceId -eq $b1.id })) 'delivered came back'
  $x = Refused 400 { Send Post "/dispatch/$($trip.id)/cancel" @{} }
  "$($b2.docNo) waiting again; cancel a closed trip: $x"
}
Check 'deliveries report and load sheet print' {
  $r = Get-Api '/reports/deliveries'
  $mine = $r.rows | Where-Object trip -eq $trip.docNo
  Assert (@($mine).Count -eq 3 -and ($mine | Where-Object status -eq 'Not delivered').reason -eq 'Shop closed') 'report rows'
  $p = Get-Api "/print/DISPATCH/$($trip.id)"
  Assert ($p.docs[0].title -eq 'LOAD SHEET' -and @($p.docs[0].lines).Count -eq 3) 'print'
  $l = Get-Api '/dispatch?status=CLOSED'
  "report: 3 rows for $($trip.docNo); load sheet printed; register shows ₹ $(($l | Where-Object id -eq $trip.id).collected) collected"
}
Check 'cleanup: bills and challan cancelled (the trip is closed)' {
  foreach ($b in @($b1, $b2)) { $null = Send Post "/sales/$($b.id)/cancel" @{} }
  $null = Send Post "/delivery-challans/$($dc.id)/cancel" @{}
  'cancelled'
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
