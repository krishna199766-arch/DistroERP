# Purchase orders and quotations test. Test documents are cancelled at the end.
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
$exp = (Get-Date).AddMonths(9).ToString('yyyy-MM-dd')
$stamp = Get-Date -Format 'HHmmss'
$sup = (Get-Api '/purchases/suppliers') | Where-Object code -eq 'S00001'
$otherSup = (Get-Api '/purchases/suppliers') | Where-Object { $_.id -ne $sup.id } | Select-Object -First 1
$pp = Get-Api '/purchases/products'
$vanilla = $pp | Where-Object name -like 'Vanilla*'; $mango = $pp | Where-Object name -like 'Mango*'
$cust = (Get-Api '/sales/customers') | Where-Object name -eq 'Sri Ganesh Parlour'
$made = @{ purchases = @(); pos = @(); orders = @() }

function Purchase($lines, $supplierId = $sup.id) {
  $body = @{ docDate = $today; supplierId = $supplierId; supplierInvoiceNo = "POT-$stamp-$($script:made.purchases.Count)-$(Get-Random -Maximum 9999)"; supplierInvoiceDate = $today; invoiceAmount = 0; billType = 'CREDIT'; lines = $lines }
  try { Send Post '/purchases' $body }
  catch {
    $m = ($_.ErrorDetails.Message | ConvertFrom-Json).message -join ' '
    if ($m -notmatch 'bill total ([\d.]+) does not match') { throw }
    $body.invoiceAmount = [double]$Matches[1]; Send Post '/purchases' $body
  }
}

# ---------------- Purchase orders ----------------
$po = $null
Check 'PO: 40 Vanilla + 30 Mango, open and on the to-receive list' {
  $script:po = Send Post '/purchase-orders' @{ docDate = $today; deliveryDate = $exp; supplierId = $sup.id; reference = "IND-$stamp"; lines = @(
    @{ productId = $vanilla.id; qty = 40; rate = 20 }, @{ productId = $mango.id; qty = 30; rate = 12; discPct = 2 }) }
  $script:made.pos += $po.id
  Assert ($po.state -eq 'OPEN') "state $($po.state)"
  Assert ((Get-Api '/purchase-orders') | Where-Object id -eq $po.id) 'not listed'
  "$($po.docNo) ₹ $($po.amount)"
}
$p1 = $null
Check 'receive 25 Vanilla against the PO: part received, 15 pending' {
  $t = Get-Api "/purchase-orders/$($po.id)/to-receive"
  $vl = $t.lines | Where-Object productId -eq $vanilla.id
  $script:p1 = Purchase @(@{ productId = $vanilla.id; batchNo = "POV$stamp"; expiryDate = $exp; qty = 25; rate = $vl.rate; mrp = 30; saleRate = 24; poLineId = $vl.poLineId })
  $script:made.purchases += $p1.id
  $g = Get-Api "/purchase-orders/$($po.id)"
  $l = $g.lines | Where-Object productId -eq $vanilla.id
  Assert ($g.state -eq 'PART_RECEIVED' -and [double]$l.pendingQty -eq 15) "state $($g.state) pending $($l.pendingQty)"
  "$($p1.docNo); $($g.state); Vanilla pending 15"
}
Check 'pending purchase orders report' {
  $r = (Get-Api "/reports/pending-purchase-orders?from=$today&to=$today").rows | Where-Object docNo -eq $po.docNo
  $v = $r | Where-Object product -like 'Vanilla*'
  Assert ([double]$v.pending -eq 15) "vanilla pending $($v.pending)"
  "$(@($r).Count) lines pending, ₹ $(($r | Measure-Object value -Sum).Sum)"
}
Check 'receiving more than pending, or from another supplier, is refused' {
  $vl = ((Get-Api "/purchase-orders/$($po.id)").lines | Where-Object productId -eq $vanilla.id)
  $a = Refused { Purchase @(@{ productId = $vanilla.id; batchNo = "X$stamp"; expiryDate = $exp; qty = 16; rate = 20; mrp = 30; saleRate = 24; poLineId = $vl.id }) }
  $b = Refused { Purchase @(@{ productId = $vanilla.id; batchNo = "Y$stamp"; expiryDate = $exp; qty = 1; rate = 20; mrp = 30; saleRate = 24; poLineId = $vl.id }) $otherSup.id }
  "$a | $b"
}
Check 'PO edits and cancel rules' {
  $g = Get-Api "/purchase-orders/$($po.id)"
  $vl = $g.lines | Where-Object productId -eq $vanilla.id; $ml = $g.lines | Where-Object productId -eq $mango.id
  $a = Refused { Send Put "/purchase-orders/$($po.id)" @{ docDate = $today; supplierId = $sup.id; lines = @(@{ id = $vl.id; productId = $vanilla.id; qty = 20; rate = 20 }, @{ id = $ml.id; productId = $mango.id; qty = 30; rate = 12 }) } }
  $b = Refused { Send Post "/purchase-orders/$($po.id)/cancel" @{} }
  "$a | $b"
}
Check 'cancel the purchase: PO back to open; receive the rest in full' {
  $null = Send Post "/purchases/$($p1.id)/cancel" @{}
  Assert ((Get-Api "/purchase-orders/$($po.id)").state -eq 'OPEN') 'not open after cancelling the purchase'
  $t = Get-Api "/purchase-orders/$($po.id)/to-receive"
  $lines = @($t.lines | ForEach-Object { @{ productId = $_.productId; batchNo = "PO$($_.productId)-$stamp"; expiryDate = $exp; qty = $_.qty; freeQty = $_.freeQty; rate = $_.rate; discPct = $_.discPct; mrp = $_.mrp; saleRate = $_.saleRate; poLineId = $_.poLineId } })
  $p2 = Purchase $lines
  $script:made.purchases += $p2.id
  $g = Get-Api "/purchase-orders/$($po.id)"
  Assert ($g.state -eq 'RECEIVED') "state $($g.state)"
  Assert (((Get-Api "/purchases/$($p2.id)").lines | Where-Object { $_.poLine.order.docNo -eq $po.docNo }).Count -eq 2) 'purchase lines not linked'
  "$($p2.docNo) receives $($po.docNo) in full"
}
Check 'PO close / reopen / cancel' {
  $po2 = Send Post '/purchase-orders' @{ docDate = $today; supplierId = $sup.id; lines = @(@{ productId = $mango.id; qty = 5; rate = 12 }) }
  $script:made.pos += $po2.id
  $a = Refused { Send Post "/purchase-orders/$($po2.id)/close" @{} }
  $null = Send Post "/purchase-orders/$($po2.id)/close" @{ reason = 'Supplier out of stock' }
  $b = Refused { Get-Api "/purchase-orders/$($po2.id)/to-receive" }
  $null = Send Post "/purchase-orders/$($po2.id)/reopen" @{}
  $x = Send Post "/purchase-orders/$($po2.id)/cancel" @{}
  Assert ($x.state -eq 'CANCELLED') "state $($x.state)"
  "$a | $b | cancelled"
}
Check 'reorder suggestion lists products at or below reorder level' {
  $prodId = $mango.id
  $before = Get-Api "/masters/products/$prodId"
  $null = Send Put "/masters/products/$prodId" @{ reorderLevel = 100000; maxStock = 200000 }
  try { $s = Get-Api "/purchase-orders/suggest?supplierId=$($sup.id)" } finally { $null = Send Put "/masters/products/$prodId" @{ reorderLevel = [double]$before.reorderLevel; maxStock = [double]$before.maxStock } }
  $m = $s | Where-Object productId -eq $prodId
  Assert ($m -and [double]$m.suggestQty -gt 0) 'mango not suggested'
  "Mango: stock $($m.stock), on order $($m.onOrder), suggest $($m.suggestQty) @ $($m.rate)"
}

# ---------------- Quotations ----------------
$q = $null
Check 'quotation needs a validity date; then saved as QT' {
  $a = Refused { Send Post '/sales-orders' @{ kind = 'QUOTE'; docDate = $today; customerId = $cust.id; lines = @(@{ productId = $vanilla.id; qty = 10; rate = 24 }) } }
  $script:q = Send Post '/sales-orders' @{ kind = 'QUOTE'; docDate = $today; validUntil = $exp; customerId = $cust.id; reference = 'Enquiry by phone'; lines = @(@{ productId = $vanilla.id; qty = 10; rate = 23 }, @{ productId = $mango.id; qty = 5; rate = 15 }) }
  $script:made.orders += $q.id
  Assert ($q.docNo -like 'QT/*' -and $q.state -eq 'OPEN') "$($q.docNo) $($q.state)"
  Assert ((Get-Api '/sales-orders?kind=QUOTE') | Where-Object id -eq $q.id) 'not in the quotation list'
  Assert (-not ((Get-Api '/sales-orders?show=all') | Where-Object id -eq $q.id)) 'quotation shown among orders'
  "$a | $($q.docNo)"
}
Check 'a quotation cannot be billed directly' { Refused { Get-Api "/sales-orders/$($q.id)/to-bill" } }
$o = $null
Check 'convert: new sales order with the same lines; quotation locked' {
  $script:o = Send Post "/sales-orders/$($q.id)/convert" @{}
  $script:made.orders += $o.id
  $g = Get-Api "/sales-orders/$($q.id)"
  Assert ($o.docNo -like 'SO/*' -and $o.source.docNo -eq $q.docNo) "order $($o.docNo) from $($o.source.docNo)"
  Assert ($g.state -eq 'CONVERTED' -and $g.converted.docNo -eq $o.docNo) "quote $($g.state)"
  Assert ([double]$o.amount -eq [double]$q.amount) "amount $($o.amount) vs $($q.amount)"
  $x = Refused { Send Post "/sales-orders/$($q.id)/convert" @{} }
  $y = Refused { Send Put "/sales-orders/$($q.id)" @{ docDate = $today; validUntil = $exp; customerId = $cust.id; lines = @(@{ productId = $vanilla.id; qty = 1; rate = 23 }) } }
  "$($q.docNo) → $($o.docNo); again: $x | edit: $y"
}
Check 'expired quotation cannot be converted' {
  $old = Send Post '/sales-orders' @{ kind = 'QUOTE'; docDate = (Get-Date).AddDays(-3).ToString('yyyy-MM-dd'); validUntil = (Get-Date).AddDays(-1).ToString('yyyy-MM-dd'); customerId = $cust.id; lines = @(@{ productId = $vanilla.id; qty = 1; rate = 23 }) }
  $script:made.orders += $old.id
  Assert ((Get-Api "/sales-orders/$($old.id)").state -eq 'EXPIRED') 'not expired'
  Refused { Send Post "/sales-orders/$($old.id)/convert" @{} }
}

# Clean up
foreach ($id in $made.purchases) { try { $null = Send Post "/purchases/$id/cancel" @{} } catch {} }
foreach ($id in $made.pos) { try { $null = Send Post "/purchase-orders/$id/cancel" @{} } catch {} }
foreach ($id in ($made.orders | Sort-Object -Descending)) { try { $null = Send Post "/sales-orders/$id/cancel" @{} } catch {} }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
