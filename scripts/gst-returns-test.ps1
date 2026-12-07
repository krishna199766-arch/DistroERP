# GST returns test: GSTR-1 JSON agrees with the GST sales register; GSTR-2B matching sorts invoices correctly.
# Temporarily gives the demo supplier a GSTIN (put back at the end).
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
function Send($method, $path, $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 12) }
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Round2([double]$x) { [math]::Round($x, 2) }
$month = (Get-Date).ToString('yyyy-MM')
$from = "$month-01"; $to = (Get-Date -Day 1).AddMonths(1).AddDays(-1).ToString('yyyy-MM-dd')

$g = $null
Check 'GSTR-1 net = GST sales register for the month' {
  $script:g = Get-Api "/gst/gstr1?month=$month"
  $reg = (Get-Api "/reports/gst-outward?from=$from&to=$to").rows
  $tx = Round2 (($reg | Measure-Object taxable -Sum).Sum); $tax = Round2 (($reg | Measure-Object tax -Sum).Sum)
  Assert ([double]$g.net.taxable -eq $tx) "taxable: GSTR-1 $($g.net.taxable) vs register $tx"
  Assert ([double]$g.net.tax -eq $tax) "tax: GSTR-1 $($g.net.tax) vs register $tax"
  "taxable ₹ $tx, tax ₹ $tax; " + (($g.summary | ForEach-Object { "$($_.section) $($_.count)" }) -join ', ')
}
Check 'GSTR-1 JSON has the portal sections and period' {
  $j = $g.json
  Assert ($j.fp -eq ((Get-Date).ToString('MMyyyy'))) "fp $($j.fp)"
  foreach ($k in 'b2b','b2cl','b2cs','cdnr','hsn','doc_issue') { Assert ($j.PSObject.Properties.Name -contains $k) "missing $k" }
  $hsnTx = Round2 (($j.hsn.data | Measure-Object txval -Sum).Sum)
  Assert ($hsnTx -eq [double]$g.net.taxable) "HSN taxable $hsnTx vs net $($g.net.taxable)"
  "fp $($j.fp); B2CS rows $(@($j.b2cs).Count); HSN rows $(@($j.hsn.data).Count); docs issued $(@($j.doc_issue.doc_det).Count) series; warnings $(@($g.warnings).Count)"
}
Check 'bad month refused' {
  try { Get-Api '/gst/gstr1?month=12-2026' | Out-Null; throw 'accepted' } catch { if ($_.Exception.Message -eq 'accepted') { throw 'a bad month was accepted' }; Assert ([int]$_.Exception.Response.StatusCode -eq 400) 'not 400'; '400' }
}

# ---------------- GSTR-2B ----------------
$sup = ((Get-Api '/masters/suppliers?q=Sunrise').rows | Select-Object -First 1)
$oldGstin = $sup.gstin
$testGstin = '33AAACS1234F1Z5'
try {
  $null = Send Put "/masters/suppliers/$($sup.id)" @{ gstin = $testGstin }
  $mine = @((Get-Api "/reports/purchase-register?from=$from&to=$to&partyId=$($sup.id)").rows)
  Check 'GSTR-2B: exact match, changed amount, missing in books, missing on portal' {
    Assert ($mine.Count -ge 3) "need 3 purchases from the supplier this month, have $($mine.Count) (run purchase-test)"
    $tax = { param($r) Round2 ([double]$r.cgst + [double]$r.sgst + [double]$r.igst + [double]$r.cess) }
    $a = $mine[0]; $b = $mine[1]
    # The portal writes invoice numbers its own way: lower case and spaces must still match
    $items = @(
      @{ inum = ($a.invoiceNo.ToLower() -replace '-', ' '); dt = $a.invoiceDate; val = $a.net; items = @(@{ rt = 18; txval = [double]$a.taxable; cgst = [double]$a.cgst; sgst = [double]$a.sgst; igst = [double]$a.igst; cess = [double]$a.cess }) },
      @{ inum = $b.invoiceNo; dt = $b.invoiceDate; val = $b.net; items = @(@{ rt = 18; txval = [double]$b.taxable; cgst = [double]$b.cgst + 25; sgst = [double]$b.sgst + 25; igst = 0; cess = 0 }) },
      @{ inum = 'NOT-ENTERED-1'; dt = $to; val = 1180; items = @(@{ rt = 18; txval = 1000; cgst = 90; sgst = 90; igst = 0; cess = 0 }) }
    )
    $file = @{ data = @{ docdata = @{ b2b = @(@{ ctin = $testGstin; trdnm = 'SUNRISE FOODS'; inv = $items }) } } }
    $m = Send Post '/gst/gstr2b-match' @{ month = $month; data = $file }
    Assert ($m.totals.portalInvoices -eq 3) "portal invoices $($m.totals.portalInvoices)"
    Assert (@($m.matched).Count -eq 1 -and $m.matched[0].docNo -eq $a.docNo) "matched: $(@($m.matched).docNo -join ',')"
    Assert (@($m.mismatched).Count -eq 1 -and [double]$m.mismatched[0].diffTax -eq 50) "mismatched: $(@($m.mismatched).Count), diff $($m.mismatched[0].diffTax)"
    Assert (@($m.notInBooks).Count -eq 1 -and $m.notInBooks[0].inum -eq 'NOT-ENTERED-1') 'not-in-books wrong'
    Assert (@($m.notInPortal).Count -eq ($mine.Count - 2)) "not on portal: $(@($m.notInPortal).Count), expected $($mine.Count - 2)"
    "matched $($a.docNo); $($b.docNo) differs by ₹ 50 tax; 1 not in books (₹ $($m.totals.notInBooksTax) ITC); $(@($m.notInPortal).Count) not on portal (₹ $($m.totals.notInPortalTax) ITC at risk)"
  }
  Check 'GSTR-2B: an empty file is refused' {
    try { Send Post '/gst/gstr2b-match' @{ month = $month; data = @{ data = @{ docdata = @{ b2b = @() } } } } | Out-Null; throw 'accepted' }
    catch { if ($_.Exception.Message -eq 'accepted') { throw 'empty file accepted' }; (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; ' }
  }
} finally {
  $null = Send Put "/masters/suppliers/$($sup.id)" @{ gstin = $(if ($oldGstin) { $oldGstin } else { '' }) }
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
