# Production, BOM & QC (29): BOM rules, material requirement, plan, complete with QC rejects (to the damage godown),
# costing, variance from actual consumption, reports, cancel. Leaves the test product and BOM inactive.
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
function Qty($productId, $batchId, $godownId) { $q = "/stock/batches?productId=$productId"; if ($godownId) { $q += "&godownId=$godownId" }; [double](((Get-Api $q) | Where-Object batchId -eq $batchId).qty) }
function TotalQty($productId) { [double](((Get-Api "/stock/batches?productId=$productId") | Measure-Object -Property qty -Sum).Sum) }

$tag = Get-Random -Minimum 1000 -Maximum 9999
$today = (Get-Date).ToString('yyyy-MM-dd')
$products = Get-Api '/sales/products'
$vanilla = $products | Where-Object name -like 'Vanilla*'
$mango = $products | Where-Object name -like 'Mango*' | Select-Object -First 1
$gst18 = (Get-Api '/masters/taxCodes/lookup') | Where-Object label -eq 'GST 18%'
$godowns = Get-Api '/stock/godowns'
$damage = $godowns | Where-Object kind -eq 'DAMAGE' | Select-Object -First 1
$box = Send Post '/masters/products' @{ code = "BOX$tag"; name = "Kulfi Gift Box $tag"; taxCodeId = $gst18.id; hsnCode = '21050000'; uom = 'BOX'; mrp = 250; saleRate = 200 }
$bom = $null; $p1 = $null; $p2 = $null

Check 'BOM: materials per run with scrap; a product cannot be made from itself; duplicate code refused' {
  $a = Refused 400 { Send Post '/production/boms' @{ name = 'Bad'; productId = $box.id; outputQty = 1; lines = @(@{ productId = $box.id; qty = 1 }) } }
  $script:bom = Send Post '/production/boms' @{ code = "GB$tag"; name = "Gift box $tag"; productId = $box.id; outputQty = 1; labourCost = 5; overheadCost = 3; lines = @(@{ productId = $vanilla.id; qty = 4 }, @{ productId = $mango.id; qty = 2; scrapPct = 0 }) }
  $b = Refused 400 { Send Post '/production/boms' @{ code = "GB$tag"; name = 'Dup'; productId = $box.id; outputQty = 1; lines = @(@{ productId = $vanilla.id; qty = 1 }) } }
  Assert ($bom.standard.perUnit -gt 8) "standard $($bom.standard.perUnit)"
  "$($bom.code): 4 × Vanilla + 2 × Mango + ₹ 8 labour/overhead = ₹ $($bom.standard.perUnit) per box | self: $a | dup: $b"
}
Check 'material requirement for 3 boxes, with stock' {
  $r = Get-Api "/production/boms/$($bom.id)/requirement?qty=3"
  $v = $r.lines | Where-Object productId -eq $vanilla.id
  Assert ($v.need -eq 12 -and ($r.lines | Where-Object productId -eq $mango.id).need -eq 6) 'need'
  "Vanilla 12 (stock $($v.stock)), Mango 6; standard cost ₹ $($r.standard.total)"
}
$van0 = TotalQty $vanilla.id
Check 'plan 3, complete 2 good + 1 rejected: materials out, finished batch in, reject to damage godown, cost per unit' {
  $script:p1 = Send Post '/production' @{ docDate = $today; bomId = $bom.id; plannedQty = 3 }
  Assert ($p1.docNo -like 'PRD/*' -and $p1.status -eq 'PLANNED') "$($p1.docNo) $($p1.status)"
  $x = Refused 400 { Send Post "/production/$($p1.id)/complete" @{ producedQty = 2; rejectedQty = 1; batchNo = "GB$tag-1"; mrp = 250; saleRate = 200 } }
  $script:p1 = Send Post "/production/$($p1.id)/complete" @{ producedQty = 2; rejectedQty = 1; batchNo = "GB$tag-1"; expiryDate = (Get-Date).AddDays(180).ToString('yyyy-MM-dd'); mrp = 250; saleRate = 200; qcNote = 'One box crushed' }
  Assert ($p1.status -eq 'COMPLETED' -and $p1.qcStatus -eq 'PARTIAL') "$($p1.status) $($p1.qcStatus)"
  $unit = [math]::Round(([double]$p1.materialCost + [double]$p1.labourCost + [double]$p1.overheadCost) / 3, 4)
  Assert ([math]::Abs([double]$p1.unitCost - $unit) -lt 0.001 -and [double]$p1.labourCost -eq 15 -and [double]$p1.overheadCost -eq 9) "unit $($p1.unitCost) vs $unit"
  Assert ((TotalQty $vanilla.id) -eq $van0 - 12) 'vanilla not consumed'
  Assert ((Qty $box.id $p1.outputBatchId) -eq 2 -and (Qty $box.id $p1.outputBatchId $damage.id) -eq 1) 'finished stock'
  "no QC note: $x | $($p1.docNo): material ₹ $($p1.materialCost) + labour 15 + overhead 9 → ₹ $($p1.unitCost)/box; 2 in stock, 1 in damage; Vanilla −12"
}
Check 'actual consumption batch-wise: 13 Vanilla instead of 12 shows +1 variance' {
  $script:p2 = Send Post '/production' @{ docDate = $today; bomId = $bom.id; plannedQty = 3 }
  $vb = (Get-Api "/stock/batches?productId=$($vanilla.id)&inStock=1") | Sort-Object { -[double]$_.qty } | Select-Object -First 1
  $mb = (Get-Api "/stock/batches?productId=$($mango.id)&inStock=1") | Sort-Object { -[double]$_.qty } | Select-Object -First 1
  $script:p2 = Send Post "/production/$($p2.id)/complete" @{ producedQty = 3; batchNo = "GB$tag-2"; mrp = 250; saleRate = 200; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; actualQty = 13 }, @{ productId = $mango.id; batchId = $mb.batchId; actualQty = 6 }) }
  $v = $p2.variance | Where-Object productId -eq $vanilla.id
  Assert ($v.standardQty -eq 12 -and $v.actualQty -eq 13 -and $v.diffQty -eq 1 -and $p2.qcStatus -eq 'PASSED') ($p2.variance | ConvertTo-Json -Compress)
  $dup = Refused 400 { Send Post "/production/$((Send Post '/production' @{ docDate = $today; bomId = $bom.id; plannedQty = 1 }).id)/complete" @{ producedQty = 1; batchNo = "GB$tag-2"; mrp = 250 } }
  "$($p2.docNo): Vanilla standard 12, used 13 (+1, ₹ $($v.diffValue)) | batch reused: $dup"
}
Check 'production register and material variance reports' {
  $r = Get-Api '/reports/production'
  $row = $r.rows | Where-Object docNo -eq $p1.docNo
  Assert ($row.produced -eq 2 -and $row.rejected -eq 1 -and $row.qc -eq 'Part rejected') 'register'
  $v = Get-Api '/reports/material-variance'
  $vr = $v.rows | Where-Object { $_.docNo -eq $p2.docNo -and $_.material -eq $vanilla.name }
  Assert ($vr.diff -eq 1) "variance row $($vr | ConvertTo-Json -Compress)"
  "register: $($p1.docNo) 2 made / 1 rejected; variance: $($p2.docNo) Vanilla +1"
}
Check 'cancel: materials come back, finished goods go out' {
  foreach ($p in @($p1, $p2)) { $null = Send Post "/production/$($p.id)/cancel" @{} }
  $open = (Get-Api '/production?status=PLANNED') | Where-Object bomId -eq $bom.id
  foreach ($p in $open) { $null = Send Post "/production/$($p.id)/cancel" @{} }
  Assert ((TotalQty $vanilla.id) -eq $van0) "vanilla $(TotalQty $vanilla.id) vs $van0"
  Assert ((Qty $box.id $p1.outputBatchId) -eq 0) 'finished left'
  $null = Send Put "/production/boms/$($bom.id)" @{ code = $bom.code; name = $bom.name; productId = $box.id; outputQty = 1; isActive = $false; lines = @(@{ productId = $vanilla.id; qty = 4 }, @{ productId = $mango.id; qty = 2 }) }
  $null = Send Put "/masters/products/$($box.id)" @{ isActive = $false }
  $v = Get-Api '/admin/verify'
  Assert $v.ok (($v.checks | Where-Object { -not $_.ok } | ForEach-Object { "$($_.name): $($_.detail)" }) -join ' | ')
  "stock back to start; BOM and test product inactive; data check clean"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
