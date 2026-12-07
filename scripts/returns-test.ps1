# Sales/purchase returns and credit/debit notes test against a running dev server.
# Creates its own credit invoice for Sri Ganesh Parlour (Vanilla 10 x 20 + 18% = 236). Leaves demo returns saved.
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
function Post($path, $body) { Invoke-RestMethod "$base$path" -Method Post -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 6) }
function Put($path, $body) { Invoke-RestMethod "$base$path" -Method Put -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 6) }
function Rejected($fn, $status = 400) {
  try { & $fn | Out-Null; throw 'expected the request to be rejected' }
  catch { if ($_.Exception.Message -eq 'expected the request to be rejected') { throw }
          $code = [int]$_.Exception.Response.StatusCode; if ($code -ne $status) { throw "got HTTP $code, expected $status" }
          (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; ' }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function BatchQty($productId, $batchNo) { ((Invoke-RestMethod "$base/stock/batches?productId=$productId" -Headers $h) | Where-Object batchNo -eq $batchNo).qty }
function Balance($type, $partyId) { (Invoke-RestMethod "$base/vouchers/open-bills?type=$type&partyId=$partyId" -Headers $h).balance }
function BillBalance($type, $partyId, $billId) { ((Invoke-RestMethod "$base/vouchers/open-bills?type=$type&partyId=$partyId" -Headers $h).bills | Where-Object billId -eq $billId).balance }

$today = (Get-Date).ToString('yyyy-MM-dd')
$ganesh = (Invoke-RestMethod "$base/sales/customers" -Headers $h) | Where-Object code -eq 'C00001'
$vanilla = (Invoke-RestMethod "$base/sales/products" -Headers $h) | Where-Object name -like 'Vanilla*'
# The batch with most stock (any Vanilla batch has MRP 30, so rate 20 is allowed).
$vb = (Invoke-RestMethod "$base/sales/batches?productId=$($vanilla.id)" -Headers $h) | Sort-Object { -[double]$_.qty } | Select-Object -First 1

$inv = $null
Check 'setup: credit invoice 10 x 20 + 18% = 236' {
  $script:inv = Post '/sales' @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 10; rate = 20 }) }
  Assert ([decimal]$inv.netAmount -eq 236) "net $($inv.netAmount)"
  "$($inv.docNo) net 236"
}
$line = $inv.lines[0]
Check 'bills list shows what can be returned' {
  $b = (Invoke-RestMethod "$base/returns/bills?kind=SALES&partyId=$($ganesh.id)" -Headers $h) | Where-Object id -eq $inv.id
  Assert ($b.lines[0].returnableQty -eq 10) "returnable $($b.lines[0].returnableQty)"
  "$($b.docNo): returnable 10"
}

$stockBefore = BatchQty $vanilla.id $vb.batchNo
$balBefore = Balance 'RECEIPT' $ganesh.id
$sr = $null
Check 'sales return 3 saleable: stock back, credit note settles the invoice' {
  $script:sr = Post '/returns?kind=SALES' @{ docDate = $today; partyId = $ganesh.id; refBillId = $inv.id; lines = @(@{ refLineId = $line.id; productId = $vanilla.id; batchId = $vb.batchId; qty = 3; condition = 'SALEABLE' }) }
  # 3 x 20 = 60 + 18% = 70.80 → rounded 71
  Assert ([decimal]$sr.netAmount -eq 71) "net $($sr.netAmount)"
  Assert ($sr.note.docNo -like 'CN/*') "note $($sr.note.docNo)"
  $stockNow = BatchQty $vanilla.id $vb.batchNo
  Assert (($stockNow - $stockBefore) -eq 3) "stock +$($stockNow - $stockBefore)"
  $invBal = BillBalance 'RECEIPT' $ganesh.id $inv.id
  Assert ($invBal -eq 165) "invoice balance $invBal, expected 165"
  "$($sr.docNo) net 71 → $($sr.note.docNo); stock +3; invoice balance 236 → 165"
}
Check 'cannot return more than billed minus returned' { Rejected { Post '/returns?kind=SALES' @{ docDate = $today; partyId = $ganesh.id; refBillId = $inv.id; lines = @(@{ refLineId = $line.id; productId = $vanilla.id; batchId = $vb.batchId; qty = 8 }) } } }
$dmg = $null
Check 'damaged return: credit given, stock not increased' {
  $before = BatchQty $vanilla.id $vb.batchNo
  $script:dmg = Post '/returns?kind=SALES' @{ docDate = $today; partyId = $ganesh.id; refBillId = $inv.id; lines = @(@{ refLineId = $line.id; productId = $vanilla.id; batchId = $vb.batchId; qty = 2; condition = 'DAMAGED' }) }
  $after = BatchQty $vanilla.id $vb.batchNo
  Assert ($after -eq $before) "stock changed by $($after - $before)"
  "$($dmg.docNo) net $($dmg.netAmount) (credit), stock unchanged"
}
Check 'invoice with returns cannot be cancelled' { Rejected { Post "/sales/$($inv.id)/cancel" @{} } }
Check 'note made by a return cannot be cancelled on its own' { Rejected { Post "/vouchers/$($dmg.note.id)/cancel" @{} } }
Check 'cancel damaged return: note cancelled, balance restored' {
  $before = BillBalance 'RECEIPT' $ganesh.id $inv.id
  $x = Post "/returns/$($dmg.id)/cancel" @{}
  $after = BillBalance 'RECEIPT' $ganesh.id $inv.id
  Assert ($x.status -eq 'CANCELLED' -and $x.note.status -eq 'CANCELLED') 'not cancelled'
  Assert ([math]::Round($after - $before, 2) -eq [decimal]$dmg.netAmount) "invoice balance $before → $after"
  "invoice balance $before → $after"
}
Check 'standalone credit note (rate difference) adjusts the invoice' {
  $before = BillBalance 'RECEIPT' $ganesh.id $inv.id
  $cn = Post '/vouchers?type=CREDIT_NOTE' @{ docDate = $today; partyId = $ganesh.id; amount = 15; reason = 'Rate difference'; allocations = @(@{ billType = 'SALE'; billId = $inv.id; amount = 15 }) }
  $after = BillBalance 'RECEIPT' $ganesh.id $inv.id
  Assert ([math]::Round($before - $after, 2) -eq 15) "fell by $($before - $after)"
  "$($cn.docNo): invoice $before → $after"
}
Check 'note needs a reason' { Rejected { Post '/vouchers?type=CREDIT_NOTE' @{ docDate = $today; partyId = $ganesh.id; amount = 5; allocations = @() } } }
Check 'return without invoice allowed by default' {
  $x = Post '/returns?kind=SALES' @{ docDate = $today; partyId = $ganesh.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 20 }) }
  $null = Post "/returns/$($x.id)/cancel" @{}
  "$($x.docNo) net $($x.netAmount) (then cancelled)"
}
Check 'setting: invoice-wise returns only' {
  $null = Invoke-RestMethod "$base/settings/sales.invoiceWiseReturnOnly" -Method Put -Headers $h -ContentType 'application/json' -Body '{"value":"true"}'
  try { $m = Rejected { Post '/returns?kind=SALES' @{ docDate = $today; partyId = $ganesh.id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 20 }) } } }
  finally { $null = Invoke-RestMethod "$base/settings/sales.invoiceWiseReturnOnly" -Method Put -Headers $h -ContentType 'application/json' -Body '{"value":"false"}' }
  $m
}

# Purchase return
$sunrise = (Invoke-RestMethod "$base/returns/parties?kind=PURCHASE" -Headers $h) | Where-Object name -eq 'Sunrise Foods Pvt Ltd'
# A purchase line whose batch still has at least 5 in stock (earlier runs' demo bills use up the oldest batches).
$pb = $null; $pl = $null
foreach ($bill in (Invoke-RestMethod "$base/returns/bills?kind=PURCHASE&partyId=$($sunrise.id)" -Headers $h)) {
  $hit = $bill.lines | Where-Object { $_.returnableQty -ge 5 -and (BatchQty $_.productId $_.batchNo) -ge 5 } | Select-Object -First 1
  if ($hit) { $pb = $bill; $pl = $hit; break }
}
$pr = $null
Check 'purchase return 5: stock out, debit note reduces payable' {
  $stock = BatchQty $pl.productId $pl.batchNo
  $before = Balance 'PAYMENT' $sunrise.id
  $script:pr = Post '/returns?kind=PURCHASE' @{ docDate = $today; partyId = $sunrise.id; refBillId = $pb.id; lines = @(@{ refLineId = $pl.lineId; productId = $pl.productId; batchId = $pl.batchId; qty = 5 }) }
  # 5 units at the billed rate, discount and GST, rounded to the rupee
  $exp = [math]::Round(5 * [double]$pl.rate * (1 - [double]$pl.discPct / 100) * (1 + [double]$pl.gstPct / 100), 0, [MidpointRounding]::AwayFromZero)
  Assert ([math]::Abs([double]$pr.netAmount - $exp) -le 1) "net $($pr.netAmount), expected about $exp"
  $after = Balance 'PAYMENT' $sunrise.id
  Assert ([math]::Round($before - $after, 2) -eq [math]::Round([double]$pr.netAmount, 2)) "payable fell by $($before - $after)"
  Assert ((BatchQty $pl.productId $pl.batchNo) -eq ($stock - 5)) 'stock not reduced'
  "$($pr.docNo) → $($pr.note.docNo); payable $before → $after; stock -5"
}
Check 'purchase return beyond stock / bill rejected' { Rejected { Post '/returns?kind=PURCHASE' @{ docDate = $today; partyId = $sunrise.id; refBillId = $pb.id; lines = @(@{ refLineId = $pl.lineId; productId = $pl.productId; batchId = $pl.batchId; qty = 9999 }) } } }
Check 'purchase with a return cannot be cancelled' { Rejected { Post "/purchases/$($pb.id)/cancel" @{} } }
# Clean up: cancel the purchase return so the next run can return from the same bill again.
if ($pr) { try { $null = Post "/returns/$($pr.id)/cancel" @{} } catch {} }
Check 'registers' { $s = Invoke-RestMethod "$base/returns?kind=SALES" -Headers $h; $p = Invoke-RestMethod "$base/returns?kind=PURCHASE" -Headers $h; "sales returns $(@($s).Count), purchase returns $(@($p).Count); first: $(@($s)[0].docNo) → $(@($s)[0].noteNo)" }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 220
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
