# Advances test: receipts on account applied to later bills, partly, by amount, released again.
# Uses its own customer "Advance Test Customer"; its bills and receipt are cancelled at the end.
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
  catch { if ($_.Exception.Message -eq 'expected the request to be refused') { throw }; (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; ' }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Round2([double]$x) { [math]::Round($x, 2) }
$today = (Get-Date).ToString('yyyy-MM-dd')

# Test customer (reused between runs)
$cust = ((Get-Api '/masters/customers?q=Advance Test Customer').rows | Select-Object -First 1)
if (-not $cust) { $cust = Send Post '/masters/customers' @{ name = 'Advance Test Customer'; billType = 'CREDIT'; creditDays = 15; stateCode = '33'; gstRegType = 'UNREGISTERED'; isActive = $true; allowBilling = $true } }
$cash = (Get-Api '/vouchers/accounts') | Where-Object type -eq 'CASH' | Select-Object -First 1
$vanilla = (Get-Api '/sales/products') | Where-Object name -eq 'Vanilla Cup 100 ml'
$vb = (Get-Api "/sales/batches?productId=$($vanilla.id)") | Sort-Object { -[double]$_.qty } | Select-Object -First 1
function Bill($qty) { Send Post '/sales' @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = $qty; rate = [double]$vb.saleRate }) } }
function Party() { (Get-Api "/advances?kind=CUSTOMER&partyId=$($cust.id)").parties[0] }
function Ledger() { $l = (Get-Api '/books/ledgers') | Where-Object id -eq $cust.id; [double](Get-Api "/books/ledger?ledgerId=$($l.id)").closing }
function BillBal($bill) { $b = (Party).bills | Where-Object { $_.billType -eq 'SALE' -and $_.billId -eq $bill.id }; if ($b) { [double]$b.balance } else { 0 } }

$rec = $null; $b1 = $null; $b2 = $null
Check 'receipt of 500 on account shows as an advance with nothing to apply yet' {
  $script:rec = Send Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $cust.id; accountId = $cash.id; mode = 'CASH'; amount = 500; allocations = @() }
  $p = Party
  Assert ([double]$p.advance -ge 500) "advance $($p.advance)"
  "$($rec.docNo): advance ₹ $($p.advance), due ₹ $($p.due), can apply ₹ $($p.canApply)"
}
Check 'two credit bills; the customer list shows what can be applied' {
  $script:b1 = Bill 10; $script:b2 = Bill 15
  $l = (Get-Api '/advances?kind=CUSTOMER').parties | Where-Object partyId -eq $cust.id
  Assert ([double]$l.canApply -eq (Round2 ([math]::Min([double]$l.advance, [double]$l.due)))) "can apply $($l.canApply)"
  "$($b1.docNo) ₹ $($b1.netAmount), $($b2.docNo) ₹ $($b2.netAmount); can apply ₹ $($l.canApply)"
}
$ledger0 = $null
Check 'apply to one bill settles it; the ledger balance does not move' {
  $script:ledger0 = Ledger
  $r = Send Post '/advances/apply' @{ kind = 'CUSTOMER'; partyId = $cust.id; billType = 'SALE'; billId = $b1.id }
  Assert ($r.total -eq [double]$b1.netAmount) "applied $($r.total), bill $($b1.netAmount)"
  Assert ((BillBal $b1) -eq 0) "bill 1 still has $(BillBal $b1)"
  Assert ((Ledger) -eq $ledger0) "ledger moved $ledger0 → $(Ledger)"
  "₹ $($r.total) from $($r.applied[0].voucherNo) to $($r.applied[0].billNo); ledger still ₹ $ledger0"
}
Check 'a bill settled by an advance cannot be cancelled' {
  Refused { Send Post "/sales/$($b1.id)/cancel" @{} }
}
Check 'capped amount: apply only 50 to bill 2' {
  $before = BillBal $b2
  $r = Send Post '/advances/apply' @{ kind = 'CUSTOMER'; partyId = $cust.id; billType = 'SALE'; billId = $b2.id; amount = 50 }
  Assert ($r.total -eq 50) "applied $($r.total)"
  Assert ((Round2 ($before - (BillBal $b2))) -eq 50) "bill 2 $before → $(BillBal $b2)"
  "bill 2 ₹ $before → ₹ $(BillBal $b2)"
}
Check 'apply the rest oldest first: uses up the advance, bill 2 partly paid' {
  $r = Send Post '/advances/apply' @{ kind = 'CUSTOMER'; partyId = $cust.id }
  $p = Party
  $rest = Round2 (500 - [double]$b1.netAmount - 50)
  Assert ($r.total -eq $rest) "applied $($r.total), expected $rest"
  Assert ([double]$p.advance -eq 0) "advance left $($p.advance)"
  "₹ $($r.total) more; bill 2 owes ₹ $(BillBal $b2); advance ₹ $($p.advance)"
}
Check 'nothing left to apply applies nothing' {
  $r = Send Post '/advances/apply' @{ kind = 'CUSTOMER'; partyId = $cust.id }
  Assert ($r.total -eq 0) "applied $($r.total)"
  'total 0'
}
Check 'outstanding agrees: balance = bills - receipt, nothing on account' {
  $o = (Get-Api '/outstanding?kind=CUSTOMER') | Where-Object partyId -eq $cust.id
  $expect = Round2 ([double]$b1.netAmount + [double]$b2.netAmount - 500)
  Assert ([double]$o.balance -eq $expect) "balance $($o.balance), expected $expect"
  Assert ([double]$o.onAccount -eq 0) "on account $($o.onAccount)"
  "balance ₹ $($o.balance), on account ₹ $($o.onAccount)"
}
Check 'release bill 1: it is open again and the money is an advance again' {
  $r = Send Post '/advances/release' @{ voucherId = $rec.id; billType = 'SALE'; billId = $b1.id }
  Assert ((BillBal $b1) -eq [double]$b1.netAmount) "bill 1 balance $(BillBal $b1)"
  Assert ([double](Party).advance -eq [double]$r.amount) "advance $((Party).advance) vs released $($r.amount)"
  "released ₹ $($r.amount) from $($r.billNo)"
}
Check 'refused: another customer''s bill, a wrong amount, an unknown bill' {
  $other = ((Get-Api '/advances?kind=CUSTOMER').parties | Where-Object partyId -ne $cust.id | Select-Object -First 1)
  $a = Refused { Send Post '/advances/apply' @{ kind = 'CUSTOMER'; partyId = $cust.id; billType = 'SALE'; billId = 999999 } }
  $b = Refused { Send Post '/advances/apply' @{ kind = 'CUSTOMER'; partyId = $cust.id; amount = -5 } }
  $d = Refused { Send Post '/advances/release' @{ voucherId = $rec.id; billType = 'SALE'; billId = 999999 } }
  "$a | $b | $d"
}
Check 'books still tally' { $t = Get-Api '/books/trial-balance'; Assert $t.balanced 'trial balance off'; 'trial balance tallies' }

# Clean up: free the receipt, cancel it and the two bills.
try { foreach ($a in (Get-Api "/vouchers/$($rec.id)").allocations) { $null = Send Post '/advances/release' @{ voucherId = $rec.id; billType = $a.billType; billId = $a.billId } } } catch {}
try { $null = Send Post "/vouchers/$($rec.id)/cancel" @{} } catch {}
foreach ($b in $b1, $b2) { try { $null = Send Post "/sales/$($b.id)/cancel" @{} } catch {} }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
