# P&L and balance sheet test against a running dev server. Adds one small cash expense, then cancels it.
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
function Post($path, $body) { Invoke-RestMethod "$base$path" -Method Post -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 6) }
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Round2([double]$x) { [math]::Round($x, 2) }
function Total($secs) { Round2 (($secs | Measure-Object amount -Sum).Sum) }
$today = (Get-Date).ToString('yyyy-MM-dd')

Check 'gross profit = sales + closing stock - opening stock - purchases - direct expenses' {
  $p = Get-Api '/books/profit-loss'
  $gp = Round2 ((Total $p.trading.credit) + $p.closingStock.value - $p.openingStock.value - (Total $p.trading.debit))
  Assert ($gp -eq $p.grossProfit) "computed $gp, reported $($p.grossProfit)"
  "sales $(Total $p.trading.credit), purchases+direct $(Total $p.trading.debit), stock $($p.openingStock.value) → $($p.closingStock.value), GP $gp"
}
Check 'net profit = gross profit + indirect incomes - indirect expenses' {
  $p = Get-Api '/books/profit-loss'
  $np = Round2 ($p.grossProfit + (Total $p.profitLoss.credit) - (Total $p.profitLoss.debit))
  Assert ($np -eq $p.netProfit) "computed $np, reported $($p.netProfit)"
  "NP $np"
}
Check 'closing stock equals the sum of its products' {
  $p = Get-Api '/books/profit-loss'
  $s = Round2 (($p.closingStock.products | Measure-Object value -Sum).Sum)
  Assert ($s -eq $p.closingStock.value) "products $s vs $($p.closingStock.value)"
  "$(@($p.closingStock.products).Count) products, ₹ $s"
}
Check 'balance sheet balances' {
  $b = Get-Api '/books/balance-sheet'
  Assert $b.balanced "liabilities $($b.totalLiabilities) vs assets $($b.totalAssets)"
  Assert ((Get-Api '/books/profit-loss').netProfit -eq $b.netProfit) 'balance sheet profit differs from P&L'
  "₹ $($b.totalLiabilities) both sides; profit $($b.netProfit); opening difference $($b.openingDifference)"
}
Check 'no income or expense ledger on the balance sheet' {
  $b = Get-Api '/books/balance-sheet'
  $names = @($b.liabilities + $b.assets | ForEach-Object { $_.group })
  Assert (-not ($names | Where-Object { $_ -in 'Sales Accounts','Purchase Accounts','Indirect Expenses','Indirect Incomes','Direct Expenses','Direct Incomes' })) ($names -join ', ')
  $names -join ', '
}
Check 'a new expense lowers net profit and cash by the same amount; cancel restores' {
  $p0 = (Get-Api '/books/profit-loss').netProfit
  $led = (Get-Api '/journals/ledgers?type=EXPENSE') | Where-Object name -eq 'Printing & Stationery' | Select-Object -First 1
  $cash = (Get-Api '/vouchers/accounts') | Where-Object type -eq 'CASH' | Select-Object -First 1
  $x = Post '/journals?type=EXPENSE' @{ docDate = $today; accountId = $cash.id; mode = 'CASH'; narration = 'final-accounts test'; lines = @(@{ ledgerId = $led.id; amount = 75 }) }
  $p1 = (Get-Api '/books/profit-loss').netProfit
  $b1 = Get-Api '/books/balance-sheet'
  $null = Post "/journals/$($x.id)/cancel" @{}
  $p2 = (Get-Api '/books/profit-loss').netProfit
  Assert ((Round2 ($p0 - $p1)) -eq 75) "profit moved by $(Round2 ($p0 - $p1))"
  Assert $b1.balanced 'balance sheet off after the expense'
  Assert ($p2 -eq $p0) 'cancel did not restore profit'
  "NP $p0 → $p1 → $p2"
}
Check 'one-day period at the start of the year' {
  $start = ([datetime](Get-Api '/books/profit-loss').from).ToUniversalTime().ToString('yyyy-MM-dd')
  $p = Get-Api "/books/profit-loss?from=$start&to=$start"
  $entered = (Get-Api '/opening/stock').total
  Assert ($p.openingStock.value -eq $entered) "opening stock $($p.openingStock.value), opening stock entry $entered"
  Assert (([datetime]$p.to).ToUniversalTime().ToString('yyyy-MM-dd') -eq $start) "period ignored: to = $($p.to)"
  "${start}: GP $($p.grossProfit), NP $($p.netProfit), opening stock $($p.openingStock.value)"
}
Check 'P&L for a later period starts from the stock left at its start' {
  $p = Get-Api "/books/profit-loss?from=$today&to=$today"
  $before = Get-Api "/books/balance-sheet?asOf=$(([datetime]$today).AddDays(-1).ToString('yyyy-MM-dd'))"
  Assert ($p.openingStock.value -eq $before.closingStock) "opening $($p.openingStock.value) vs closing the day before $($before.closingStock)"
  "today: opening stock $($p.openingStock.value), NP $($p.netProfit)"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
