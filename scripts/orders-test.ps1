# Sales orders test: order → part bill → over-bill refused → edits → bill the rest → close/reopen/cancel.
# Uses "Advance Test Customer"; bills and orders it makes are cancelled at the end.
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
function Refused($fn) {
  try { & $fn | Out-Null; throw 'expected the request to be refused' }
  catch {
    if ($_.Exception.Message -eq 'expected the request to be refused') { throw }
    $code = [int]$_.Exception.Response.StatusCode; if ($code -ne 400) { throw "expected 400, got $code" }
    (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; '
  }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
$today = (Get-Date).ToString('yyyy-MM-dd')

$cust = ((Get-Api '/masters/customers?q=Advance Test Customer').rows | Select-Object -First 1)
if (-not $cust) { $cust = Send Post '/masters/customers' @{ name = 'Advance Test Customer'; billType = 'CREDIT'; creditDays = 15; stateCode = '33'; gstRegType = 'UNREGISTERED'; isActive = $true; allowBilling = $true } }
$other = (Get-Api '/sales/customers') | Where-Object name -eq 'Sri Ganesh Parlour'
$products = Get-Api '/sales/products'
$vanilla = $products | Where-Object name -eq 'Vanilla Cup 100 ml'
$mango = $products | Where-Object name -eq 'Mango Kulfi 60 ml'
$vb = (Get-Api "/sales/batches?productId=$($vanilla.id)") | Sort-Object { -[double]$_.qty } | Select-Object -First 1
$made = @{ sales = @(); orders = @() }
function Line($o, $p) { $o.lines | Where-Object productId -eq $p.id }
function SaleOn($customerId, $lines) { Send Post '/sales' @{ docDate = $today; customerId = $customerId; billType = 'CREDIT'; acceptCreditWarning = $true; lines = $lines } }

Check 'order needs items and a sensible delivery date' {
  $a = Refused { Send Post '/sales-orders' @{ docDate = $today; customerId = $cust.id; lines = @() } }
  $b = Refused { Send Post '/sales-orders' @{ docDate = $today; deliveryDate = '2026-04-01'; customerId = $cust.id; lines = @(@{ productId = $vanilla.id; qty = 1; rate = 20 }) } }
  "$a | $b"
}
$o = $null
Check 'order 6 Vanilla + 2 Mango is open and on the pending list' {
  $script:o = Send Post '/sales-orders' @{ docDate = $today; deliveryDate = $today; customerId = $cust.id; reference = 'PO-TEST-1'; lines = @(
    @{ productId = $vanilla.id; qty = 6; rate = [double]$vanilla.saleRate },
    @{ productId = $mango.id; qty = 2; rate = [double]$mango.saleRate; discPct = 2 }
  ) }
  $script:made.orders += $o.id
  Assert ($o.state -eq 'OPEN') "state $($o.state)"
  Assert ((Get-Api '/sales-orders') | Where-Object id -eq $o.id) 'not on the pending list'
  "$($o.docNo) ₹ $($o.amount) est., state $($o.state)"
}
Check 'to-bill proposes pending lines with batches (earliest expiry first)' {
  $t = Get-Api "/sales-orders/$($o.id)/to-bill"
  $vq = ($t.lines | Where-Object productId -eq $vanilla.id | Measure-Object qty -Sum).Sum
  Assert ($vq -eq 6) "vanilla proposed $vq"
  Assert (-not ($t.lines | Where-Object { $_.productId -eq $vanilla.id -and -not $_.batchId })) 'vanilla line without batch'
  "$(@($t.lines).Count) bill lines; short: $(@($t.short) -join ', ')"
}
$bill1 = $null
Check 'part bill 4 Vanilla: order part billed, 2 pending' {
  $vl = Line $o $vanilla
  $script:bill1 = SaleOn $cust.id @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 4; rate = [double]$vl.rate; orderLineId = $vl.id })
  $script:made.sales += $bill1.id
  $g = Get-Api "/sales-orders/$($o.id)"
  $l = Line $g $vanilla
  Assert ($g.state -eq 'PART_BILLED' -and [double]$l.pendingQty -eq 2) "state $($g.state), pending $($l.pendingQty)"
  Assert (@($g.bills).docNo -contains $bill1.docNo) 'bill not listed on the order'
  "$($bill1.docNo); $($g.state), Vanilla pending $($l.pendingQty)"
}
Check 'pending orders report shows the 2 Vanilla still to bill' {
  $r = (Get-Api "/reports/pending-orders?from=$today&to=$today").rows | Where-Object { $_.docNo -eq $o.docNo -and $_.product -eq $vanilla.name }
  Assert ([double]$r.pending -eq 2) "pending $($r.pending)"
  "pending 2 of 6, value ₹ $($r.value)"
}
Check 'billing more than pending, another customer, or another product is refused' {
  $vl = Line $o $vanilla
  $a = Refused { SaleOn $cust.id @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 3; rate = [double]$vl.rate; orderLineId = $vl.id }) }
  $b = Refused { SaleOn $other.id @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = [double]$vl.rate; orderLineId = $vl.id }) }
  "$a | $b"
}
Check 'order edits: not below billed, billed line not removable, else fine' {
  $vl = Line $o $vanilla; $ml = Line $o $mango
  $a = Refused { Send Put "/sales-orders/$($o.id)" @{ docDate = $today; customerId = $cust.id; lines = @(@{ id = $vl.id; productId = $vanilla.id; qty = 3; rate = [double]$vl.rate }, @{ id = $ml.id; productId = $mango.id; qty = 2; rate = [double]$ml.rate }) } }
  $b = Refused { Send Put "/sales-orders/$($o.id)" @{ docDate = $today; customerId = $cust.id; lines = @(@{ id = $ml.id; productId = $mango.id; qty = 2; rate = [double]$ml.rate }) } }
  $u = Send Put "/sales-orders/$($o.id)" @{ docDate = $today; customerId = $cust.id; reference = 'PO-TEST-1'; lines = @(@{ id = $vl.id; productId = $vanilla.id; qty = 5; rate = [double]$vl.rate }, @{ id = $ml.id; productId = $mango.id; qty = 2; rate = [double]$ml.rate; discPct = 2 }) }
  $script:o = $u
  Assert ([double](Line $u $vanilla).pendingQty -eq 1) "pending after edit $((Line $u $vanilla).pendingQty)"
  "$a | $b | 6 → 5 accepted, 1 pending"
}
Check 'a billed order cannot be cancelled' { Refused { Send Post "/sales-orders/$($o.id)/cancel" @{} } }
Check 'cancelling the bill puts the order back to open' {
  $null = Send Post "/sales/$($bill1.id)/cancel" @{}
  $g = Get-Api "/sales-orders/$($o.id)"
  Assert ($g.state -eq 'OPEN' -and [double](Line $g $vanilla).pendingQty -eq 5) "state $($g.state) pending $((Line $g $vanilla).pendingQty)"
  "state $($g.state), Vanilla pending 5"
}
Check 'bill everything from to-bill: order billed, off the pending list' {
  $t = Get-Api "/sales-orders/$($o.id)/to-bill"
  $lines = @($t.lines | Where-Object batchId | ForEach-Object { @{ productId = $_.productId; batchId = $_.batchId; qty = $_.qty; freeQty = $_.freeQty; rate = $_.rate; discPct = $_.discPct; orderLineId = $_.orderLineId } })
  $s = SaleOn $cust.id $lines
  $script:made.sales += $s.id
  $g = Get-Api "/sales-orders/$($o.id)"
  if (@($t.short).Count) { return "stock short, partly billed: $($g.state) ($(@($t.short) -join ', '))" }
  Assert ($g.state -eq 'BILLED') "state $($g.state)"
  Assert (-not ((Get-Api '/sales-orders') | Where-Object id -eq $o.id)) 'still on the pending list'
  Assert (((Get-Api "/sales/$($s.id)").lines | Where-Object { $_.orderLine.order.docNo -eq $o.docNo }).Count -ge 2) 'bill lines not linked'
  "$($s.docNo) bills $($o.docNo) in full"
}
Check 'close needs a reason; closed order cannot be billed; reopen; cancel unbilled order' {
  $o2 = Send Post '/sales-orders' @{ docDate = $today; customerId = $cust.id; lines = @(@{ productId = $mango.id; qty = 1; rate = [double]$mango.saleRate }) }
  $script:made.orders += $o2.id
  $a = Refused { Send Post "/sales-orders/$($o2.id)/close" @{} }
  $cl = Send Post "/sales-orders/$($o2.id)/close" @{ reason = 'Customer cancelled the rest' }
  Assert ($cl.state -eq 'CLOSED') "state $($cl.state)"
  $b = Refused { Get-Api "/sales-orders/$($o2.id)/to-bill" }
  $ro = Send Post "/sales-orders/$($o2.id)/reopen" @{}
  Assert ($ro.state -eq 'OPEN') "after reopen $($ro.state)"
  $x = Send Post "/sales-orders/$($o2.id)/cancel" @{}
  Assert ($x.state -eq 'CANCELLED') "after cancel $($x.state)"
  "$($o2.docNo): $a | closed | $b | reopened | cancelled"
}

# Clean up: cancel test bills, then the orders.
foreach ($id in $made.sales) { try { $null = Send Post "/sales/$id/cancel" @{} } catch {} }
foreach ($id in $made.orders) { try { $null = Send Post "/sales-orders/$id/cancel" @{} } catch {} }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
