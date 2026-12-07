# Banking & cheques (23): PDC register, bank dates, statement matching, BRS, bounce / undo bounce.
# Period closing (39): day end, month end, lock up to a day, year end readiness.
# Everything the test makes is cancelled again and the lock is removed at the end.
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
function BillBalance($partyId, $billId) { [double](((Get-Api "/vouchers/open-bills?type=RECEIPT&partyId=$partyId").bills | Where-Object billId -eq $billId).balance) }
function Cheque($id) { (Get-Api '/banking/cheques?kind=RECEIVED').rows | Where-Object id -eq $id }

$today = (Get-Date).ToString('yyyy-MM-dd')
$yesterday = (Get-Date).AddDays(-1).ToString('yyyy-MM-dd')
$ganesh = (Get-Api '/sales/customers') | Where-Object code -eq 'C00001'
$vanilla = (Get-Api '/sales/products') | Where-Object name -like 'Vanilla*'
$vb = (Get-Api "/sales/batches?productId=$($vanilla.id)") | Sort-Object { -[double]$_.qty } | Select-Object -First 1
$bank = (Get-Api '/vouchers/accounts') | Where-Object type -eq 'BANK' | Select-Object -First 1

$inv = Send Post '/sales' @{ docDate = $today; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 10; rate = 20 }) }
$chqNo = [string](Get-Random -Minimum 100000 -Maximum 999999)
$pdc = $null; $chq = $null

# ───────────── 23 cheques & bank reconciliation ─────────────
Check '23 post-dated cheque settles the bill and shows as PDC; a cheque due today shows as pending' {
  $script:pdc = Send Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $ganesh.id; accountId = $bank.id; mode = 'CHEQUE'; chequeNo = $chqNo; chequeDate = (Get-Date).AddDays(10).ToString('yyyy-MM-dd'); bankName = 'SBI'; amount = 236; allocations = @(@{ billType = 'SALE'; billId = $inv.id; amount = 236 }) }
  $script:chq = Send Post '/vouchers?type=RECEIPT' @{ docDate = $today; partyId = $ganesh.id; accountId = $bank.id; mode = 'CHEQUE'; chequeNo = "$($chqNo)7"; chequeDate = $today; bankName = 'HDFC'; amount = 100; allocations = @() }
  $a = Cheque $pdc.id; $b = Cheque $chq.id
  Assert ($a.state -eq 'PDC' -and $a.daysToGo -eq 10) "pdc $($a.state) $($a.daysToGo)"
  Assert ($b.state -eq 'PENDING') "cheque $($b.state)"
  Assert ((BillBalance $ganesh.id $inv.id) -eq 0) 'bill not settled'
  $t = (Get-Api '/banking/cheques?kind=RECEIVED&state=PDC').totals
  "$($pdc.docNo) PDC in $($a.daysToGo) days; $($chq.docNo) pending; PDC total ₹ $($t.PDC)"
}
$brs0 = $null
Check '23 BRS: both deposits wait for the bank; bank balance = book − deposits not credited' {
  $script:brs0 = Get-Api "/banking/brs/$($bank.id)"
  $rows = $brs0.rows | Where-Object { $_.sourceType -eq 'RECEIPT' -and $_.sourceId -in @($pdc.id, $chq.id) }
  Assert (@($rows).Count -eq 2 -and -not ($rows | Where-Object cleared)) 'rows'
  Assert ([math]::Abs($brs0.bankBalance - ($brs0.bookBalance - $brs0.depositsPending + $brs0.paymentsPending)) -lt 0.01) 'formula'
  "book ₹ $($brs0.bookBalance) − not credited ₹ $($brs0.depositsPending) + not debited ₹ $($brs0.paymentsPending) = bank ₹ $($brs0.bankBalance)"
}
Check '23 statement matching finds the cheque by number and amount' {
  $m = Send Post "/banking/brs/$($bank.id)/match" @{ lines = @(@{ date = $today; description = "CLG CHQ $($chqNo)7 GANESH"; deposit = 100 }, @{ date = $today; description = 'UNKNOWN'; deposit = 12345.67 }) }
  Assert ($m[0].match.sourceId -eq $chq.id -and $m[0].match.sure) 'not matched'
  Assert (-not $m[1].match) 'false match'
  "line 1 → $($m[0].match.docNo) (by cheque no.), line 2 → no match"
}
Check '23 bank date clears the cheque; BRS pending drops by 100; bank date before entry refused' {
  $x = Refused 400 { Send Post "/banking/brs/$($bank.id)/dates" @{ items = @(@{ sourceType = 'RECEIPT'; sourceId = $chq.id; bankDate = $yesterday }) } }
  $null = Send Post "/banking/brs/$($bank.id)/dates" @{ items = @(@{ sourceType = 'RECEIPT'; sourceId = $chq.id; bankDate = $today }) }
  Assert ((Cheque $chq.id).state -eq 'CLEARED') 'not cleared'
  $b = Get-Api "/banking/brs/$($bank.id)"
  Assert ([math]::Abs($brs0.depositsPending - $b.depositsPending - 100) -lt 0.01) "pending $($b.depositsPending)"
  "early date: $x; cleared; pending ₹ $($brs0.depositsPending) → ₹ $($b.depositsPending)"
}
Check '23 a cleared cheque cannot bounce; bounce needs a reason' {
  $a = Refused 400 { Send Post "/banking/cheques/$($chq.id)/bounce" @{ date = $today; reason = 'x' } }
  $b = Refused 400 { Send Post "/banking/cheques/$($pdc.id)/bounce" @{ date = $today } }
  "$a | $b"
}
Check '23 bounce: bill due again, books reversed on the bounce day, voucher locked; undo bounce restores' {
  $led0 = (Get-Api "/books/ledger?ledgerId=$($ganesh.id)").closing
  $null = Send Post "/banking/cheques/$($pdc.id)/bounce" @{ date = $today; reason = 'Funds insufficient' }
  $a = Cheque $pdc.id
  Assert ($a.state -eq 'BOUNCED') "state $($a.state)"
  Assert ((BillBalance $ganesh.id $inv.id) -eq 236) 'bill not due again'
  $led1 = (Get-Api "/books/ledger?ledgerId=$($ganesh.id)").closing
  Assert ([math]::Abs($led1 - $led0 - 236) -lt 0.01) "ledger $led0 → $led1"
  $e = Refused 400 { Send Put "/vouchers/$($pdc.id)" @{ docDate = $today; partyId = $ganesh.id; accountId = $bank.id; mode = 'CHEQUE'; chequeNo = $chqNo; chequeDate = $today; amount = 236; allocations = @() } }
  $null = Send Post "/banking/cheques/$($pdc.id)/unbounce" @{}
  Assert ((Cheque $pdc.id).state -eq 'PDC' -and (BillBalance $ganesh.id $inv.id) -eq 0) 'undo failed'
  "bounced: bill 236 due, customer ledger ₹ $led0 → ₹ $led1; edit: $e; undo → PDC, bill settled"
}
Check '23 cheque register filters by state' {
  $s = Get-Api '/banking/cheques?kind=RECEIVED&state=CLEARED'
  Assert (($s.rows | Where-Object id -eq $chq.id) -and -not ($s.rows | Where-Object state -ne 'CLEARED')) 'filter'
  "cleared: $(@($s.rows).Count); totals PDC ₹ $($s.totals.PDC), pending ₹ $($s.totals.PENDING), cleared ₹ $($s.totals.CLEARED), bounced ₹ $($s.totals.BOUNCED)"
}

# ───────────── 39 period closing ─────────────
Check '39 day end: summary of the day and exceptions' {
  $d = Get-Api "/closing/day-end?date=$today"
  Assert ($d.summary.sales.count -ge 1 -and $d.summary.receipts.byMode.CHEQUE -ge 336) "sales $($d.summary.sales.count) cheque $($d.summary.receipts.byMode.CHEQUE)"
  $warn = ($d.checks | Where-Object { -not $_.ok } | ForEach-Object { $_.name }) -join ', '
  "$($d.summary.sales.count) bills ₹ $($d.summary.sales.total), cheques ₹ $($d.summary.receipts.byMode.CHEQUE); $(@($d.checks).Count) checks; to look at: $warn"
}
Check '39 month end: checks and result of the month' {
  $m = Get-Api "/closing/month-end?month=$((Get-Date).ToString('yyyy-MM'))"
  $tb = $m.checks | Where-Object name -eq 'Trial balance tallies'
  Assert $tb.ok 'trial balance'
  "$($m.month): $(@($m.checks | Where-Object ok).Count)/$(@($m.checks).Count) checks ok; net profit ₹ $($m.result.netProfit); can lock: $($m.canLock)"
}
$old = $null
# A stock count left in draft (the sample data leaves one for the user to count) stops a lock on or after its date.
# The test then locks up to the day before the oldest draft instead of yesterday, and checks the draft rule itself.
$draftDays = @((Get-Api '/stock-counts?status=DRAFT') | ForEach-Object { ([datetime]$_.docDate).ToUniversalTime().ToString('yyyy-MM-dd') } | Where-Object { $_ -le $yesterday } | Sort-Object)
$lockDay = if ($draftDays.Count) { ([datetime]$draftDays[0]).AddDays(-1).ToString('yyyy-MM-dd') } else { $yesterday }
Check '39 lock up to yesterday (or before a draft count): entries and cancels on or before it are refused, later ones allowed' {
  $d = if ($draftDays.Count) { $m = Refused 400 { Send Post '/closing/lock' @{ upto = $yesterday } }; Assert ($m -like '*still in draft*') "lock past a draft: $m"; "past the draft count of $($draftDays[0]): $m | " } else { '' }
  $script:old = Send Post '/sales' @{ docDate = $lockDay; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 20 }) }
  $f = Refused 400 { Send Post '/closing/lock' @{ upto = (Get-Date).AddDays(1).ToString('yyyy-MM-dd') } }
  $y = Send Post '/closing/lock' @{ upto = $lockDay }
  Assert (([datetime]$y.lockedUpto).ToUniversalTime().ToString('yyyy-MM-dd') -eq $lockDay) "locked $($y.lockedUpto)"
  $a = Refused 400 { Send Post '/sales' @{ docDate = $lockDay; customerId = $ganesh.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 20 }) } }
  $b = Refused 400 { Send Post "/sales/$($old.id)/cancel" @{} }
  $j = Refused 400 { Send Post '/vouchers?type=RECEIPT' @{ docDate = $lockDay; partyId = $ganesh.id; accountId = $bank.id; mode = 'CHEQUE'; chequeNo = '1'; chequeDate = $lockDay; amount = 1 } }
  $ok = Send Post '/stock-transfers' @{ docDate = $today; fromGodownId = ((Get-Api '/stock/godowns') | Where-Object isDefault).id; toGodownId = ((Get-Api '/stock/godowns') | Where-Object kind -eq 'DAMAGE')[0].id; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1 }) }
  $null = Send Post "/stock-transfers/$($ok.id)/cancel" @{}
  $null = Send Post '/closing/lock' @{ upto = $null }
  $null = Send Post "/sales/$($old.id)/cancel" @{}
  "$d" + "locked up to $lockDay; beyond today: $f | new bill: $a | cancel: $b | receipt: $j | today's transfer allowed; unlocked"
}
Check '39 year end: not before the year is over; books balance' {
  $y = Get-Api '/closing/year-end'
  Assert (-not $y.ready) 'ready before year end'
  $x = Refused 400 { Send Post '/closing/year-end/close' @{} }
  $bs = Get-Api '/books/balance-sheet'
  Assert $bs.balanced 'balance sheet'
  $s = Get-Api '/closing/status'
  "$($s.year.name): $x | net profit ₹ $($y.netProfit), closing stock ₹ $($y.closingStock); balance sheet ₹ $($bs.totalAssets) balanced"
}

# ───────────── cleanup ─────────────
try { $null = Send Post '/closing/lock' @{ upto = $null } } catch {}
if ($old -and $old.status -ne 'CANCELLED') { try { $null = Send Post "/sales/$($old.id)/cancel" @{} } catch {} }
Check 'cleanup: test documents cancelled, data check clean' {
  $null = Send Post "/banking/brs/$($bank.id)/dates" @{ items = @(@{ sourceType = 'RECEIPT'; sourceId = $chq.id; bankDate = $null }) }
  $null = Send Post "/vouchers/$($chq.id)/cancel" @{}
  $null = Send Post "/vouchers/$($pdc.id)/cancel" @{}
  $null = Send Post "/sales/$($inv.id)/cancel" @{}
  $v = Get-Api '/admin/verify'
  $bad = $v.checks | Where-Object { -not $_.ok }
  Assert $v.ok (($bad | ForEach-Object { "$($_.name): $($_.detail) [$($_.items -join '; ')]" }) -join ' | ')
  "$(@($v.checks).Count) data checks pass"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
