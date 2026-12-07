# Posting engine and account books test against a running dev server.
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
function Post($path, $body) { Invoke-RestMethod "$base$path" -Method Post -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 6) }
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Round2([double]$x) { [math]::Round($x, 2) }
$ledgers = Get-Api '/books/ledgers'
function LedgerId($name) { ($ledgers | Where-Object name -eq $name).id }
function Closing($name) { (Get-Api "/books/ledger?ledgerId=$(LedgerId $name)").closing }

Check 'rebuild books from all documents' { $r = Post '/books/rebuild' @{}; $script:ledgers = Get-Api '/books/ledgers'; "$($r.documents) documents posted" }
$dbk = Get-Api '/books/daybook'
Check 'day book: total debit = total credit' { Assert ((Round2 $dbk.totalDebit) -eq (Round2 $dbk.totalCredit)) "Dr $($dbk.totalDebit) / Cr $($dbk.totalCredit)"; "$(@($dbk.documents).Count) documents, Dr = Cr = $($dbk.totalDebit)" }
Check 'every document balances on its own' {
  $bad = @($dbk.documents | Where-Object { (Round2 (($_.lines | Measure-Object debit -Sum).Sum)) -ne (Round2 (($_.lines | Measure-Object credit -Sum).Sum)) })
  Assert ($bad.Count -eq 0) "unbalanced: $(($bad | ForEach-Object docNo) -join ', ')"
  'all balanced'
}
$tb = Get-Api '/books/trial-balance'
Check 'trial balance tallies' { Assert $tb.balanced "Dr $($tb.totalDebit) / Cr $($tb.totalCredit)"; "Dr = Cr = $($tb.totalDebit) (opening difference $($tb.openingDifference))" }

Check 'customer ledger = bill-wise outstanding' {
  $g = (Get-Api '/vouchers/parties?type=RECEIPT') | Where-Object name -eq 'Sri Ganesh Parlour'
  $o = (Get-Api "/vouchers/open-bills?type=RECEIPT&partyId=$($g.id)").balance
  $l = Closing 'Sri Ganesh Parlour'
  Assert ((Round2 $o) -eq (Round2 $l)) "outstanding $o vs ledger $l"
  "both $l"
}
Check 'supplier ledger = payable (credit side)' {
  $s = (Get-Api '/vouchers/parties?type=PAYMENT') | Where-Object name -eq 'Sunrise Foods Pvt Ltd'
  $o = (Get-Api "/vouchers/open-bills?type=PAYMENT&partyId=$($s.id)").balance
  $l = Closing 'Sunrise Foods Pvt Ltd'
  Assert ((Round2 $o) -eq (Round2 (-$l))) "payable $o vs ledger $l"
  "payable $o, ledger Cr $(-$l)"
}
$sales = @((Get-Api '/sales') | Where-Object status -eq 'SAVED')
$srets = @((Get-Api '/returns?kind=SALES') | Where-Object status -eq 'SAVED')
Check 'Sales ledger = taxable value of all saved bills' {
  $want = Round2 (($sales | Measure-Object taxableAmount -Sum).Sum)
  $l = Closing 'Sales'
  Assert ((Round2 (-$l)) -eq $want) "ledger Cr $(-$l), bills $want"
  "Cr $want"
}
Check 'Output CGST = bills − returns' {
  $billed = 0; foreach ($s in $sales) { $billed += [double]((Get-Api "/sales/$($s.id)").cgstAmount) }
  $back = 0; foreach ($r in $srets) { $back += [double]((Get-Api "/returns/$($r.id)").cgstAmount) }
  $l = Closing 'Output CGST'
  Assert ((Round2 (-$l)) -eq (Round2 ($billed - $back))) "ledger Cr $(-$l), expected $($billed - $back)"
  "Cr $(Round2 ($billed - $back)) (billed $billed − returned $back)"
}

# Live posting on save / cancel
$today = (Get-Date).ToString('yyyy-MM-dd')
$cashCust = (Get-Api '/sales/customers') | Where-Object code -eq 'CASH'
$v = (Get-Api '/sales/products') | Where-Object name -like 'Vanilla*'
$vb = (Get-Api "/sales/batches?productId=$($v.id)") | Select-Object -First 1
$cashBefore = Closing 'Cash in hand'
$bill = $null
Check 'new cash bill posts Dr Cash / Cr Sales + GST' {
  $script:bill = Post '/sales' @{ docDate = $today; customerId = $cashCust.id; billType = 'CASH'; lines = @(@{ productId = $v.id; batchId = $vb.batchId; qty = 1; rate = 20 }) }
  $doc = (Get-Api "/books/daybook?from=$today&to=$today").documents | Where-Object docNo -eq $bill.docNo
  $cash = ($doc.lines | Where-Object ledger -eq 'Cash in hand').debit
  Assert ((Round2 $cash) -eq (Round2 $bill.netAmount)) "cash Dr $cash vs bill $($bill.netAmount)"
  Assert ((Round2 ((Closing 'Cash in hand') - $cashBefore)) -eq (Round2 $bill.netAmount)) 'cash balance did not rise'
  "$($bill.docNo): " + (($doc.lines | ForEach-Object { "$($_.ledger) Dr $($_.debit) Cr $($_.credit)" }) -join '; ')
}
Check 'cancelling the bill removes its entries' {
  $null = Post "/sales/$($bill.id)/cancel" @{}
  $doc = (Get-Api "/books/daybook?from=$today&to=$today").documents | Where-Object docNo -eq $bill.docNo
  Assert (-not $doc) 'entries still there'
  Assert ((Round2 (Closing 'Cash in hand')) -eq (Round2 $cashBefore)) 'cash balance not restored'
  'gone; cash back to ' + $cashBefore
}
Check 'cash book lists receipts in cash' { $cb = Get-Api '/books/cashbook'; "$($cb.ledger.name): opening $($cb.opening), $(@($cb.entries).Count) entries, closing $($cb.closing)" }
Check 'trial balance still tallies' { $t = Get-Api '/books/trial-balance'; Assert $t.balanced "Dr $($t.totalDebit) / Cr $($t.totalCredit)"; "Dr = Cr = $($t.totalDebit)" }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
