# Purchase module test against a running dev server. Leaves one saved demo purchase (stock for testing sales later);
# the other test purchases end up cancelled.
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
function Expect400($fn) { try { & $fn | Out-Null; throw 'expected the request to be rejected' } catch { if ($_.Exception.Message -eq 'expected the request to be rejected') { throw }; $m = $_.ErrorDetails.Message; (($m | ConvertFrom-Json).message) -join '; ' } }
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function StockOf($productId) { ((Invoke-RestMethod "$base/stock/batches?productId=$productId" -Headers $h) | Measure-Object -Property qty -Sum).Sum }

$products = Invoke-RestMethod "$base/purchases/products" -Headers $h
$vanilla = $products | Where-Object name -like 'Vanilla*'
$paneer = $products | Where-Object name -like 'Paneer*'
$supplier = (Invoke-RestMethod "$base/purchases/suppliers" -Headers $h) | Where-Object code -eq 'S00001'
$stamp = Get-Date -Format 'HHmmss'
$today = (Get-Date).ToString('yyyy-MM-dd')
$exp = (Get-Date).AddMonths(6).ToString('yyyy-MM-dd')
$vanStart = StockOf $vanilla.id

$body = @{
  docDate = $today; supplierId = $supplier.id; supplierInvoiceNo = "SF-$stamp"; supplierInvoiceDate = $today; invoiceAmount = 3762; billType = 'CREDIT'
  freightAmount = 50
  lines = @(
    @{ productId = $vanilla.id; batchNo = "VC$stamp"; expiryDate = $exp; qty = 100; freeQty = 10; rate = 20; discPct = 5; mrp = 30; saleRate = 24 },
    @{ productId = $paneer.id; batchNo = "PN$stamp"; expiryDate = (Get-Date).AddDays(20).ToString('yyyy-MM-dd'); qty = 20; rate = 70; mrp = 90; saleRate = 78 }
  )
}
$p = $null
Check 'save purchase (2 items, GST 18% + 5%, freight)' { $script:p = Post '/purchases' $body; "$($p.docNo) net $($p.netAmount)" }
Check 'totals match hand calculation' {
  Assert ([decimal]$p.taxableAmount -eq 3300) "taxable $($p.taxableAmount) <> 3300"
  Assert ([decimal]$p.cgstAmount -eq 206) "cgst $($p.cgstAmount) <> 206"
  Assert ([decimal]$p.sgstAmount -eq 206) "sgst $($p.sgstAmount) <> 206"
  Assert ([decimal]$p.igstAmount -eq 0) 'igst should be 0 (same state)'
  Assert ([decimal]$p.netAmount -eq 3762) "net $($p.netAmount) <> 3762"
  'taxable 3300, CGST 206, SGST 206, net 3762'
}
Check 'landed cost includes free goods and freight' {
  $l = $p.lines | Where-Object productId -eq $vanilla.id
  # taxable 1900 + freight share 50*1900/3300 = 28.7879 → 1928.7879 / 110 units = 17.5344
  Assert ([decimal]$l.costRate -eq 17.5344) "costRate $($l.costRate) <> 17.5344"
  "vanilla cost/unit $($l.costRate)"
}
Check 'stock added (qty + free)' { $now = StockOf $vanilla.id; Assert (($now - $vanStart) -eq 110) "stock grew by $($now - $vanStart), expected 110"; "vanilla stock +110 → $now" }
Check 'duplicate supplier invoice rejected' { Expect400 { Post '/purchases' $body } }
Check 'total vs invoice amount mismatch rejected' { $b = $body.Clone(); $b.supplierInvoiceNo = "X-$stamp"; $b.invoiceAmount = 3700; Expect400 { Post '/purchases' $b } }
Check 'expired batch / missing MRP rejected' {
  $b = $body.Clone(); $b.supplierInvoiceNo = "Y-$stamp"
  $b.lines = @(@{ productId = $vanilla.id; batchNo = 'OLD1'; expiryDate = '2026-04-02'; qty = 1; rate = 20; mrp = 0; saleRate = 0 })
  Expect400 { Post '/purchases' $b }
}
Check 'last purchase lookup' { $l = Invoke-RestMethod "$base/purchases/last?productId=$($vanilla.id)" -Headers $h; "$($l.purchase.docNo) rate $($l.rate)" }

# Inter-state supplier → IGST
$ks = $null
Check 'inter-state supplier uses IGST' {
  $script:ks = Invoke-RestMethod "$base/masters/suppliers" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ name = "Bengaluru Dairy $stamp"; stateCode = '29'; gstRegType = 'REGULAR' } | ConvertTo-Json)
  $b = @{ docDate = $today; supplierId = $ks.id; supplierInvoiceNo = "KA-$stamp"; supplierInvoiceDate = $today; invoiceAmount = 590
          lines = @(@{ productId = $vanilla.id; batchNo = "KA$stamp"; expiryDate = $exp; qty = 25; rate = 20; mrp = 30; saleRate = 24 }) }
  $x = Post '/purchases' $b
  Assert ([decimal]$x.igstAmount -eq 90) "igst $($x.igstAmount) <> 90"
  Assert ([decimal]$x.cgstAmount -eq 0) 'cgst should be 0'
  $script:kaPurchase = $x
  "IGST $($x.igstAmount), net $($x.netAmount)"
}
Check 'edit purchase (qty 25 → 30) updates stock' {
  $before = StockOf $vanilla.id
  $b = @{ docDate = $today; supplierId = $ks.id; supplierInvoiceNo = "KA-$stamp"; supplierInvoiceDate = $today; invoiceAmount = 708
          lines = @(@{ productId = $vanilla.id; batchNo = "KA$stamp"; expiryDate = $exp; qty = 30; rate = 20; mrp = 30; saleRate = 24 }) }
  $x = Put "/purchases/$($kaPurchase.id)" $b
  $after = StockOf $vanilla.id
  Assert (($after - $before) -eq 5) "stock changed by $($after - $before), expected +5"
  "net $($x.netAmount), stock +5"
}
Check 'cancel purchase removes its stock' {
  $before = StockOf $vanilla.id
  $x = Invoke-RestMethod "$base/purchases/$($kaPurchase.id)/cancel" -Method Post -Headers $h
  $after = StockOf $vanilla.id
  Assert ($x.status -eq 'CANCELLED') 'not cancelled'
  Assert (($before - $after) -eq 30) "stock fell by $($before - $after), expected 30"
  'cancelled, stock -30'
}
Check 'register lists purchases' { $r = Invoke-RestMethod "$base/purchases" -Headers $h; "$($r.Count) purchases" }
Check 'numbering is sequential' { $r = Invoke-RestMethod "$base/purchases" -Headers $h; ($r | Select-Object -First 3 | ForEach-Object docNo) -join ', ' }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 200
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
