# Core reports test: every report runs, and its totals agree with the books. Read-only.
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
function Report($key, $qs = '') { Get-Api "/reports/$key$(if ($qs) { "?$qs" })" }
$all = Get-Api '/books/ledgers'
function Bal($name) {
  $l = $all | Where-Object name -eq $name | Select-Object -First 1
  if (-not $l) { return 0 } # system ledgers are created on first use
  [double](Get-Api "/books/ledger?ledgerId=$($l.id)").closing
}
$pl = Get-Api '/books/profit-loss'
function PlGroup($side, $name) { [double](($pl.trading.$side | Where-Object group -eq $name).amount) }

Check 'report list: nineteen reports in four sections' {
  $l = Get-Api '/reports'
  Assert (@($l).Count -eq 19) "$(@($l).Count) reports"
  ($l | Group-Object section | ForEach-Object { "$($_.Name) $($_.Count)" }) -join ', '
}
Check 'every report runs' {
  $l = Get-Api '/reports'
  ($l | ForEach-Object { $r = Report $_.key; "$($_.key)=$(@($r.rows).Count)" }) -join ', '
}
Check 'sales: register taxable = item-wise taxable; item-wise with returns = Sales ledgers' {
  $reg = (Report 'sales-register').rows
  $items = (Report 'sales-items' 'includeReturns=false').rows
  $net = (Report 'sales-items').rows
  Assert ((Sum $reg 'taxable') -eq (Sum $items 'taxable')) "register $(Sum $reg 'taxable') vs items $(Sum $items 'taxable')"
  Assert ((Sum $reg 'cost') -eq (Sum $items 'cost')) "cost: register $(Sum $reg 'cost') vs items $(Sum $items 'cost')"
  $books = PlGroup 'credit' 'Sales Accounts'
  Assert ((Sum $net 'taxable') -eq (Round2 $books)) "items net $(Sum $net 'taxable') vs Sales Accounts $books"
  "bills $(@($reg).Count), taxable $(Sum $reg 'taxable'), net of returns $(Sum $net 'taxable') = books; profit $(Sum $reg 'profit')"
}
Check 'purchase: register taxable = item-wise; with returns = Purchase ledgers' {
  $reg = (Report 'purchase-register').rows
  $items = (Report 'purchase-items' 'includeReturns=false').rows
  $net = (Report 'purchase-items').rows
  Assert ((Sum $reg 'taxable') -eq (Sum $items 'taxable')) "register $(Sum $reg 'taxable') vs items $(Sum $items 'taxable')"
  $books = PlGroup 'debit' 'Purchase Accounts'
  Assert ((Sum $net 'taxable') -eq (Round2 $books)) "items net $(Sum $net 'taxable') vs Purchase Accounts $books"
  "bills $(@($reg).Count), net taxable $(Sum $net 'taxable') = books"
}
Check 'GST outward tax = Output GST ledgers' {
  $r = (Report 'gst-outward').rows
  $books = Round2 (-((Bal 'Output CGST') + (Bal 'Output SGST') + (Bal 'Output IGST') + (Bal 'Output GST Cess')))
  Assert ((Sum $r 'tax') -eq $books) "report $(Sum $r 'tax') vs ledgers $books"
  "output GST $books; CGST $(Sum $r 'cgst'), SGST $(Sum $r 'sgst'), IGST $(Sum $r 'igst')"
}
Check 'GST inward tax = Input GST ledgers' {
  $r = (Report 'gst-inward').rows
  $books = Round2 ((Bal 'Input CGST') + (Bal 'Input SGST') + (Bal 'Input IGST') + (Bal 'Input GST Cess'))
  Assert ((Sum $r 'tax') -eq $books) "report $(Sum $r 'tax') vs ledgers $books"
  "input GST $books (goods $(Sum ($r | Where-Object source -eq 'Goods') 'tax'), expenses $(Sum ($r | Where-Object source -ne 'Goods') 'tax'))"
}
Check 'GST summary net = output - input' {
  $s = (Report 'gst-summary').rows
  Assert ((Sum $s 'net') -eq (Round2 ((Sum $s 'outTax') - (Sum $s 'inTax')))) 'net does not add up'
  Assert ((Sum $s 'outTax') -eq (Sum (Report 'gst-outward').rows 'tax')) 'output differs from GSTR-1 register'
  ($s | ForEach-Object { "$($_.month): out $($_.outTax) in $($_.inTax) net $($_.net)" }) -join '; '
}
Check 'current stock value = batch stock value = closing stock in P&L' {
  $cs = (Report 'current-stock').rows
  $bs = (Report 'batch-stock').rows
  Assert ((Sum $cs 'value') -eq (Sum $bs 'value')) "current $(Sum $cs 'value') vs batch $(Sum $bs 'value')"
  Assert ((Sum $cs 'value') -eq (Round2 $pl.closingStock.value)) "current $(Sum $cs 'value') vs P&L $($pl.closingStock.value)"
  "$(@($cs).Count) products, ₹ $(Sum $cs 'value') at cost, ₹ $(Sum $cs 'mrpValue') at MRP"
}
Check 'stock ledger closing balance = current stock, product by product' {
  $cs = (Report 'current-stock').rows
  $sl = (Report 'stock-ledger').rows
  $bad = @()
  foreach ($p in $cs) {
    $last = $sl | Where-Object product -eq $p.product | Select-Object -Last 1
    if ([double]$last.balance -ne [double]$p.qty) { $bad += "$($p.product): ledger $($last.balance) vs stock $($p.qty)" }
  }
  Assert (-not $bad) ($bad -join '; ')
  "$(@($cs).Count) products agree; $(@($sl).Count) ledger rows"
}
Check 'filters: one customer, one product, expiry window' {
  $cust = ((Report 'sales-register').rows | Select-Object -First 1).customer
  $cid = ((Get-Api '/reports/lookups').customers | Where-Object name -eq $cust | Select-Object -First 1).id
  $one = (Report 'sales-register' "partyId=$cid").rows
  Assert (-not ($one | Where-Object customer -ne $cust)) 'other customers in a one-customer report'
  $prodId = ((Report 'current-stock').rows | Select-Object -First 1).productId
  $sl = (Report 'stock-ledger' "productId=$prodId").rows
  Assert (@($sl | Select-Object -ExpandProperty product -Unique).Count -eq 1) 'stock ledger shows several products'
  $soon = (Report 'batch-stock' 'expiryDays=30').rows
  Assert (-not ($soon | Where-Object { $_.daysLeft -eq $null -or $_.daysLeft -gt 30 })) 'expiry filter let later batches through'
  "${cust}: $(@($one).Count) bills; stock ledger rows $(@($sl).Count); expiring ≤30 days: $(@($soon).Count)"
}
Check 'bad date is refused with 400' {
  try { Report 'sales-register' 'from=31-12-2026' | Out-Null; throw 'accepted' }
  catch { if ($_.Exception.Message -eq 'accepted') { throw 'a bad date was accepted' }; $code = [int]$_.Exception.Response.StatusCode; Assert ($code -eq 400) "got $code"; (($_.ErrorDetails.Message | ConvertFrom-Json).message) }
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
