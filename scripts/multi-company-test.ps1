# Multi-company billing (31): sister company set-up (made once: DEMOB), switching company, one counter bill split into
# one invoice per company, customer copied and linked, all-or-nothing when a company refuses, group GST summary.
# Cancels the invoices it makes; the sister company and its stock purchase stay for further use.
$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3000/api'
$pw = ((Get-Content (Join-Path $PSScriptRoot '..\apps\api\.env') | Where-Object { $_ -match '^SEED_ADMIN_PASSWORD=' }) -replace '^SEED_ADMIN_PASSWORD=', '').Trim('"')
function Login($code) {
  $c = (Invoke-RestMethod "$base/auth/companies") | Where-Object code -eq $code
  @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username='admin'; password=$pw; companyId=$c.id; fyId=$c.years[0].id } | ConvertTo-Json)).token }
}
$h = Login 'DEMO'
$results = @()
function Check($name, [scriptblock]$fn) {
  try { $d = & $fn; $script:results += [pscustomobject]@{ Test = $name; Result = 'PASS'; Detail = $d } }
  catch { $m = $_.ErrorDetails.Message; if ($m) { try { $m = (($m | ConvertFrom-Json).message) -join '; ' } catch {} } else { $m = $_.Exception.Message }; $script:results += [pscustomobject]@{ Test = $name; Result = 'FAIL'; Detail = $m } }
}
function Get-Api($path, $hh = $h) { Invoke-RestMethod "$base$path" -Headers $hh }
function Send($method, $path, $body, $hh = $h) { Invoke-RestMethod "$base$path" -Method $method -Headers $hh -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) }
function Refused($status, [scriptblock]$fn) {
  try { & $fn | Out-Null; throw 'expected the request to be refused' }
  catch { if ($_.Exception.Message -eq 'expected the request to be refused') { throw }
          $code = [int]$_.Exception.Response.StatusCode; if ($code -ne $status) { throw "got HTTP $code, expected $status" }
          (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; ' }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
$today = (Get-Date).ToString('yyyy-MM-dd')
$hb = $null; $made = @()

Check 'sister company: set up once with the same chart, tax codes, godowns and product master' {
  $exists = (Invoke-RestMethod "$base/auth/companies") | Where-Object code -eq 'DEMOB'
  if (-not $exists) {
    $r = Send Post '/multi/companies' @{ code = 'DEMOB'; name = 'Demo Foods (sister concern)'; gstin = '33AAACD1234E1Z2'; address1 = '5 Market Rd'; city = 'Chennai'; pincode = '600017'; copyProducts = $true }
    $msg = "made $($r.code) with $($r.copiedProducts) products"
  } else { $msg = 'already there' }
  $script:hb = Login 'DEMOB'
  $me = Get-Api '/auth/me' $hb
  Assert ($me.company.code -eq 'DEMOB') 'login'
  $g = Get-Api '/multi/group'
  Assert (@($g).Count -ge 2) "group $(@($g).Count)"
  "$msg; billing group: $(($g | ForEach-Object { $_.name }) -join ' + ')"
}
Check 'switching company gives a session for the other company' {
  $target = (Get-Api '/multi/group') | Where-Object { -not $_.current } | Select-Object -First 1
  $t = Send Post '/multi/switch' @{ companyId = $target.id }
  $me = Invoke-RestMethod "$base/auth/me" -Headers @{ Authorization = "Bearer $($t.token)" }
  Assert ($me.company.id -eq $target.id) 'switch'
  "switched to $($me.company.name), year $($me.year.name)"
}
$bVan = $null
Check 'stock in the sister company (a purchase there, once)' {
  $vanB = (Get-Api '/sales/products' $hb) | Where-Object name -like 'Vanilla*'
  if ([double]$vanB.stock -lt 20) {
    $sup = (Get-Api '/masters/suppliers?q=Sister Supplier' $hb).rows | Select-Object -First 1
    if (-not $sup) { $sup = Send Post '/masters/suppliers' @{ name = 'Sister Supplier'; stateCode = '33'; city = 'Chennai' } $hb }
    $stamp = Get-Date -Format 'HHmmss'
    $p = Send Post '/purchases' @{ docDate = $today; supplierId = $sup.id; supplierInvoiceNo = "SS-$stamp"; supplierInvoiceDate = $today; invoiceAmount = 885; billType = 'CREDIT'; lines = @(@{ productId = $vanB.id; batchNo = "SB$stamp"; expiryDate = (Get-Date).AddDays(300).ToString('yyyy-MM-dd'); qty = 50; rate = 15; mrp = 30; saleRate = 24 }) } $hb
    $msg = "purchase $($p.docNo): 50 Vanilla"
  } else { $msg = "already $($vanB.stock) Vanilla in stock" }
  $script:bVan = (Get-Api '/sales/products' $hb) | Where-Object name -like 'Vanilla*'
  $msg
}
$ganesh = (Get-Api '/sales/customers') | Where-Object code -eq 'C00001'
$aVan = (Get-Api '/sales/products') | Where-Object name -like 'Vanilla*'
$aBatch = (Get-Api "/sales/batches?productId=$($aVan.id)") | Where-Object { -not $_.expiryDate -or [datetime]$_.expiryDate -gt (Get-Date).AddDays(60) } | Sort-Object { -[double]$_.qty } | Select-Object -First 1
$bBatch = $null
Check 'counter sees products of both companies' {
  $p = Get-Api '/multi/products'
  $comps = $p.products | Group-Object companyId
  Assert (@($comps).Count -ge 2) 'one company only'
  $script:bBatch = (Get-Api "/multi/batches?productId=$($bVan.id)") | Sort-Object { -[double]$_.qty } | Select-Object -First 1
  Assert $bBatch 'no batch in the sister company'
  "$(@($p.products).Count) products from $(@($comps).Count) companies"
}
$lines = { param($bq) @(@{ companyId = $aVan.companyId ?? (Get-Api '/auth/me').company.id; productId = $aVan.id; batchId = $aBatch.batchId; qty = 2; rate = 20 }, @{ companyId = (Get-Api '/auth/me' $hb).company.id; productId = $bVan.id; batchId = $bBatch.batchId; qty = $bq; rate = 20 }) }
Check 'customer missing in the sister company: refused, unless copying is allowed' {
  $map0 = Get-Api "/multi/customers/$($ganesh.id)/map"
  $other = $map0 | Where-Object { $_.how -ne 'this company' }
  if ($other.how -eq 'missing') {
    $x = Refused 400 { Send Post '/multi/bill' @{ docDate = $today; customerId = $ganesh.id; acceptCreditWarning = $true; lines = (& $lines 3) } }
    $msg = "without copying: $x | "
  } else { $msg = "already $($other.how) | " }
  $r = Send Post '/multi/bill' @{ docDate = $today; customerId = $ganesh.id; acceptCreditWarning = $true; createMissingCustomers = $true; lines = (& $lines 3) }
  $script:made += $r.invoices
  Assert (@($r.invoices).Count -eq 2) "invoices $(@($r.invoices).Count)"
  $map = Get-Api "/multi/customers/$($ganesh.id)/map"
  Assert (($map | Where-Object { $_.how -ne 'this company' }).party) 'not linked'
  $msg + "one bill → $(($r.invoices | ForEach-Object { "$($_.company): $($_.docNo) ₹ $($_.net)" }) -join ' + ') = ₹ $($r.total); customer now $((($map | Where-Object { $_.how -ne 'this company' }).how))"
}
Check 'all or nothing: when the sister company refuses (not enough stock), no invoice is kept anywhere' {
  $countA = @((Get-Api '/sales') | Where-Object status -eq 'SAVED').Count
  $x = Refused 400 { Send Post '/multi/bill' @{ docDate = $today; customerId = $ganesh.id; acceptCreditWarning = $true; lines = (& $lines 100000) } }
  $countA2 = @((Get-Api '/sales') | Where-Object status -eq 'SAVED').Count
  Assert ($countA2 -eq $countA) "saved bills $countA → $countA2"
  "refused: $x | this company's saved bills unchanged ($countA)"
}
Check 'GST summary for the whole group' {
  $g = Get-Api '/multi/gst-summary'
  Assert (@($g.rows).Count -ge 2 -and [math]::Abs($g.total.outTax - (($g.rows | Measure-Object -Property outTax -Sum).Sum)) -lt 0.01) 'summary'
  (($g.rows | ForEach-Object { "$($_.company): output GST ₹ $($_.outTax), ITC ₹ $($_.inTax), net ₹ $($_.net)" }) -join ' | ') + " | total net ₹ $($g.total.net)"
}
Check 'cleanup: the test invoices cancelled in each company' {
  $me = Get-Api '/auth/me'
  foreach ($i in $made) { $hh = if ($i.companyId -eq $me.company.id) { $h } else { $hb }; $null = Send Post "/sales/$($i.id)/cancel" @{} $hh }
  "$(@($made).Count) invoices cancelled"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
