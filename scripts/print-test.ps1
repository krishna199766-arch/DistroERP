# Print test: every document type builds a print model; batch printing; labels. Read-only.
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
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
$from = (Get-Date).AddYears(-1).ToString('yyyy-MM-dd'); $to = (Get-Date).ToString('yyyy-MM-dd')

foreach ($t in 'SALE','PURCHASE','SALES_RETURN','PURCHASE_RETURN','RECEIPT','PAYMENT','CREDIT_NOTE','DEBIT_NOTE','JOURNAL','EXPENSE','SALES_ORDER','QUOTATION','PURCHASE_ORDER') {
  Check "print $t" {
    $b = Get-Api "/print/batch/${t}?from=$from&to=$to"
    if (-not @($b.docs).Count) { return 'none saved to print' }
    $d = @($b.docs)[-1]
    $one = Get-Api "/print/$t/$($d.id)"
    $x = $one.docs[0]
    Assert ($x.title -and $x.docNo -and @($x.columns).Count -and @($x.totals).Count) 'incomplete print model'
    $grand = ($x.totals | Where-Object grand).value
    "$(@($b.docs).Count) in batch; $($x.docNo) '$($x.title)' $(@($x.lines).Count) lines, total $grand"
  }
}
Check 'invoice total on print = bill amount' {
  $s = (Get-Api '/sales') | Where-Object status -eq 'SAVED' | Select-Object -First 1
  $x = (Get-Api "/print/SALE/$($s.id)").docs[0]
  Assert ([double](($x.totals | Where-Object grand).value) -eq [double]$s.netAmount) "print $(($x.totals | Where-Object grand).value) vs bill $($s.netAmount)"
  Assert ($x.taxSummary -and $x.amountInWords) 'no tax summary or amount in words'
  "$($s.docNo): ₹ $($s.netAmount); $($x.amountInWords)"
}
Check 'print settings come with the document' {
  $b = Get-Api "/print/batch/SALE?from=$to&to=$to"
  Assert ($b.settings.'print.invoicePaper' -and $b.company.name) 'settings or company missing'
  "paper $($b.settings.'print.invoicePaper'), copies '$($b.settings.'print.copyLabels')'"
}
Check 'unknown type and missing dates refused' {
  $a = try { Get-Api '/print/NOPE/1' | Out-Null; 'accepted' } catch { [int]$_.Exception.Response.StatusCode }
  $b = try { Get-Api '/print/batch/SALE' | Out-Null; 'accepted' } catch { [int]$_.Exception.Response.StatusCode }
  Assert ($a -eq 400 -and $b -eq 400) "got $a / $b"
  '400 / 400'
}
Check 'barcode label data' {
  $l = Get-Api '/print/labels'
  Assert (@($l.items).Count -gt 0 -and $l.items[0].barcode) 'no label items'
  "$(@($l.items).Count) products, $((@($l.items) | ForEach-Object { @($_.batches).Count } | Measure-Object -Sum).Sum) batches in stock; $($l.settings.'print.labelColumns') per row"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
