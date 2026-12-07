# Sales rep app (33): app access and first-time password, tokens kept apart, beat plan by weekday, the day's list,
# order pricing, an order taken once even when sent twice, no-order reasons, collections approved into a receipt or
# rejected, customers of other reps refused, GPS (shop pinned, distance from the shop, route and km), credit BLOCK,
# GPS required, day start / end, activity and performance, switched-off and locked accounts.
# Works on its own beat, rep and customers; afterwards cancels its order and receipt and switches them off.
$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3000/api'
$pw = ((Get-Content (Join-Path $PSScriptRoot '..\apps\api\.env') | Where-Object { $_ -match '^SEED_ADMIN_PASSWORD=' }) -replace '^SEED_ADMIN_PASSWORD=', '').Trim('"')
$c = Invoke-RestMethod "$base/auth/companies"
$demo = $c | Where-Object code -eq 'DEMO'
$h = @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username = 'admin'; password = $pw; companyId = $demo.id; fyId = $demo.years[0].id } | ConvertTo-Json)).token }
$results = @()
function Check($name, [scriptblock]$fn) {
  try { $d = & $fn; $script:results += [pscustomobject]@{ Test = $name; Result = 'PASS'; Detail = $d } }
  catch { $m = $_.ErrorDetails.Message; if ($m) { try { $m = (($m | ConvertFrom-Json).message) -join '; ' } catch {} } else { $m = $_.Exception.Message }; $script:results += [pscustomobject]@{ Test = $name; Result = 'FAIL'; Detail = $m } }
}
function Get-Api($path) { Invoke-RestMethod "$base$path" -Headers $h }
function Send($method, $path, $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) }
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
# Calls as the rep (rep app token).
function Rep($method, $path, $body) {
  $hh = @{ Authorization = "Bearer $script:repToken" }
  if ($null -eq $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $hh } else { Invoke-RestMethod "$base$path" -Method $method -Headers $hh -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) }
}
function Refused([scriptblock]$fn) {
  try { & $fn | Out-Null } catch {
    $code = [int]$_.Exception.Response.StatusCode
    $m = $_.ErrorDetails.Message; if ($m) { try { $m = (($m | ConvertFrom-Json).message) -join '; ' } catch {} }
    return [pscustomobject]@{ status = $code; message = $m }
  }
  throw 'expected the request to be refused'
}
function SetS($k, $v) { $null = Send Put "/settings/$k" @{ value = $v } }
function RepLogin($loginId, $password) { Invoke-RestMethod "$base/rep/login" -Method Post -ContentType 'application/json' -Body (@{ companyId = $demo.id; loginId = $loginId; password = $password } | ConvertTo-Json) }
$n = 0
function Id { $script:n++; "reptest-$stamp-$script:n" }
# One action through /rep/sync; returns its result.
function Act($a) { $a.date = $today; if (-not $a.ContainsKey('clientId')) { $a.clientId = Id }; (Rep Post '/rep/sync' @{ actions = @($a) }).results[0] }

$settings = Get-Api '/settings'
$keepKeys = 'rep.creditCheck', 'rep.gpsRequired', 'rep.pinShops'
$keep = @{}; foreach ($k in $keepKeys) { $keep[$k] = ($settings | Where-Object key -eq $k).value }
$today = (Get-Date).ToString('yyyy-MM-dd')
$wd = [int](Get-Date).DayOfWeek; if ($wd -eq 0) { $wd = 7 }
$stamp = Get-Date -Format 'MMddHHmmss'
$made = @{ orders = @(); vouchers = @(); sales = @() }
$shop = @{ lat = 13.0067; lng = 80.2206 }   # a point in Chennai
$far = @{ lat = 13.0247; lng = 80.2206 }    # about 2 km north of it
$loginId = "rep$stamp"
$beat = $null; $rep = $null; $cust = $null; $other = $null

try {
  Check 'set-up: a beat, a rep with a monthly target, a customer on the beat, a customer of another rep' {
    $script:beat = Send Post '/masters/areas' @{ name = "Rep test beat $stamp"; type = 'SALES_BEAT'; city = 'Chennai'; isActive = $true }
    $script:rep = Send Post '/masters/reps' @{ code = "RT$stamp".Substring(0, 12); name = "Rep Test $stamp"; mobile = "96$stamp".Substring(0, 10); monthlyTarget = 10000; commissionPct = 0; isActive = $true }
    $script:cust = Send Post '/masters/customers' @{ name = "Rep Test Store $stamp"; city = 'Chennai'; areaId = $beat.id; creditLimit = 1000; creditDays = 7; billType = 'CREDIT'; allowBilling = $true; allowReturns = $true; isActive = $true; stateCode = '33'; gstRegType = 'UNREGISTERED' }
    $kumar = (Get-Api '/masters/reps?q=RKUMAR').rows | Select-Object -First 1
    $script:other = (Get-Api '/masters/customers?take=500').rows | Where-Object { $_.repId -and $_.repId -ne $rep.id -and $_.isActive } | Select-Object -First 1
    Assert ($other) 'no customer of another rep'
    "$($rep.name), beat $($beat.name), customer $($cust.name); other rep's customer: $($other.name)"
  }
  Check 'give app access: temporary password shown once; login id must be unique; first sign-in must change it' {
    $g = Send Post "/rep-admin/accounts/$($rep.id)" @{ loginId = $loginId }
    Assert ($g.password.Length -ge 8) 'no temporary password'
    $kumar = ((Get-Api '/rep-admin/accounts').rows | Where-Object { $_.id -ne $rep.id } | Select-Object -First 1)
    $dup = Refused { Send Post "/rep-admin/accounts/$($kumar.id)" @{ loginId = $loginId } }
    Assert ($dup.message -like '*already used*') $dup.message
    $r = RepLogin $loginId $g.password
    Assert $r.account.mustChangePassword 'must change'
    $script:repToken = $r.token
    $null = Rep Post '/rep/change-password' @{ oldPassword = $g.password; newPassword = 'Field@2026' }
    $r2 = RepLogin $loginId 'Field@2026'
    $script:repToken = $r2.token
    Assert (-not $r2.account.mustChangePassword) 'still must change'
    "login $loginId; duplicate refused; password changed, signed in as $($r2.rep.name)"
  }
  Check 'tokens kept apart: rep token on staff and portal pages, staff token on rep pages are refused' {
    $a = Refused { Rep Get '/sales/products' }
    $b = Refused { Rep Get '/portal/me' }
    $x = Refused { Get-Api '/rep/me' }
    Assert ($a.status -eq 403 -and $b.status -eq 403 -and $x.status -eq 403) "$($a.status) $($b.status) $($x.status)"
    "rep → /sales 403, → /portal 403; staff → /rep 403"
  }
  Check 'beat plan: the customer is on today''s list on its day only' {
    $other_day = if ($wd -eq 7) { 1 } else { $wd + 1 }
    $null = Send Put "/rep-admin/beats/$($rep.id)" @{ beats = @(@{ weekday = $other_day; areaId = $beat.id }) }
    $t1 = Rep Get "/rep/today?date=$today"
    $c1 = $t1.customers | Where-Object id -eq $cust.id
    $null = Send Put "/rep-admin/beats/$($rep.id)" @{ beats = @(@{ weekday = $wd; areaId = $beat.id }) }
    $t2 = Rep Get "/rep/today?date=$today"
    $c2 = $t2.customers | Where-Object id -eq $cust.id
    Assert ($c1 -and -not $c1.onBeatToday -and $c2.onBeatToday -and ($t2.beats -contains $beat.name)) "other day $($c1.onBeatToday), today $($c2.onBeatToday)"
    Assert (-not ($t2.customers | Where-Object id -eq $other.id)) 'another rep''s customer is listed'
    Assert ($t2.products.Count -gt 0 -and $t2.reasons.Count -ge 3 -and $t2.targets.target -eq 10000) 'products / reasons / target'
    "$($t2.weekday): beat $($t2.beats -join ', '), $($t2.customers.Count) customer(s), $($t2.products.Count) products, target Rs $($t2.targets.target)"
  }
  $vanilla = (Rep Get "/rep/today?date=$today").products | Where-Object name -like 'Vanilla*' | Select-Object -First 1
  Check 'order pricing: customer''s rate, GST, credit warning over the limit' {
    $p = Rep Post '/rep/price' @{ partyId = $cust.id; lines = @(@{ productId = $vanilla.id; qty = 60 }) }
    Assert ($p.total -gt 1000 -and @($p.errors).Count -eq 0 -and @($p.warnings | Where-Object { $_ -like 'Credit*' }).Count -eq 1) "total $($p.total); $($p.errors) $($p.warnings)"
    "60 Vanilla: Rs $($p.value) + GST $($p.gst) = Rs $($p.total); $(($p.warnings | Where-Object { $_ -like 'Credit*' }))"
  }
  Check 'order taken: a sales order marked rep with the rep on it; the shop is pinned at the first call' {
    $script:orderId1 = Id
    $r = Act @{ clientId = $orderId1; kind = 'ORDER'; partyId = $cust.id; lat = $shop.lat; lng = $shop.lng; accuracy = 15; lines = @(@{ productId = $vanilla.id; qty = 12 }); remarks = 'Test order' }
    Assert $r.ok $r.message
    $o = (Get-Api "/sales-orders?q=$($r.docNo)") | Select-Object -First 1
    if (-not $o) { $o = ((Get-Api '/sales-orders') | Where-Object docNo -eq $r.docNo) }
    $full = Get-Api "/sales-orders/$($o.id)"
    $script:made.orders += $full.id
    $p = Get-Api "/masters/customers/$($cust.id)"
    Assert ($full.channel -eq 'REP' -and $full.repId -eq $rep.id -and [double]$p.latitude -eq $shop.lat) "channel $($full.channel), rep $($full.repId), lat $($p.latitude)"
    "$($r.docNo): channel REP, rep $($rep.code), shop pinned at $($p.latitude), $($p.longitude)"
  }
  Check 'the same order sent twice (no answer the first time) is taken once' {
    $r = Act @{ clientId = $orderId1; kind = 'ORDER'; partyId = $cust.id; lat = $shop.lat; lng = $shop.lng; lines = @(@{ productId = $vanilla.id; qty = 12 }) }
    $count = @((Get-Api '/sales-orders') | Where-Object { $_.customerId -eq $cust.id -and $_.status -ne 'CANCELLED' }).Count
    Assert ($r.ok -and $count -eq 1) "ok $($r.ok), orders $count"
    "answered again with $($r.docNo); still 1 order"
  }
  Check 'no order: a reason is needed; the call 2 km away is shown as away from the shop' {
    $bad = Act @{ kind = 'NO_ORDER'; partyId = $cust.id; lat = $far.lat; lng = $far.lng }
    $r = Act @{ kind = 'NO_ORDER'; partyId = $cust.id; reason = 'Owner not available'; remarks = 'back on Friday'; lat = $far.lat; lng = $far.lng; accuracy = 20 }
    Assert (-not $bad.ok -and $r.ok) "without reason: $($bad.ok); with: $($r.message)"
    $v = (Get-Api "/rep-admin/activity?date=$today&repId=$($rep.id)").reps[0].visits | Where-Object outcome -eq 'NO_ORDER'
    Assert ($v.distanceM -gt 1800 -and $v.distanceM -lt 2200) "distance $($v.distanceM)"
    "refused without reason ($($bad.message)); saved 'Owner not available', $([math]::Round($v.distanceM / 1000, 1)) km from the shop"
  }
  Check 'a customer of another rep is refused' {
    $r = Act @{ kind = 'NO_ORDER'; partyId = $other.id; reason = 'Shop closed' }
    $x = Refused { Rep Get "/rep/customers/$($other.id)" }
    Assert (-not $r.ok -and $r.message -like '*not on your list*' -and $x.status -eq 404) "$($r.message) / $($x.status)"
    $r.message
  }
  Check 'collections: cheque needs number and date; cash and UPI wait for the office' {
    $bad = Act @{ kind = 'COLLECTION'; partyId = $cust.id; mode = 'CHEQUE'; amount = 300 }
    $r1 = Act @{ kind = 'COLLECTION'; partyId = $cust.id; mode = 'CASH'; amount = 500; lat = $shop.lat; lng = $shop.lng }
    $r2 = Act @{ kind = 'COLLECTION'; partyId = $cust.id; mode = 'UPI'; amount = 200; reference = "UPI$stamp" }
    $w = Get-Api '/rep-admin/collections/waiting'
    Assert (-not $bad.ok -and $r1.ok -and $r2.ok -and $w.count -ge 2) "cheque $($bad.ok), cash $($r1.ok), upi $($r2.ok), waiting $($w.count)"
    "cheque refused: $($bad.message) · cash 500 and UPI 200 waiting (badge $($w.count))"
  }
  Check 'office approves the cash into a receipt and rejects the UPI with a reason the rep sees' {
    $list = Get-Api '/rep-admin/collections' | Where-Object { $_.party.code -eq $cust.code }
    $cash = $list | Where-Object mode -eq 'CASH'
    $upi = $list | Where-Object mode -eq 'UPI'
    $a = Send Post "/rep-admin/collections/$($cash.id)/approve" @{}
    $again = Refused { Send Post "/rep-admin/collections/$($cash.id)/approve" @{} }
    $null = Send Post "/rep-admin/collections/$($upi.id)/reject" @{ reason = 'No such UPI credit in the bank' }
    $v = (Get-Api '/vouchers?type=RECEIPT') | Where-Object docNo -eq $a.receiptNo | Select-Object -First 1
    if ($v) { $script:made.vouchers += $v.id }
    $day = Rep Get "/rep/my-day?date=$today"
    $rej = $day.collections | Where-Object mode -eq 'UPI'
    Assert ($a.receiptNo -and $again.status -eq 400 -and $rej.status -eq 'REJECTED' -and $rej.rejectReason -like 'No such*') "receipt $($a.receiptNo), again $($again.status), upi $($rej.status)"
    "cash → receipt $($a.receiptNo); approving twice refused; UPI rejected: $($rej.rejectReason)"
  }
  Check 'credit BLOCK stops the order; GPS required refuses a call without location' {
    SetS 'rep.creditCheck' 'BLOCK'
    $r = Act @{ kind = 'ORDER'; partyId = $cust.id; lines = @(@{ productId = $vanilla.id; qty = 120 }) }
    SetS 'rep.creditCheck' 'WARN'
    SetS 'rep.gpsRequired' 'true'
    $g = Act @{ kind = 'NO_ORDER'; partyId = $cust.id; reason = 'Shop closed' }
    SetS 'rep.gpsRequired' 'false'
    Assert (-not $r.ok -and $r.message -like 'Credit*' -and -not $g.ok -and $g.message -like '*Location*') "$($r.message) / $($g.message)"
    "BLOCK: $($r.message.Substring(0, [Math]::Min(70, $r.message.Length)))… · GPS: $($g.message)"
  }
  Check 'day start and end; the day''s route and distance in Rep activity' {
    $s = Act @{ kind = 'DAY_START'; lat = 13.0000; lng = 80.2206 }
    $e = Act @{ kind = 'DAY_END'; lat = 13.0000; lng = 80.2306 }
    $r = (Get-Api "/rep-admin/activity?date=$today&repId=$($rep.id)").reps[0]
    Assert ($s.ok -and $e.ok -and $r.dayStart -and $r.dayEnd -and $r.route.Count -ge 4 -and $r.km -gt 3 -and $r.calls -eq 1 -and $r.productive -eq 1 -and $r.collected -eq 500) "route $($r.route.Count), km $($r.km), calls $($r.calls), productive $($r.productive), collected $($r.collected)"
    "$($r.route.Count) positions, $($r.km) km; calls $($r.calls), with order $($r.productive), orders Rs $($r.ordersValue), collected Rs $($r.collected)"
  }
  Check 'a bill with the rep on it counts towards the target (app and performance)' {
    $b = (Get-Api "/sales/batches?productId=$($vanilla.id)") | Sort-Object { -[double]$_.qty } | Select-Object -First 1
    $cashCust = (Get-Api '/sales/customers') | Where-Object code -eq 'CASH'
    $s = Send Post '/sales' @{ docDate = $today; customerId = $cashCust.id; billType = 'CASH'; repId = $rep.id; lines = @(@{ productId = $vanilla.id; batchId = $b.batchId; qty = 5; rate = 20 }) }
    $script:made.sales += $s.id
    $t = (Rep Get "/rep/today?date=$today").targets
    $p = (Get-Api "/rep-admin/performance?from=$today&to=$today").rows | Where-Object repId -eq $rep.id
    Assert ($t.billed -eq [double]$s.taxableAmount -and $p.billed -eq $t.billed -and $p.calls -eq 1 -and $p.noOrder -ge 1 -and $p.collected -eq 500) "app $($t.billed), perf $($p.billed), calls $($p.calls)"
    "$($s.docNo): billed Rs $($t.billed) of Rs $($t.target) ($($t.achievementPct)%); performance agrees; collected Rs $($p.collected)"
  }
  Check 'switched-off account stops at once; 5 wrong passwords lock it; office unlocks' {
    $null = Send Post "/rep-admin/accounts/$($rep.id)/access" @{ active = $false }
    $x = Refused { Rep Get '/rep/me' }
    $null = Send Post "/rep-admin/accounts/$($rep.id)/access" @{ active = $true }
    for ($i = 0; $i -lt 5; $i++) { try { $null = RepLogin $loginId 'wrong-password' } catch {} }
    $l = Refused { RepLogin $loginId 'Field@2026' }
    $null = Send Post "/rep-admin/accounts/$($rep.id)/access" @{ unlock = $true }
    $ok = RepLogin $loginId 'Field@2026'
    Assert ($x.status -eq 401 -and $l.message -like 'Too many*' -and $ok.token) "off $($x.status); lock: $($l.message)"
    "off: 401; locked: '$($l.message.Substring(0, 30))…'; unlocked and signed in"
  }
}
finally {
  foreach ($k in $keepKeys) { if ($null -ne $keep[$k]) { SetS $k $keep[$k] } }
  foreach ($id in $made.orders) { try { $null = Send Post "/sales-orders/$id/cancel" @{} } catch {} }
  foreach ($id in $made.vouchers) { try { $null = Send Post "/vouchers/$id/cancel" @{ reason = 'Rep app test' } } catch {} }
  foreach ($id in $made.sales) { try { $null = Send Post "/sales/$id/cancel" @{ reason = 'Rep app test' } } catch {} }
  try { if ($rep) { $null = Send Post "/rep-admin/accounts/$($rep.id)/access" @{ active = $false }; $null = Send Put "/masters/reps/$($rep.id)" @{ isActive = $false } } } catch {}
  try { if ($cust) { $null = Send Put "/masters/customers/$($cust.id)" @{ isActive = $false } } } catch {}
  try { if ($beat) { $null = Send Put "/masters/areas/$($beat.id)" @{ isActive = $false } } } catch {}
}
$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
