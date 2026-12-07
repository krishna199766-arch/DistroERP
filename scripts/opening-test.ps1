# Opening stock and opening balances test against a running dev server.
# Adds a test opening-stock line and puts everything back at the end.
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
function Rejected($fn) {
  try { & $fn | Out-Null; throw 'expected the request to be rejected' }
  catch {
    if ($_.Exception.Message -eq 'expected the request to be rejected') { throw }
    $code = [int]$_.Exception.Response.StatusCode
    if ($code -ne 400) { throw "expected 400, got $code" }
    (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; '
  }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Round2([double]$x) { [math]::Round($x, 2) }
$today = (Get-Date).ToString('yyyy-MM-dd')
$products = (Get-Api '/opening/products')
$p1 = $products[0]
# Works alongside whatever opening stock already exists (some of it may be sold): adds one test line, checks the
# effect, then puts the original lines and capital back.
$base0 = Get-Api '/opening/stock'
$baseLines = @($base0.lines | ForEach-Object { @{ productId = $_.productId; batchNo = $_.batchNo; expiryDate = $(if ($_.expiryDate) { ([datetime]$_.expiryDate).ToUniversalTime().ToString('yyyy-MM-dd') } else { $null }); mrp = $_.mrp; costRate = $_.costRate; qty = $_.qty } })
$testLine = @{ productId = $p1.id; batchNo = 'OPN-T'; expiryDate = '2027-12-31'; mrp = $p1.mrp; costRate = 25; qty = 6 }
$stockLines = @($baseLines) + @($testLine)
$cap0 = (Get-Api '/opening/balances').ledgers | Where-Object name -eq 'Capital Account'

Check 'starting point: current opening stock and capital' {
  "opening stock ₹ $($base0.total) in $(@($base0.lines).Count) lines; capital opening $($cap0.amount) $($cap0.drCr)"
}
Check 'opening balance list has no income or expense ledgers' {
  $b = Get-Api '/opening/balances'
  Assert (-not ($b.ledgers | Where-Object { $_.nature -in 'INCOME','EXPENSE' })) 'P&L ledger listed'
  Assert (-not ($b.ledgers | Where-Object name -eq 'Rent')) 'Rent listed'
  "$(@($b.ledgers).Count) ledgers; Dr $($b.totalDebit) Cr $($b.totalCredit) difference $($b.difference)"
}
Check 'opening stock rejects bad lines' {
  Rejected { Send Put '/opening/stock' @{ lines = @(@{ productId = $p1.id; batchNo = 'X'; costRate = 10; qty = 0 }, @{ productId = $p1.id; batchNo = 'Y'; qty = 2; costRate = 0 }, $testLine, $testLine) } }
}
$bs0 = $null; $pl0 = $null; $sale0 = $null
Check 'test line added: value, P&L opening stock, billing stock' {
  $script:bs0 = Get-Api '/books/balance-sheet'; $script:pl0 = Get-Api '/books/profit-loss'
  $script:sale0 = ((Get-Api '/sales/products') | Where-Object id -eq $p1.id).stock
  $s = Send Put '/opening/stock' @{ lines = $stockLines }
  Assert ((Round2 ($s.total - $base0.total)) -eq 150) "total $($s.total), expected $($base0.total) + 150"
  $pl = Get-Api '/books/profit-loss'
  Assert ((Round2 ($pl.openingStock.value - $pl0.openingStock.value)) -eq 150) "P&L opening stock $($pl0.openingStock.value) → $($pl.openingStock.value)"
  Assert ($pl.grossProfit -eq $pl0.grossProfit) "gross profit moved $($pl0.grossProfit) → $($pl.grossProfit) (stock in and out should cancel)"
  $sale1 = ((Get-Api '/sales/products') | Where-Object id -eq $p1.id).stock
  Assert ((Round2 ($sale1 - $sale0)) -eq 6) "billing stock $sale0 → $sale1"
  "$($s.lines.Count) lines ₹ $($s.total); P&L opening stock $($pl.openingStock.value); $($p1.name) billable $sale0 → $sale1"
}
Check 'saving opening stock again replaces it (no doubling)' {
  $s = Send Put '/opening/stock' @{ lines = $stockLines }
  Assert ((Round2 ($s.total - $base0.total)) -eq 150) "total $($s.total)"
  Assert ((Round2 (((Get-Api '/sales/products') | Where-Object id -eq $p1.id).stock - $sale0)) -eq 6) 'stock doubled'
  "still ₹ $($s.total)"
}
Check 'trial balance and balance sheet still tally; opening difference grows by the stock' {
  $t = Get-Api '/books/trial-balance'; $b = Get-Api '/books/balance-sheet'
  Assert $t.balanced "TB Dr $($t.totalDebit) Cr $($t.totalCredit)"
  Assert $b.balanced "BS L $($b.totalLiabilities) A $($b.totalAssets)"
  Assert ((Round2 ($b.openingDifference - $bs0.openingDifference)) -eq 150) "difference $($bs0.openingDifference) → $($b.openingDifference)"
  "TB opening stock $($t.openingStock); difference $($b.openingDifference)"
}
Check 'raising the capital opening clears the difference' {
  $b0 = Get-Api '/opening/balances'
  $cap = $b0.ledgers | Where-Object name -eq 'Capital Account'
  $r = Send Put '/opening/balances' @{ rows = @(@{ id = $cap.id; amount = (Round2 ($cap.amount + $b0.difference)); drCr = 'CR' }) }
  Assert ($r.difference -eq 0) "difference $($r.difference)"
  $b = Get-Api '/books/balance-sheet'
  Assert ($b.balanced -and [math]::Abs($b.openingDifference) -lt 0.01) "BS difference $($b.openingDifference)"
  "capital opening $($r.ledgers | Where-Object name -eq 'Capital Account' | ForEach-Object amount) Cr; difference 0"
}
Check 'income ledger cannot get an opening balance' {
  $rent = (Get-Api '/journals/ledgers?type=EXPENSE') | Where-Object name -eq 'Rent' | Select-Object -First 1
  Rejected { Send Put '/opening/balances' @{ rows = @(@{ id = $rent.id; amount = 100; drCr = 'DR' }) } }
}
Check 'customer opening cannot drop below what receipts settled' {
  $b = Get-Api '/opening/balances'
  $cust = $b.ledgers | Where-Object type -eq 'CUSTOMER' | Select-Object -First 1
  $cash = (Get-Api '/vouchers/accounts') | Where-Object type -eq 'CASH' | Select-Object -First 1
  $null = Send Put '/opening/balances' @{ rows = @(@{ id = $cust.id; amount = 500; drCr = 'DR' }) }
  $rec = Send Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $cust.id; accountId = $cash.id; mode = 'CASH'; amount = 200; allocations = @(@{ billType = 'OPENING'; billId = $null; amount = 200 }) }
  try {
    $msg = Rejected { Send Put '/opening/balances' @{ rows = @(@{ id = $cust.id; amount = 100; drCr = 'DR' }) } }
    $ok = Send Put '/opening/balances' @{ rows = @(@{ id = $cust.id; amount = 250; drCr = 'DR' }) }
  } finally {
    $null = Send Post "/vouchers/$($rec.id)/cancel" @{}
    $null = Send Put '/opening/balances' @{ rows = @(@{ id = $cust.id; amount = $cust.amount; drCr = $cust.drCr }) }
  }
  "$($cust.name): 100 refused ($msg); 250 accepted; restored to $($cust.amount) $($cust.drCr)"
}
Check 'opening stock view lists the lines back' {
  $s = Get-Api '/opening/stock'
  $l = $s.lines | Where-Object batchNo -eq 'OPN-T'
  Assert ($l.qty -eq 6 -and $l.costRate -eq 25) "OPN-T: qty $($l.qty) cost $($l.costRate)"
  "as on $(([datetime]$s.asOn).ToUniversalTime().ToString('yyyy-MM-dd')): " + (($s.lines | ForEach-Object { "$($_.productName) $($_.batchNo) $($_.qty)×$($_.costRate)" }) -join '; ')
}

# Put back the original opening stock and capital opening
$null = Send Put '/opening/stock' @{ lines = $baseLines }
$null = Send Put '/opening/balances' @{ rows = @(@{ id = $cap0.id; amount = $cap0.amount; drCr = $cap0.drCr }) }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
