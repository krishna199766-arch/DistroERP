# Loyalty (30): programme slabs, enrolment, points earned by bills (edit / cancel follow), redemption as a credit
# note or a gift, limits, cancel redemption, expiry. Uses its own test customer; restores the programme.
$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3000/api'
$pw = ((Get-Content (Join-Path $PSScriptRoot '..\apps\api\.env') | Where-Object { $_ -match '^SEED_ADMIN_PASSWORD=' }) -replace '^SEED_ADMIN_PASSWORD=', '').Trim('"')
$c = Invoke-RestMethod "$base/auth/companies"
$demo = $c | Where-Object code -eq 'DEMO'
$h = @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username='admin'; password=$pw; companyId=$demo.id; fyId=$demo.years[0].id } | ConvertTo-Json)).token }
$results = @()
function Check($name, [scriptblock]$fn) {
  try { $d = & $fn; $script:results += [pscustomobject]@{ Test = $name; Result = 'PASS'; Detail = $d } }
  catch { $m = $_.ErrorDetails.Message; if ($m) { try { $m = (($m | ConvertFrom-Json).message) -join '; ' } catch {} } else { $m = $_.Exception.Message }; $script:results += [pscustomobject]@{ Test = $name; Result = 'FAIL'; Detail = $m } }
}
function Get-Api($path) { Invoke-RestMethod "$base$path" -Headers $h }
function Send($method, $path, $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) }
function Refused($status, [scriptblock]$fn) {
  try { & $fn | Out-Null; throw 'expected the request to be refused' }
  catch { if ($_.Exception.Message -eq 'expected the request to be refused') { throw }
          $code = [int]$_.Exception.Response.StatusCode; if ($code -ne $status) { throw "got HTTP $code, expected $status" }
          (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; ' }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }

$tag = Get-Random -Minimum 1000 -Maximum 9999
$today = (Get-Date).ToString('yyyy-MM-dd')
$was = Get-Api '/loyalty/program'
$cust = Send Post '/masters/customers' @{ name = "Loyalty Test $tag"; stateCode = '33'; city = 'Chennai'; creditLimit = 0 }
$vanilla = (Get-Api '/sales/products') | Where-Object name -like 'Vanilla*'
$vb = (Get-Api "/sales/batches?productId=$($vanilla.id)") | Where-Object { -not $_.expiryDate -or [datetime]$_.expiryDate -gt (Get-Date).AddDays(60) } | Sort-Object { -[double]$_.qty } | Select-Object -First 1
$bill = { param($q) Send Post '/sales' @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = $q; rate = 20 }) } }
$bills = @(); $card = $null; $red = $null

Check 'programme saved: slabs, point value, minimum, expiry; bad slabs refused' {
  $a = Refused 400 { Send Put '/loyalty/program' @{ slabs = @(@{ from = 0; pointsPer100 = 1 }, @{ from = 0; pointsPer100 = 2 }); pointValue = 0.5 } }
  $p = Send Put '/loyalty/program' @{ name = 'Test points'; slabs = @(@{ from = 0; pointsPer100 = 1 }, @{ from = 500; pointsPer100 = 2 }); pointValue = 0.5; minRedeemPoints = 10; expiryDays = 365; isActive = $true }
  Assert ($p.isActive -and [double]$p.pointValue -eq 0.5) 'program'
  "1 pt / ₹100, 2 pts / ₹100 from ₹500; point = ₹0.50; min 10 | bad: $a"
}
Check 'customer enrolled with the next card number; enrolling twice refused' {
  $script:card = Send Post '/loyalty/members' @{ partyId = $cust.id }
  $x = Refused 400 { Send Post '/loyalty/members' @{ partyId = $cust.id } }
  Assert ($card.cardNo -like 'LC*') $card.cardNo
  "$($card.cardNo) for $($cust.name) | again: $x"
}
Check 'bills earn points by slab; a cancelled bill takes its points back' {
  $script:bills += & $bill 10   # 236
  $script:bills += & $bill 30   # 708 → slab 2
  $s = Get-Api "/loyalty/statement/$($cust.id)"
  $p1 = [math]::Round([double]$bills[0].netAmount / 100, 2); $p2 = [math]::Round([double]$bills[1].netAmount / 100 * 2, 2)
  Assert ([math]::Abs($s.balance - ($p1 + $p2)) -lt 0.01) "balance $($s.balance) expected $($p1 + $p2)"
  $third = & $bill 5
  $null = Send Post "/sales/$($third.id)/cancel" @{}
  $s2 = Get-Api "/loyalty/statement/$($cust.id)"
  Assert ([math]::Abs($s2.balance - $s.balance) -lt 0.01) 'cancelled bill kept its points'
  "₹ $($bills[0].netAmount) → $p1 pts, ₹ $($bills[1].netAmount) → $p2 pts (higher slab); cancelled bill: no points; balance $($s2.balance) (worth ₹ $($s2.worth))"
}
Check 'redeem 10 points as a discount: credit note of ₹5 on the account; limits enforced' {
  $a = Refused 400 { Send Post '/loyalty/redeem' @{ partyId = $cust.id; mode = 'DISCOUNT'; points = 5 } }
  $b = Refused 400 { Send Post '/loyalty/redeem' @{ partyId = $cust.id; mode = 'DISCOUNT'; points = 999 } }
  $script:red = Send Post '/loyalty/redeem' @{ partyId = $cust.id; mode = 'DISCOUNT'; points = 10 }
  $note = Get-Api "/vouchers/$($red.creditNoteId)"
  Assert ($red.value -eq 5 -and $note.type -eq 'CREDIT_NOTE' -and [double]$note.amount -eq 5) "value $($red.value)"
  "below minimum: $a | too many: $b | $($note.docNo) ₹ 5, balance $($red.balance)"
}
Check 'gift needs enough points; cancelling the redemption cancels the credit note and returns the points' {
  $g = Send Post '/masters/loyaltyGifts' @{ name = "Test gift $tag"; points = 500 }
  $x = Refused 400 { Send Post '/loyalty/redeem' @{ partyId = $cust.id; mode = 'GIFT'; giftId = $g.id } }
  $null = Send Post "/loyalty/redemptions/$($red.entryId)/cancel" @{}
  $note = Get-Api "/vouchers/$($red.creditNoteId)"
  $s = Get-Api "/loyalty/statement/$($cust.id)"
  Assert ($note.status -eq 'CANCELLED' -and [math]::Abs($s.balance - $red.balance - 10) -lt 0.01) "note $($note.status) balance $($s.balance)"
  $null = Invoke-RestMethod "$base/masters/loyaltyGifts/$($g.id)" -Method Delete -Headers $h
  "gift of 500 pts: $x | redemption cancelled, $($note.docNo) cancelled, balance back to $($s.balance)"
}
Check 'expiry: points older than the period lapse' {
  $r = Send Post '/loyalty/expire' @{ asOf = (Get-Date).AddDays(400).ToString('yyyy-MM-dd') }
  $s = Get-Api "/loyalty/statement/$($cust.id)"
  Assert ($r.expired -gt 0 -and [math]::Abs($s.balance) -lt 0.01) "expired $($r.expired), balance $($s.balance)"
  $m = (Get-Api '/loyalty/members') | Where-Object partyId -eq $cust.id
  "$($r.expired) points lapsed for $($r.members) member(s); members list: earned $($m.earned), expired $($m.expired), balance $($m.balance)"
}
Check 'cleanup: bills cancelled, programme restored' {
  foreach ($b in $bills) { $null = Send Post "/sales/$($b.id)/cancel" @{} }
  $null = Send Post "/loyalty/cards/$($card.id)/active" @{ isActive = $false }
  $null = Send Put '/loyalty/program' @{ name = $was.name; slabs = $was.slabs; pointValue = $was.pointValue; minRedeemPoints = $was.minRedeemPoints; expiryDays = $was.expiryDays; isActive = [bool]$was.isActive }
  "programme back to $(if ($was.isActive) { 'on' } else { 'off' })"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
