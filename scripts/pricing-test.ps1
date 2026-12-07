# Pricing test: slab schemes, price levels and price lists, and which rate wins. Cleans up after itself.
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
function Remove($path) { Invoke-RestMethod "$base$path" -Method Delete -Headers $h }
function Refused($fn) {
  try { & $fn | Out-Null; throw 'expected the request to be refused' }
  catch { if ($_.Exception.Message -eq 'expected the request to be refused') { throw }; (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; ' }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Round2([double]$x) { [math]::Round($x, 2) }
$today = (Get-Date).ToString('yyyy-MM-dd'); $later = (Get-Date).AddDays(30).ToString('yyyy-MM-dd')

$cust = ((Get-Api '/masters/customers?q=Advance Test Customer').rows | Select-Object -First 1)
if (-not $cust) { $cust = Send Post '/masters/customers' @{ name = 'Advance Test Customer'; billType = 'CREDIT'; creditDays = 15; stateCode = '33'; gstRegType = 'UNREGISTERED'; isActive = $true; allowBilling = $true } }
$products = Get-Api '/sales/products'
$vanilla = $products | Where-Object name -eq 'Vanilla Cup 100 ml'; $mango = $products | Where-Object name -eq 'Mango Kulfi 60 ml'
function BatchOf($p) { (Get-Api "/sales/batches?productId=$($p.id)") | Sort-Object { -[double]$_.qty } | Select-Object -First 1 }
$vb = BatchOf $vanilla; $mb = BatchOf $mango
$levels = (Get-Api '/masters/priceLevels').rows
$wholesale = $levels | Where-Object code -eq 'WHOLESALE'
$made = @{ schemes = @(); sales = @(); rates = @() }
function Bill($lines) { $s = Send Post '/sales' @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = $lines }; $script:made.sales += $s.id; $s }

Check 'slab scheme master: bad slabs refused' {
  $a = Refused { Send Post '/masters/schemes' @{ name = 'x'; type = 'FREE_QTY'; slabs = @(@{ minQty = 10; freeQty = 1 }, @{ minQty = 10; freeQty = 2 }); productId = $vanilla.id; validFrom = $today; validTo = $later } }
  $b = Refused { Send Post '/masters/schemes' @{ name = 'x'; type = 'FREE_QTY'; slabs = @(@{ minQty = 10 }); productId = $vanilla.id; validFrom = $today; validTo = $later } }
  "$a | $b"
}
$slab = $null; $dslab = $null
Check 'slab schemes saved: "10+1, 25+3" and "3% from 5, 6% from 20"' {
  $script:slab = Send Post '/masters/schemes' @{ name = 'Test slabs Vanilla'; type = 'FREE_QTY'; slabs = @(@{ minQty = 10; freeQty = 1 }, @{ minQty = 25; freeQty = 3 }); productId = $vanilla.id; validFrom = $today; validTo = $later; isActive = $true }
  $script:dslab = Send Post '/masters/schemes' @{ name = 'Test disc slabs Mango'; type = 'DISCOUNT'; slabs = @(@{ minQty = 5; discPct = 3 }, @{ minQty = 20; discPct = 6 }); productId = $mango.id; validFrom = $today; validTo = $later; isActive = $true }
  $script:made.schemes += $slab.id, $dslab.id
  $p = Get-Api "/sales/pricing?customerId=$($cust.id)&date=$today"
  Assert (@(($p.schemes | Where-Object id -eq $slab.id).slabs).Count -eq 2) 'slabs not in pricing'
  "$($slab.code), $($dslab.code)"
}
Check 'bill: 25 Vanilla gets 3 free from the higher slab; 20 Mango 6%' {
  $s = Bill @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 25; freeQty = 3; rate = [double]$vb.saleRate }, @{ productId = $mango.id; batchId = $mb.batchId; qty = 20; rate = [double]$mb.saleRate; discPct = 6 })
  $v = $s.lines | Where-Object productId -eq $vanilla.id; $m = $s.lines | Where-Object productId -eq $mango.id
  Assert ($v.schemeId -eq $slab.id -and [double]$v.schemeFreeQty -eq 3) "vanilla scheme $($v.schemeId) free $($v.schemeFreeQty)"
  Assert ($m.schemeId -eq $dslab.id -and [double]$m.schemeDiscPct -eq 6) "mango scheme $($m.schemeId) disc $($m.schemeDiscPct)"
  "$($s.docNo): Vanilla 3 free ($($v.scheme.code)), Mango 6% ($($m.scheme.code))"
}
Check 'slab multiples: 50 Vanilla → 2 × 3 = 6 free; 12 Vanilla → 1 free' {
  $a = Bill @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 12; freeQty = 1; rate = [double]$vb.saleRate })
  Assert ([double]$a.lines[0].schemeFreeQty -eq 1) "12 units: $($a.lines[0].schemeFreeQty)"
  $null = Send Post "/sales/$($a.id)/cancel" @{}
  $vb2 = BatchOf $vanilla
  if ([double]$vb2.qty -lt 56) { return "12 → 1 free; 50-unit case skipped (only $($vb2.qty) in the batch)" }
  $b = Bill @(@{ productId = $vanilla.id; batchId = $vb2.batchId; qty = 50; freeQty = 6; rate = [double]$vb2.saleRate })
  Assert ([double]$b.lines[0].schemeFreeQty -eq 6) "50 units: $($b.lines[0].schemeFreeQty)"
  '12 → 1 free; 50 → 6 free'
}
Check 'price level: wholesale customer billed at standard −5% is recorded as price level' {
  $null = Send Put "/masters/customers/$($cust.id)" @{ priceLevelId = $wholesale.id }
  $p = Get-Api "/sales/pricing?customerId=$($cust.id)&date=$today"
  Assert ($p.level.code -eq 'WHOLESALE' -and [double]$p.level.discPct -eq 5) "level $($p.level.code)"
  $rate = Round2 ([double]$vb.saleRate * 0.95)
  $s = Bill @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 2; rate = $rate })
  Assert ($s.lines[0].rateSource -eq 'PRICE_LEVEL') "source $($s.lines[0].rateSource)"
  "standard $($vb.saleRate) → wholesale $rate ($($s.lines[0].rateSource))"
}
Check 'price list rate overrides the level %; clearing it goes back to the %' {
  $null = Send Put "/price-lists/$($wholesale.id)" @{ rates = @(@{ productId = $vanilla.id; rate = 21 }) }
  $l = Get-Api "/price-lists/$($wholesale.id)"
  $row = $l.rows | Where-Object productId -eq $vanilla.id
  Assert ([double]$row.listRate -eq 21 -and [double]$row.effectiveRate -eq 21) "list $($row.listRate) eff $($row.effectiveRate)"
  $s = Bill @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 2; rate = 21 })
  Assert ($s.lines[0].rateSource -eq 'PRICE_LEVEL') "source $($s.lines[0].rateSource)"
  $cl = Send Put "/price-lists/$($wholesale.id)" @{ rates = @(@{ productId = $vanilla.id; rate = '' }) }
  $row2 = $cl.rows | Where-Object productId -eq $vanilla.id
  Assert ($null -eq $row2.listRate -and [double]$row2.effectiveRate -eq (Round2 ([double]$vanilla.saleRate * 0.95))) "after clear: list $($row2.listRate) eff $($row2.effectiveRate)"
  "list 21 billed as price level; cleared → $($row2.effectiveRate)"
}
Check 'a special rate beats the price level' {
  $old = ((Get-Api '/masters/customerRates?take=1000').rows) | Where-Object { $_.customerId -eq $cust.id -and $_.productId -eq $vanilla.id }
  foreach ($o in $old) { Remove "/masters/customerRates/$($o.id)" | Out-Null }
  $sr = Send Post '/masters/customerRates' @{ customerId = $cust.id; productId = $vanilla.id; rate = 19; isActive = $true; remarks = 'pricing test' }
  $script:made.rates += $sr.id
  $s = Bill @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 19 })
  Assert ($s.lines[0].rateSource -eq 'SPECIAL') "source $($s.lines[0].rateSource)"
  'special 19 → SPECIAL'
}
Check 'a rate that matches nothing is standard' {
  $s = Bill @(@{ productId = $mango.id; batchId = $mb.batchId; qty = 1; rate = 15.5 })
  Assert ($s.lines[0].rateSource -eq 'STANDARD') "source $($s.lines[0].rateSource)"
  '15.50 typed by hand → STANDARD'
}

# Clean up
foreach ($id in $made.sales) { try { $null = Send Post "/sales/$id/cancel" @{} } catch {} }
foreach ($id in $made.rates) { try { $null = Remove "/masters/customerRates/$id" } catch {} }
foreach ($id in $made.schemes) { try { $null = Remove "/masters/schemes/$id" } catch { try { $null = Send Put "/masters/schemes/$id" @{ isActive = $false } } catch {} } }
try { $null = Send Put "/masters/customers/$($cust.id)" @{ priceLevelId = $null } } catch {}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
