# Receipts / payments / outstanding test against a running dev server. Uses the demo customer Sri Ganesh Parlour
# and supplier Sunrise Foods. Leaves one receipt and one payment saved; the rest end up cancelled.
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
function Bills($type, $partyId) { Invoke-RestMethod "$base/vouchers/open-bills?type=$type&partyId=$partyId" -Headers $h }

$today = (Get-Date).ToString('yyyy-MM-dd')
$accounts = Invoke-RestMethod "$base/vouchers/accounts" -Headers $h
$cash = $accounts | Where-Object type -eq 'CASH' | Select-Object -First 1
$bank = $accounts | Where-Object type -eq 'BANK' | Select-Object -First 1
$ganesh = (Invoke-RestMethod "$base/vouchers/parties?type=RECEIPT" -Headers $h) | Where-Object name -eq 'Sri Ganesh Parlour'
$sunrise = (Invoke-RestMethod "$base/vouchers/parties?type=PAYMENT" -Headers $h) | Where-Object name -eq 'Sunrise Foods Pvt Ltd'

$o = Bills 'RECEIPT' $ganesh.id
$start = $o.balance
# Bills dated the same day come in no fixed order: pick one under 400 to settle fully, and another to settle partly.
$b1 = $o.bills | Where-Object { $_.balance -lt 400 -and $_.billType -eq 'SALE' } | Select-Object -First 1
$b2 = $o.bills | Where-Object { $_.billNo -ne $b1.billNo -and $_.balance -gt (400 - $b1.balance) } | Select-Object -First 1
Check 'customer open bills' { Assert ($o.bills.Count -ge 2) "need 2 open bills, found $($o.bills.Count) (run sales-test / bill Sri Ganesh first)"; "balance $start; " + (($o.bills | ForEach-Object { "$($_.billNo)=$($_.balance)" }) -join ', ') }

$rec = $null
Check 'receipt 400 cash, settles bill 1 fully and bill 2 partly' {
  $part = 400 - $b1.balance
  $script:rec = Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $ganesh.id; accountId = $cash.id; mode = 'CASH'; amount = 400; narration = 'test receipt'
    allocations = @(@{ billType = $b1.billType; billId = $b1.billId; amount = $b1.balance }, @{ billType = $b2.billType; billId = $b2.billId; amount = $part }) }
  $after = Bills 'RECEIPT' $ganesh.id
  Assert ([math]::Round($after.balance, 2) -eq [math]::Round($start - 400, 2)) "balance $($after.balance), expected $($start - 400)"
  Assert (-not ($after.bills | Where-Object billNo -eq $b1.billNo)) 'bill 1 still open'
  $left = ($after.bills | Where-Object billNo -eq $b2.billNo).balance
  "$($rec.docNo): balance $start → $($after.balance); $($b1.billNo) closed, $($b2.billNo) left $left"
}
Check 'cannot adjust more than a bill balance' {
  $after = Bills 'RECEIPT' $ganesh.id; $x = $after.bills | Where-Object billNo -eq $b2.billNo
  Rejected { Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $ganesh.id; accountId = $cash.id; mode = 'CASH'; amount = 1000; allocations = @(@{ billType = $x.billType; billId = $x.billId; amount = $x.balance + 10 }) } }
}
Check 'adjusted total cannot exceed amount' {
  $after = Bills 'RECEIPT' $ganesh.id; $x = $after.bills | Where-Object billNo -eq $b2.billNo
  Rejected { Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $ganesh.id; accountId = $cash.id; mode = 'CASH'; amount = 10; allocations = @(@{ billType = $x.billType; billId = $x.billId; amount = 50 }) } }
}
Check 'cheque needs number and date; cash must go to cash account' {
  $a = Rejected { Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $ganesh.id; accountId = $bank.id; mode = 'CHEQUE'; amount = 10; allocations = @() } }
  $b = Rejected { Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $ganesh.id; accountId = $bank.id; mode = 'CASH'; amount = 10; allocations = @() } }
  "$a | $b"
}
$adv = $null
Check 'on-account receipt (no bills) reduces balance' {
  $before = (Bills 'RECEIPT' $ganesh.id).balance
  $script:adv = Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $ganesh.id; accountId = $bank.id; mode = 'UPI'; reference = 'UPI123456'; amount = 50; allocations = @() }
  $after = Bills 'RECEIPT' $ganesh.id
  Assert ([math]::Round($before - $after.balance, 2) -eq 50) "fell by $($before - $after.balance)"
  Assert ($after.onAccount -ge 50) "onAccount $($after.onAccount)"
  "$($adv.docNo): balance $before → $($after.balance), on account $($after.onAccount)"
}
Check 'billing credit box sees receipts' { $i = Invoke-RestMethod "$base/sales/customer-info?customerId=$($ganesh.id)" -Headers $h; $o2 = Bills 'RECEIPT' $ganesh.id; Assert ($i.outstanding -eq $o2.balance) "billing $($i.outstanding) vs outstanding $($o2.balance)"; "billing shows $($i.outstanding)" }
Check 'paid invoice cannot be cancelled' { Rejected { Post "/sales/$($b1.billId)/cancel" @{} } }
Check 'edit receipt: move adjustment off bill 2' {
  $r = Invoke-RestMethod "$base/vouchers/$($rec.id)" -Headers $h
  $x = Put "/vouchers/$($rec.id)" @{ docDate = $today; partyId = $ganesh.id; accountId = $cash.id; mode = 'CASH'; amount = 400; allocations = @(@{ billType = $b1.billType; billId = $b1.billId; amount = $b1.balance }) }
  $after = Bills 'RECEIPT' $ganesh.id
  $b2now = ($after.bills | Where-Object billNo -eq $b2.billNo).balance
  Assert ($b2now -eq $b2.balance) "bill 2 balance $b2now, expected back to $($b2.balance)"
  "bill 2 back to $b2now, on account now $($after.onAccount)"
}
Check 'cancel on-account receipt restores balance' {
  $before = (Bills 'RECEIPT' $ganesh.id).balance
  $null = Post "/vouchers/$($adv.id)/cancel" @{}
  $after = (Bills 'RECEIPT' $ganesh.id).balance
  Assert ([math]::Round($after - $before, 2) -eq 50) "rose by $($after - $before)"
  "balance $before → $after"
}

# Supplier payment
$pay = $null
Check 'supplier payment by bank transfer settles a purchase' {
  $s = Bills 'PAYMENT' $sunrise.id
  $p1 = $s.bills[0]
  $script:pay = Post '/vouchers?type=PAYMENT' @{ docDate = $today; partyId = $sunrise.id; accountId = $bank.id; mode = 'BANK'; reference = 'UTR998877'; amount = $p1.balance; allocations = @(@{ billType = $p1.billType; billId = $p1.billId; amount = $p1.balance }) }
  $after = Bills 'PAYMENT' $sunrise.id
  Assert ([math]::Round($s.balance - $after.balance, 2) -eq [math]::Round($p1.balance, 2)) 'supplier balance did not drop'
  $script:paidPurchase = $p1
  "$($pay.docNo): paid $($p1.billNo) $($p1.balance); supplier balance $($s.balance) → $($after.balance)"
}
Check 'paid purchase cannot be cancelled' { Rejected { Post "/purchases/$($paidPurchase.billId)/cancel" @{} } }
Check 'outstanding report with ageing' {
  $rows = Invoke-RestMethod "$base/outstanding?kind=CUSTOMER" -Headers $h
  $g = $rows | Where-Object partyName -eq 'Sri Ganesh Parlour'
  $agesum = $g.ageing.notDue + $g.ageing.d0_30 + $g.ageing.d31_60 + $g.ageing.d61_90 + $g.ageing.d90plus
  Assert ([math]::Round($agesum - $g.onAccount, 2) -eq [math]::Round($g.balance, 2)) "ageing $agesum - on account $($g.onAccount) <> balance $($g.balance)"
  $sup = Invoke-RestMethod "$base/outstanding?kind=SUPPLIER" -Headers $h
  "$($rows.Count) customers / $($sup.Count) suppliers with balances; Ganesh $($g.balance) (not due $($g.ageing.notDue))"
}
Check 'registers' { $r = Invoke-RestMethod "$base/vouchers?type=RECEIPT" -Headers $h; $p = Invoke-RestMethod "$base/vouchers?type=PAYMENT" -Headers $h; "receipts: $(($r | ForEach-Object { "$($_.docNo) $($_.status)" }) -join ', '); payments: $(($p | ForEach-Object docNo) -join ', ')" }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 220
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
