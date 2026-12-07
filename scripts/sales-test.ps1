# Sales billing test against a running dev server. Needs stock from purchase-test.ps1 / the demo purchases.
# Leaves one saved demo invoice; the others end up cancelled.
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
function BatchQty($productId, $batchNo) { ((Invoke-RestMethod "$base/sales/batches?productId=$productId" -Headers $h) | Where-Object batchNo -eq $batchNo).qty }

$products = Invoke-RestMethod "$base/sales/products" -Headers $h
$vanilla = $products | Where-Object name -like 'Vanilla*'
$mango = $products | Where-Object name -like 'Mango*'
$vb = (Invoke-RestMethod "$base/sales/batches?productId=$($vanilla.id)" -Headers $h) | Sort-Object qty -Descending | Select-Object -First 1
# The batch with most stock (earlier runs leave their demo bills saved, emptying the oldest batches).
$mb = (Invoke-RestMethod "$base/sales/batches?productId=$($mango.id)" -Headers $h) | Where-Object { -not $_.expiryDate -or [datetime]$_.expiryDate -gt (Get-Date).AddDays(30) } | Sort-Object { -[double]$_.qty } | Select-Object -First 1
$customers = Invoke-RestMethod "$base/sales/customers" -Headers $h
$ganesh = $customers | Where-Object code -eq 'C00001'
$cash = $customers | Where-Object code -eq 'CASH'
$today = (Get-Date).ToString('yyyy-MM-dd')
$stamp = Get-Date -Format 'HHmmss'
Check 'stock available for test' { Assert ($vb.qty -ge 20 -and $mb.qty -ge 10) "need stock: vanilla $($vb.qty), mango $($mb.qty) (run purchase-test first)"; "vanilla $($vb.batchNo)=$($vb.qty), mango $($mb.batchNo)=$($mb.qty)" }

$bill = @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'
  lines = @(
    @{ productId = $vanilla.id; batchId = $vb.batchId; qty = 10; freeQty = 1; rate = 20 },
    @{ productId = $mango.id; batchId = $mb.batchId; qty = 5; rate = 15 }
  ) }
$vBefore = BatchQty $vanilla.id $vb.batchNo
$s = $null
Check 'save credit bill (2 items)' { $script:s = Post '/sales' $bill; "$($s.docNo) net $($s.netAmount)" }
Check 'GST, rounding and due date' {
  Assert ([decimal]$s.taxableAmount -eq 275) "taxable $($s.taxableAmount)"
  Assert ([decimal]$s.cgstAmount -eq 24.75 -and [decimal]$s.sgstAmount -eq 24.75) "cgst/sgst $($s.cgstAmount)/$($s.sgstAmount)"
  Assert ([decimal]$s.roundOff -eq 0.5) "roundOff $($s.roundOff)"
  Assert ([decimal]$s.netAmount -eq 325) "net $($s.netAmount)"
  $due = ([datetime]$s.dueDate).ToUniversalTime().ToString('yyyy-MM-dd')
  Assert ($due -eq (Get-Date).AddDays(15).ToString('yyyy-MM-dd')) "due $due"
  'taxable 275, CGST 24.75, SGST 24.75, round-off +0.50, net 325, due in 15 days'
}
Check 'stock reduced (qty + free)' { $now = BatchQty $vanilla.id $vb.batchNo; Assert (($vBefore - $now) -eq 11) "fell by $($vBefore - $now)"; "vanilla $vBefore → $now" }
Check 'cost of goods recorded' { Assert ([decimal]$s.costAmount -gt 0) 'no cost'; "cost $($s.costAmount), profit $([decimal]$s.taxableAmount - [decimal]$s.costAmount)" }
Check 'more than stock rejected' { $b = $bill.Clone(); $b.lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 99999; rate = 20 }); Rejected { Post '/sales' $b } }
Check 'price above MRP rejected' { $b = $bill.Clone(); $b.lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 29 }); Rejected { Post '/sales' $b } }
Check 'bad discount rejected' { $b = $bill.Clone(); $b.lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 20; discPct = 150 }); Rejected { Post '/sales' $b } }
Check 'customer balance includes the bill' { $i = Invoke-RestMethod "$base/sales/customer-info?customerId=$($ganesh.id)" -Headers $h; Assert ($i.outstanding -ge 325) "outstanding $($i.outstanding)"; "outstanding $($i.outstanding), unpaid bills $($i.unpaidBills)" }
Check 'last rate for customer' { $r = Invoke-RestMethod "$base/sales/last-rate?productId=$($vanilla.id)&customerId=$($ganesh.id)" -Headers $h; "$(@($r).Count) earlier sale(s), last rate $(@($r)[0].rate)" }

# Credit limit warning
$tight = $null
Check 'credit limit: warning, then accepted' {
  $script:tight = Invoke-RestMethod "$base/masters/customers" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ name = "Tight Credit $stamp"; creditLimit = 100; creditDays = 7; stateCode = '33' } | ConvertTo-Json)
  $b = @{ docDate = $today; customerId = $tight.id; billType = 'CREDIT'; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 10; rate = 20 }) }
  $msg = Rejected { Post '/sales' $b } 409
  $b.acceptCreditWarning = $true
  $x = Post '/sales' $b
  $script:tightSale = $x
  "warned: '$msg' → saved $($x.docNo) after confirming"
}
Check 'cash bill skips credit check' {
  $b = @{ docDate = $today; customerId = $tight.id; billType = 'CASH'; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 20 }) }
  $x = Post '/sales' $b; $null = Post "/sales/$($x.id)/cancel" @{}; "saved $($x.docNo) without warning, then cancelled"
}
Check 'inter-state customer uses IGST' {
  $ka = Invoke-RestMethod "$base/masters/customers" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ name = "Mysore Stores $stamp"; stateCode = '29'; gstRegType = 'REGULAR'; gstin = '29ABCDE1234F1Z5' } | ConvertTo-Json)
  $b = @{ docDate = $today; customerId = $ka.id; billType = 'CASH'; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 5; rate = 20 }) }
  $x = Post '/sales' $b
  Assert ([decimal]$x.igstAmount -eq 18 -and [decimal]$x.cgstAmount -eq 0) "igst $($x.igstAmount)"
  $null = Post "/sales/$($x.id)/cancel" @{}
  "IGST $($x.igstAmount), net $($x.netAmount) (cancelled after check)"
}
Check 'edit bill updates stock' {
  $before = BatchQty $vanilla.id $vb.batchNo
  $b = @{ docDate = $today; customerId = $tight.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 12; rate = 20 }) }
  $x = Put "/sales/$($tightSale.id)" $b
  $after = BatchQty $vanilla.id $vb.batchNo
  Assert (($before - $after) -eq 2) "stock changed by $($before - $after), expected -2"
  "qty 10 → 12, net $($x.netAmount), stock -2"
}
Check 'printed bill cannot be edited' {
  $null = Post "/sales/$($tightSale.id)/printed" @{}
  $b = @{ docDate = $today; customerId = $tight.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 11; rate = 20 }) }
  Rejected { Put "/sales/$($tightSale.id)" $b }
}
Check 'cancel bill returns stock' {
  $before = BatchQty $vanilla.id $vb.batchNo
  $x = Post "/sales/$($tightSale.id)/cancel" @{}
  $after = BatchQty $vanilla.id $vb.batchNo
  Assert ($x.status -eq 'CANCELLED' -and ($after - $before) -eq 12) "stock +$($after - $before)"
  'cancelled, stock +12'
}
Check 'purchase cannot be cancelled once sold' {
  $p = (Invoke-RestMethod "$base/purchases" -Headers $h) | Where-Object { $_.status -eq 'SAVED' -and $_.supplierInvoiceNo -like 'SF-*' -and $_.supplierInvoiceNo -ne 'SF-UI-001' } | Select-Object -First 1
  $pl = Invoke-RestMethod "$base/purchases/$($p.id)" -Headers $h
  if (-not ($pl.lines | Where-Object batchId -eq $vb.batchId)) { return 'skipped: no purchase of the sold batch' }
  Rejected { Post "/purchases/$($p.id)/cancel" @{} } 409
}
Check 'register' { $r = Invoke-RestMethod "$base/sales" -Headers $h; "$($r.Count) invoices: $(($r | Select-Object -First 4 | ForEach-Object { "$($_.docNo) $($_.status)" }) -join ', ')" }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 220
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
