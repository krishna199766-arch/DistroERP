# Schemes and special rates test against a running dev server.
# Creates test schemes (left inactive) and a special rate (deleted); test bills are cancelled.
$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3000/api'
$pw = ((Get-Content (Join-Path $PSScriptRoot '..\apps\api\.env') | Where-Object { $_ -match '^SEED_ADMIN_PASSWORD=' }) -replace '^SEED_ADMIN_PASSWORD=', '').Trim('"')
$c = Invoke-RestMethod "$base/auth/companies"
$h = @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username='admin'; password=$pw; companyId=$c[0].id; fyId=$c[0].years[0].id } | ConvertTo-Json)).token }
# This test checks discounts are refused; the owner-approval rule would hold them instead, so it is off while it runs.
$discountRuleWas = ((Invoke-RestMethod "$base/settings" -Headers $h) | Where-Object key -eq 'approvals.discount').value
$null = Invoke-RestMethod "$base/settings/approvals.discount" -Method Put -Headers $h -ContentType 'application/json' -Body '{"value":"false"}'
$results = @()
function Check($name, [scriptblock]$fn) {
  try { $d = & $fn; $script:results += [pscustomobject]@{ Test = $name; Result = 'PASS'; Detail = $d } }
  catch { $m = $_.ErrorDetails.Message; if ($m) { try { $m = (($m | ConvertFrom-Json).message) -join '; ' } catch {} } else { $m = $_.Exception.Message }; $script:results += [pscustomobject]@{ Test = $name; Result = 'FAIL'; Detail = $m } }
}
function Get-Api($path) { Invoke-RestMethod "$base$path" -Headers $h }
function Send($method, $path, $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 6) }
function Remove($path) { Invoke-RestMethod "$base$path" -Method Delete -Headers $h }
function Refused($code, $fn) {
  try { & $fn | Out-Null; throw 'expected the request to be refused' }
  catch {
    if ($_.Exception.Message -eq 'expected the request to be refused') { throw }
    $got = [int]$_.Exception.Response.StatusCode
    if ($got -ne $code) { throw "expected $code, got $got" }
    (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; '
  }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Round2([double]$x) { [math]::Round($x, 2) }

$today = (Get-Date).ToString('yyyy-MM-dd')
$later = (Get-Date).AddDays(30).ToString('yyyy-MM-dd')
$products = (Get-Api '/sales/products')
$vanilla = $products | Where-Object name -eq 'Vanilla Cup 100 ml'
$mango = $products | Where-Object name -eq 'Mango Kulfi 60 ml'
$cust = (Get-Api '/sales/customers') | Where-Object name -eq 'Sri Ganesh Parlour'
$other = (Get-Api '/sales/customers') | Where-Object { $_.id -ne $cust.id } | Select-Object -First 1
function BatchOf($p) { ((Get-Api "/sales/batches?productId=$($p.id)") | Sort-Object { -[double]$_.qty } | Select-Object -First 1) }
$vb = BatchOf $vanilla; $mb = BatchOf $mango
$made = @{ schemes = @(); rates = @(); sales = @() }
# Only one special rate per customer and product: set aside an existing one (put back at the end).
$kept = ((Get-Api "/masters/customerRates?take=1000").rows) | Where-Object { $_.customerId -eq $cust.id -and $_.productId -eq $mango.id } | Select-Object -First 1
if ($kept) { Remove "/masters/customerRates/$($kept.id)" | Out-Null }

$free = $null; $disc = $null
Check 'scheme master refuses bad schemes' {
  $a = Refused 400 { Send Post '/masters/schemes' @{ name = 'x'; type = 'FREE_QTY'; buyQty = 10; validFrom = $today; validTo = $later } }
  $b = Refused 400 { Send Post '/masters/schemes' @{ name = 'x'; type = 'DISCOUNT'; discPct = 5; validFrom = $later; validTo = $today } }
  $d = Refused 400 { Send Post '/masters/schemes' @{ name = 'x'; type = 'DISCOUNT'; discPct = 5; productId = $vanilla.id; manufacturerId = $vanilla.manufacturerId; validFrom = $today; validTo = $later } }
  "$a | $b | $d"
}
Check 'create "buy 2 get 1" on Vanilla and "5% from 1 unit" on its manufacturer' {
  $script:free = Send Post '/masters/schemes' @{ name = 'Test 2+1 Vanilla'; type = 'FREE_QTY'; buyQty = 2; freeQty = 1; productId = $vanilla.id; validFrom = $today; validTo = $later; isActive = $true }
  $script:disc = Send Post '/masters/schemes' @{ name = 'Test 5% brand'; type = 'DISCOUNT'; discPct = 5; minQty = 1; manufacturerId = $mango.manufacturerId; validFrom = $today; validTo = $later; isActive = $true }
  $script:made.schemes += $free.id, $disc.id
  "$($free.code) and $($disc.code)"
}
$rate = $null
Check 'special rate for the customer on Mango; a second one for the same product is refused' {
  $std = [double]$mango.saleRate
  $script:rate = Send Post '/masters/customerRates' @{ customerId = $cust.id; productId = $mango.id; rate = (Round2 ($std * 0.9)); isActive = $true; remarks = 'test special' }
  $script:made.rates += $rate.id
  $dup = Refused 409 { Send Post '/masters/customerRates' @{ customerId = $cust.id; productId = $mango.id; discPct = 2 } }
  $none = Refused 400 { Send Post '/masters/customerRates' @{ customerId = $other.id; productId = $mango.id } }
  "standard $std → special $($rate.rate); duplicate: $dup; empty: $none"
}
Check 'pricing for the customer lists the special rate and both schemes, not schemes for others or expired ones' {
  $only = Send Post '/masters/schemes' @{ name = 'Test other customer only'; type = 'DISCOUNT'; discPct = 9; customerId = $other.id; validFrom = $today; validTo = $later; isActive = $true }
  $old = Send Post '/masters/schemes' @{ name = 'Test expired'; type = 'DISCOUNT'; discPct = 8; validFrom = '2026-04-01'; validTo = '2026-04-30'; isActive = $true }
  $script:made.schemes += $only.id, $old.id
  $p = Get-Api "/sales/pricing?customerId=$($cust.id)&date=$today"
  $ids = @($p.schemes | ForEach-Object id)
  Assert ($ids -contains $free.id -and $ids -contains $disc.id) 'test schemes missing'
  Assert (-not ($ids -contains $only.id)) "another customer's scheme offered"
  Assert (-not ($ids -contains $old.id)) 'expired scheme offered'
  Assert (($p.special | Where-Object productId -eq $mango.id).rate -eq [double]$rate.rate) 'special rate missing'
  "$(@($p.schemes).Count) schemes, $(@($p.special).Count) special rate(s)"
}
$bill = $null
Check 'bill applies them: 4 Vanilla + 2 free (scheme), 1 Mango at special rate less 5% (scheme)' {
  $body = @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(
    @{ productId = $vanilla.id; batchId = $vb.batchId; qty = 4; freeQty = 2; rate = [double]$vb.saleRate },
    @{ productId = $mango.id; batchId = $mb.batchId; qty = 1; rate = [double]$rate.rate; discPct = 5 }
  ) }
  $script:bill = Send Post '/sales' $body
  $script:made.sales += $bill.id
  $v = $bill.lines | Where-Object productId -eq $vanilla.id
  $m = $bill.lines | Where-Object productId -eq $mango.id
  Assert ($v.schemeId -eq $free.id -and [double]$v.schemeFreeQty -eq 2) "vanilla scheme $($v.schemeId) free $($v.schemeFreeQty)"
  Assert ($m.rateSource -eq 'SPECIAL') "mango rate source $($m.rateSource)"
  Assert ($m.schemeId -eq $disc.id -and [double]$m.schemeDiscPct -eq 5) "mango scheme $($m.schemeId) disc $($m.schemeDiscPct)"
  "$($bill.docNo): Vanilla $($v.scheme.name) free $($v.schemeFreeQty); Mango $($m.rateSource) @ $($m.rate) −$($m.schemeDiscPct)%"
}
Check 'free beyond the scheme is not claimed: 4 billed + 3 free records 2 under the scheme' {
  $s = Send Post '/sales' @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 4; freeQty = 3; rate = [double]$vb.saleRate }) }
  $script:made.sales += $s.id
  Assert ([double]$s.lines[0].schemeFreeQty -eq 2) "recorded $($s.lines[0].schemeFreeQty)"
  "$($s.docNo): 3 free, 2 under $($free.code)"
}
Check 'scheme discount may exceed the product limit, but no more than the scheme' {
  $before = Get-Api "/masters/products/$($mango.id)"
  $null = Send Put "/masters/products/$($mango.id)" @{ maxDiscountPct = 2 }
  try {
    $ok = Send Post '/sales' @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $mango.id; batchId = $mb.batchId; qty = 1; rate = [double]$rate.rate; discPct = 5 }) }
    $script:made.sales += $ok.id
    $msg = Refused 400 { Send Post '/sales' @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $mango.id; batchId = $mb.batchId; qty = 1; rate = [double]$rate.rate; discPct = 7 }) } }
  } finally { $null = Send Put "/masters/products/$($mango.id)" @{ maxDiscountPct = [double]$before.maxDiscountPct } }
  "5% with a 2% product limit accepted ($($ok.docNo)); 7%: $msg"
}
Check 'below the scheme quantity no scheme is recorded' {
  $s = Send Post '/sales' @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; freeQty = 0; rate = [double]$vb.saleRate }) }
  $script:made.sales += $s.id
  Assert ($null -eq $s.lines[0].schemeId) "scheme $($s.lines[0].schemeId) on 1 unit"
  "$($s.docNo): 1 unit, no scheme"
}
Check 'scheme claims report: free goods at cost plus scheme discount' {
  $r = (Get-Api "/reports/scheme-claims?from=$today&to=$today").rows | Where-Object docNo -eq $bill.docNo
  $v = $r | Where-Object product -eq $vanilla.name
  Assert ([double]$v.free -eq 2 -and [double]$v.freeCost -eq (Round2 (2 * [double]$vb.costRate))) "vanilla free $($v.free) cost $($v.freeCost)"
  $m = $r | Where-Object product -eq $mango.name
  $expect = Round2 (1 * [double]$rate.rate * 0.05)
  Assert ([double]$m.discount -eq $expect) "mango discount $($m.discount), expected $expect"
  "Vanilla claim $($v.claim); Mango claim $($m.claim)"
}
Check 'a scheme used on a bill cannot be deleted' {
  Refused 409 { Remove "/masters/schemes/$($free.id)" }
}

# Clean up: cancel test bills, retire test schemes, delete the special rate.
foreach ($id in $made.sales) { try { $null = Send Post "/sales/$id/cancel" @{} } catch {} }
# Unused test schemes are deleted; ones used on (cancelled) bills cannot be, so they are switched off.
foreach ($id in $made.schemes) { try { $null = Remove "/masters/schemes/$id" } catch { try { $null = Send Put "/masters/schemes/$id" @{ isActive = $false } } catch {} } }
foreach ($id in $made.rates) { try { $null = Remove "/masters/customerRates/$id" } catch {} }
if ($kept -and $kept.remarks -ne 'test special') {
  $back = @{ customerId = $kept.customerId; productId = $kept.productId; rate = [double]$kept.rate; discPct = [double]$kept.discPct; isActive = $kept.isActive; remarks = $kept.remarks }
  if ($kept.validFrom) { $back.validFrom = ([string]$kept.validFrom).Substring(0, 10) }
  if ($kept.validTo) { $back.validTo = ([string]$kept.validTo).Substring(0, 10) }
  $null = Send Post '/masters/customerRates' $back
}

$null = Invoke-RestMethod "$base/settings/approvals.discount" -Method Put -Headers $h -ContentType 'application/json' -Body (@{ value = $discountRuleWas } | ConvertTo-Json)
$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
