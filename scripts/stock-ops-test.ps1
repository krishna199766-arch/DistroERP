# Godowns & transfers (19), expiry & damage (20), stock counts & adjustments (18), delivery challans (17).
# Every document the test makes is cancelled again at the end, so stock returns to where it was.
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
function Qty($productId, $batchId, $godownId) { $q = "/stock/batches?productId=$productId"; if ($godownId) { $q += "&godownId=$godownId" }; [double](((Get-Api $q) | Where-Object batchId -eq $batchId).qty) }

$today = (Get-Date).ToString('yyyy-MM-dd')
$ganesh = (Get-Api '/sales/customers') | Where-Object code -eq 'C00001'
$vanilla = (Get-Api '/sales/products') | Where-Object name -like 'Vanilla*'
$vb = (Get-Api "/sales/batches?productId=$($vanilla.id)") | Where-Object { -not $_.expiryDate -or [datetime]$_.expiryDate -gt (Get-Date).AddDays(60) } | Sort-Object { -[double]$_.qty } | Select-Object -First 1
$godowns = Get-Api '/stock/godowns'
$main = $godowns | Where-Object isDefault
$damage = $godowns | Where-Object kind -eq 'DAMAGE' | Select-Object -First 1
$cleanup = @()

# ───────────── 19 godowns & transfers ─────────────
$g2 = $null
Check '19 godown master: add a godown; damage godown must be non-saleable; default cannot be deleted' {
  $code = 'T' + (Get-Random -Minimum 1000 -Maximum 9999)
  $script:g2 = Send Post '/masters/godowns' @{ code = $code; name = "Test godown $code"; kind = 'NORMAL'; isSaleable = $true; isActive = $true }
  $a = Refused 400 { Send Post '/masters/godowns' @{ code = "X$code"; name = 'Bad'; kind = 'DAMAGE'; isSaleable = $true } }
  $b = Refused 400 { Invoke-RestMethod "$base/masters/godowns/$($main.id)" -Method Delete -Headers $h }
  "added $($g2.code); damage+saleable: $a; delete default: $b"
}
$main0 = Qty $vanilla.id $vb.batchId $main.id
$sale0 = Qty $vanilla.id $vb.batchId
$tr = $null
Check '19 transfer 5 to the new godown: main −5, new +5, saleable total unchanged' {
  $script:tr = Send Post '/stock-transfers' @{ docDate = $today; fromGodownId = $main.id; toGodownId = $g2.id; reason = 'test'; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 5 }) }
  Assert ($tr.docNo -like 'ST/*') "docNo $($tr.docNo)"
  $m = Qty $vanilla.id $vb.batchId $main.id; $n = Qty $vanilla.id $vb.batchId $g2.id; $s = Qty $vanilla.id $vb.batchId
  Assert ($m -eq $main0 - 5 -and $n -eq 5 -and $s -eq $sale0) "main $m new $n saleable $s"
  "$($tr.docNo): main $main0 → $m, new 0 → $n, saleable stays $s"
}
Check '19 transfer more than the godown holds, or to the same godown, is refused' {
  $a = Refused 400 { Send Post '/stock-transfers' @{ docDate = $today; fromGodownId = $g2.id; toGodownId = $main.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 6 }) } }
  $b = Refused 400 { Send Post '/stock-transfers' @{ docDate = $today; fromGodownId = $g2.id; toGodownId = $g2.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1 }) } }
  "$a | $b"
}
$s2 = $null
Check '19 bill from the new godown; transfer cannot be cancelled while its goods are sold' {
  $script:s2 = Send Post '/sales' @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; godownId = $g2.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 2; rate = 20 }) }
  Assert ((Qty $vanilla.id $vb.batchId $g2.id) -eq 3) 'new godown not 3'
  $big = Refused 400 { Send Post '/sales' @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; godownId = $g2.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 4; rate = 20 }) } }
  $x = Refused 409 { Send Post "/stock-transfers/$($tr.id)/cancel" @{} }
  "$($s2.docNo) from $($g2.code): left 3; 4 more: $big; cancel transfer: $x"
}
Check '19 current stock report filtered by godown' {
  $r = Get-Api "/reports/current-stock?godownId=$($g2.id)"
  $row = $r.rows | Where-Object product -eq $vanilla.name
  Assert ([double]$row.qty -eq 3) "report qty $($row.qty)"
  "$($g2.code): $($vanilla.name) 3"
}
Check '19 cancel the bill, then the transfer: stock back in main' {
  $null = Send Post "/sales/$($s2.id)/cancel" @{}
  $null = Send Post "/stock-transfers/$($tr.id)/cancel" @{}
  $m = Qty $vanilla.id $vb.batchId $main.id
  Assert ($m -eq $main0 -and (Qty $vanilla.id $vb.batchId $g2.id) -eq 0) "main $m"
  "main back to $m"
}

# ───────────── 20 expiry & damage ─────────────
$inv = $null; $sr = $null; $pr = $null; $wo = $null
$dmg0 = Qty $vanilla.id $vb.batchId $damage.id
$value0 = (Get-Api '/reports/current-stock').rows | Where-Object product -eq $vanilla.name | ForEach-Object { [double]$_.value }
Check '20 damaged sales return goes to the damage godown, not to saleable stock or stock value' {
  $script:inv = Send Post '/sales' @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 4; rate = 20 }) }
  $sale1 = Qty $vanilla.id $vb.batchId
  $script:sr = Send Post '/returns?kind=SALES' @{ docDate = $today; partyId = $ganesh.id; refBillId = $inv.id; lines = @(@{ refLineId = $inv.lines[0].id; productId = $vanilla.id; batchId = $vb.batchId; qty = 2; condition = 'DAMAGED' }) }
  $d = Qty $vanilla.id $vb.batchId $damage.id
  Assert ($d -eq $dmg0 + 2) "damage godown $d"
  Assert ((Qty $vanilla.id $vb.batchId) -eq $sale1) 'saleable stock changed'
  "$($sr.docNo): damage godown $dmg0 → $d, saleable unchanged at $sale1"
}
Check '20 expiry & damage register lists it under its supplier' {
  $r = Get-Api '/reports/expiry-damage'
  $row = $r.rows | Where-Object { $_.product -eq $vanilla.name -and $_.batch -eq $vb.batchNo }
  Assert $row 'not in register'
  "$($row.supplier): $($row.product) $($row.batch) qty $($row.qty), ₹ $($row.value) at cost"
}
Check '20 expired-stock candidates and sales from the damage godown are refused' {
  $e = @(Get-Api '/stock-transfers/expiry-candidates?days=30')
  $x = Refused 400 { Send Post '/sales' @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; godownId = $damage.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 20 }) } }
  "$($e.Count) batches expired/expiring in 30 days; bill from damage: $x"
}
Check '20 purchase return of 1 from the damage godown' {
  $sup = (Get-Api '/returns/parties?kind=PURCHASE') | Select-Object -First 1
  $script:pr = Send Post '/returns?kind=PURCHASE' @{ docDate = $today; partyId = $sup.id; godownId = $damage.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = [double]$vb.purchaseRate }) }
  $d = Qty $vanilla.id $vb.batchId $damage.id
  Assert ($d -eq $dmg0 + 1) "damage godown $d"
  "$($pr.docNo) to $($sup.name): damage godown → $d"
}
Check '20 write-off of the last damaged unit (posted), shows in stock adjustments' {
  $script:wo = Send Post '/stock-counts' @{ kind = 'WRITE_OFF'; docDate = $today; reason = 'Destroyed (test)'; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1 }) }
  Assert ($wo.status -eq 'DRAFT' -and $wo.godownId -eq $damage.id) "status $($wo.status) godown $($wo.godownId)"
  $script:wo = Send Post "/stock-counts/$($wo.id)/post" @{}
  $d = Qty $vanilla.id $vb.batchId $damage.id
  Assert ($d -eq $dmg0) "damage godown $d"
  $r = Get-Api '/reports/stock-adjustments'
  Assert ($r.rows | Where-Object docNo -eq $wo.docNo) 'not in report'
  $v1 = (Get-Api '/reports/current-stock').rows | Where-Object product -eq $vanilla.name | ForEach-Object { [double]$_.value }
  "$($wo.docNo) posted; damage godown back to $d; stock value $value0 before, $v1 now (invoice took 2 out)"
}

# ───────────── 18 stock counts & adjustments ─────────────
Check '18 count sheet lists the batch with its book stock' {
  $s = Get-Api "/stock-counts/sheet?godownId=$($main.id)"
  $l = $s.lines | Where-Object batchId -eq $vb.batchId
  Assert ($l -and [double]$l.systemQty -eq (Qty $vanilla.id $vb.batchId $main.id)) "sheet $($l.systemQty)"
  "$(@($s.lines).Count) batches on the sheet; $($vanilla.name) $($vb.batchNo) book $($l.systemQty)"
}
$cnt = $null
Check '18 count draft changes nothing; posting books the 1 short; cancelling restores it' {
  $book = Qty $vanilla.id $vb.batchId $main.id
  $script:cnt = Send Post '/stock-counts' @{ kind = 'COUNT'; docDate = $today; godownId = $main.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; countedQty = $book - 1 }) }
  Assert ((Qty $vanilla.id $vb.batchId $main.id) -eq $book) 'draft moved stock'
  $p = Send Post "/stock-counts/$($cnt.id)/post" @{}
  Assert ([double]$p.lines[0].diffQty -eq -1 -and (Qty $vanilla.id $vb.batchId $main.id) -eq $book - 1) "diff $($p.lines[0].diffQty)"
  $list = (Get-Api '/stock-counts?kind=COUNT') | Where-Object id -eq $cnt.id
  $again = Refused 400 { Send Post "/stock-counts/$($cnt.id)/post" @{} }
  $null = Send Post "/stock-counts/$($cnt.id)/cancel" @{}
  Assert ((Qty $vanilla.id $vb.batchId $main.id) -eq $book) 'cancel did not restore'
  "$($cnt.docNo): book $book, counted $($book - 1), shortage ₹ $($list.shortage); post twice: $again; cancelled → $book"
}
Check '18 adjustment needs a reason; +2 posts in and cancels out' {
  $book = Qty $vanilla.id $vb.batchId $main.id
  $a = Refused 400 { Send Post '/stock-counts' @{ kind = 'ADJUSTMENT'; docDate = $today; godownId = $main.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; diffQty = 2 }) } }
  $adj = Send Post '/stock-counts' @{ kind = 'ADJUSTMENT'; docDate = $today; godownId = $main.id; reason = 'found in back room'; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; diffQty = 2 }) }
  $null = Send Post "/stock-counts/$($adj.id)/post" @{}
  Assert ((Qty $vanilla.id $vb.batchId $main.id) -eq $book + 2) 'not +2'
  $null = Send Post "/stock-counts/$($adj.id)/cancel" @{}
  Assert ((Qty $vanilla.id $vb.batchId $main.id) -eq $book) 'cancel'
  "no reason: $a; $($adj.docNo) +2 then cancelled"
}

# ───────────── 17 delivery challans ─────────────
$so = $null; $dc = $null; $bill = $null
$book = Qty $vanilla.id $vb.batchId $main.id
Check '17 challan from a sales order: stock leaves now, order part-delivered' {
  $script:so = Send Post '/sales-orders' @{ docDate = $today; customerId = $ganesh.id; lines = @(@{ productId = $vanilla.id; qty = 6; rate = 20 }) }
  $f = Get-Api "/delivery-challans/from-order/$($so.id)?godownId=$($main.id)"
  Assert (@($f.lines).Count -ge 1) 'no lines from order'
  $script:dc = Send Post '/delivery-challans' @{ docDate = $today; customerId = $ganesh.id; godownId = $main.id; orderId = $so.id; vehicleNo = 'tn01ab1234'; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 4; rate = 20; orderLineId = $so.lines[0].id }) }
  Assert ($dc.docNo -like 'DC/*' -and $dc.state -eq 'UNBILLED' -and $dc.vehicleNo -eq 'TN01AB1234') "$($dc.docNo) $($dc.state)"
  Assert ((Qty $vanilla.id $vb.batchId $main.id) -eq $book - 4) 'stock not out'
  $o = Get-Api "/sales-orders/$($so.id)"
  Assert ($o.state -eq 'PART_BILLED' -and $o.lines[0].pendingQty -eq 2) "order $($o.state) pending $($o.lines[0].pendingQty)"
  "$($dc.docNo) for $($so.docNo): stock −4, order pending 2"
}
Check '17 challan beyond the order pending is refused' {
  Refused 400 { Send Post '/delivery-challans' @{ docDate = $today; customerId = $ganesh.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 3; rate = 20; orderLineId = $so.lines[0].id }) } }
}
Check '17 bill the challan: no second stock movement, challan billed, order still pending 2' {
  $tb = Get-Api "/delivery-challans/to-bill?ids=$($dc.id)"
  Assert (@($tb.lines).Count -eq 1 -and $tb.lines[0].dcLineId) 'to-bill lines'
  $lines = @($tb.lines | ForEach-Object { @{ productId = $_.productId; batchId = $_.batchId; qty = $_.qty; freeQty = $_.freeQty; rate = $_.rate; discPct = $_.discPct; dcLineId = $_.dcLineId; orderLineId = $_.orderLineId } })
  $script:bill = Send Post '/sales' @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = $lines }
  Assert ((Qty $vanilla.id $vb.batchId $main.id) -eq $book - 4) 'bill moved stock again'
  $d = Get-Api "/delivery-challans/$($dc.id)"
  $o = Get-Api "/sales-orders/$($so.id)"
  Assert ($d.state -eq 'BILLED' -and $o.lines[0].pendingQty -eq 2) "challan $($d.state) order pending $($o.lines[0].pendingQty)"
  $over = Refused 400 { Send Post '/sales' @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = $lines } }
  "$($bill.docNo) ₹ $($bill.netAmount); challan billed; billing it again: $over"
}
Check '17 printed challan and unbilled-challans report' {
  $p = Get-Api "/print/DELIVERY_CHALLAN/$($dc.id)"
  Assert ($p.docs[0].title -eq 'DELIVERY CHALLAN') 'print title'
  $r = Get-Api '/reports/pending-challans'
  Assert (-not ($r.rows | Where-Object docNo -eq $dc.docNo)) 'billed challan still pending'
  "print: $($p.docs[0].title) $(@($p.docs[0].lines).Count) lines; report has $(@($r.rows).Count) unbilled lines"
}
Check '17 challan cannot be cancelled while billed; after the bill is cancelled it can, stock returns' {
  $x = Refused 400 { Send Post "/delivery-challans/$($dc.id)/cancel" @{} }
  $null = Send Post "/sales/$($bill.id)/cancel" @{}
  Assert ((Get-Api "/delivery-challans/$($dc.id)").state -eq 'UNBILLED') 'not unbilled'
  $null = Send Post "/delivery-challans/$($dc.id)/cancel" @{}
  Assert ((Qty $vanilla.id $vb.batchId $main.id) -eq $book) 'stock not back'
  $o = Get-Api "/sales-orders/$($so.id)"
  Assert ($o.state -eq 'OPEN') "order $($o.state)"
  $null = Send Post "/sales-orders/$($so.id)/cancel" @{}
  "while billed: $x; then cancelled, stock back to $book, order open → cancelled"
}

# ───────────── cleanup & data check ─────────────
Check 'cleanup: cancel the test documents, data check still clean' {
  $null = Send Post "/stock-counts/$($wo.id)/cancel" @{}
  $null = Send Post "/returns/$($pr.id)/cancel" @{}
  $null = Send Post "/returns/$($sr.id)/cancel" @{}
  $null = Send Post "/sales/$($inv.id)/cancel" @{}
  Assert ((Qty $vanilla.id $vb.batchId $damage.id) -eq $dmg0) 'damage godown not restored'
  Assert ((Qty $vanilla.id $vb.batchId) -eq $sale0) 'saleable not restored'
  $null = Invoke-RestMethod "$base/masters/godowns/$($g2.id)" -Method Put -Headers $h -ContentType 'application/json' -Body (@{ isActive = $false } | ConvertTo-Json)
  $v = Get-Api '/admin/verify'
  $bad = $v.checks | Where-Object { -not $_.ok }
  Assert $v.ok (($bad | ForEach-Object { "$($_.name): $($_.detail) [$($_.items -join '; ')]" }) -join ' | ')
  "stock back to start; test godown made inactive; $(@($v.checks).Count) data checks pass"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
