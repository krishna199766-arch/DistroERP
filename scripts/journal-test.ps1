# Journal and expense voucher test against a running dev server. Leaves capital, rent and a contra as demo data.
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
function Put($path, $body) { Invoke-RestMethod "$base$path" -Method Put -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 6) }
function Rejected($fn) {
  try { & $fn | Out-Null; throw 'expected the request to be rejected' }
  catch { if ($_.Exception.Message -eq 'expected the request to be rejected') { throw }; (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; ' }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
function Round2([double]$x) { [math]::Round($x, 2) }
$all = Get-Api '/books/ledgers'
function Id($name) { ($all | Where-Object name -eq $name | Select-Object -First 1).id }
function Bal($name) { (Get-Api "/books/ledger?ledgerId=$(Id $name)").closing }
function DocLines($docNo) { (((Get-Api "/books/daybook").documents) | Where-Object docNo -eq $docNo).lines }

$today = (Get-Date).ToString('yyyy-MM-dd')
$bank = 'Current account (demo bank)'; $cash = 'Cash in hand'

Check 'ledger choices: journal has cash/bank, no customers; expense has no system ledgers' {
  $j = Get-Api '/journals/ledgers?type=JOURNAL'; $e = Get-Api '/journals/ledgers?type=EXPENSE'
  Assert ($j | Where-Object name -eq $cash) 'cash missing'
  Assert (-not ($j | Where-Object name -eq 'Sri Ganesh Parlour')) 'customer offered'
  Assert (-not ($e | Where-Object { $_.code -like '#*' })) 'system ledger offered'
  "journal $(@($j).Count) ledgers, expense $(@($e).Count) ledgers"
}
$cap = $null
Check 'journal: capital brought into bank' {
  $b0 = Bal $bank
  $script:cap = Post '/journals?type=JOURNAL' @{ docDate = $today; narration = 'Capital introduced'; lines = @(@{ ledgerId = Id $bank; debit = 50000 }, @{ ledgerId = Id 'Capital Account'; credit = 50000 }) }
  Assert ((Round2 ((Bal $bank) - $b0)) -eq 50000) 'bank did not rise by 50000'
  "$($cap.docNo): bank $b0 → $(Bal $bank)"
}
$rent = $null
Check 'expense: rent 10,000 + 18% GST paid by UPI' {
  $b0 = Bal $bank
  $script:rent = Post '/journals?type=EXPENSE' @{ docDate = $today; accountId = Id $bank; mode = 'UPI'; reference = 'UPI-RENT-DEC'; narration = 'December rent'; lines = @(@{ ledgerId = Id 'Rent'; amount = 10000; gstPct = 18 }) }
  Assert ([decimal]$rent.amount -eq 11800) "total $($rent.amount)"
  $l = DocLines $rent.docNo
  $txt = ($l | ForEach-Object { "$($_.ledger) Dr $($_.debit) Cr $($_.credit)" }) -join '; '
  Assert (($l | Where-Object ledger -eq 'Rent').debit -eq 10000) $txt
  Assert (($l | Where-Object ledger -eq 'Input CGST').debit -eq 900 -and ($l | Where-Object ledger -eq 'Input SGST').debit -eq 900) $txt
  Assert ((Round2 ($b0 - (Bal $bank))) -eq 11800) 'bank did not fall by 11800'
  "$($rent.docNo): $txt"
}
$cashExp = $null
Check 'expense: two lines from cash (electricity 0%, office 18%)' {
  $script:cashExp = Post '/journals?type=EXPENSE' @{ docDate = $today; accountId = Id $cash; mode = 'CASH'; lines = @(@{ ledgerId = Id 'Electricity'; amount = 150 }, @{ ledgerId = Id 'Office Expenses'; amount = 100; gstPct = 18 }) }
  Assert ([decimal]$cashExp.amount -eq 268) "total $($cashExp.amount), expected 268"
  "$($cashExp.docNo): 150 + 100 + GST 18 = 268"
}
Check 'expense: other-state supplier uses IGST' {
  $x = Post '/journals?type=EXPENSE' @{ docDate = $today; accountId = Id $bank; mode = 'BANK'; reference = 'UTR-KA-1'; isInterState = $true; lines = @(@{ ledgerId = Id 'Travel & Conveyance'; amount = 1000; gstPct = 5 }) }
  $l = DocLines $x.docNo
  Assert (($l | Where-Object ledger -eq 'Input IGST').debit -eq 50) 'no IGST 50'
  $null = Post "/journals/$($x.id)/cancel" @{}
  Assert (-not (DocLines $x.docNo)) 'entries left after cancel'
  "$($x.docNo): IGST 50, cancelled → entries removed"
}
Check 'journal: contra cash → bank' {
  $c0 = Bal $cash
  $x = Post '/journals?type=JOURNAL' @{ docDate = $today; narration = 'Cash deposited in bank'; lines = @(@{ ledgerId = Id $bank; debit = 100 }, @{ ledgerId = Id $cash; credit = 100 }) }
  Assert ((Round2 ($c0 - (Bal $cash))) -eq 100) 'cash did not fall'
  "$($x.docNo): cash $c0 → $(Bal $cash)"
}
Check 'unbalanced journal rejected' { Rejected { Post '/journals?type=JOURNAL' @{ docDate = $today; narration = 'x'; lines = @(@{ ledgerId = Id 'Rent'; debit = 100 }, @{ ledgerId = Id $cash; credit = 90 }) } } }
Check 'debit and credit on one line rejected' { Rejected { Post '/journals?type=JOURNAL' @{ docDate = $today; narration = 'x'; lines = @(@{ ledgerId = Id 'Rent'; debit = 100; credit = 100 }, @{ ledgerId = Id $cash; credit = 0 }) } } }
Check 'customer in a journal rejected' { Rejected { Post '/journals?type=JOURNAL' @{ docDate = $today; narration = 'x'; lines = @(@{ ledgerId = Id 'Sri Ganesh Parlour'; debit = 10 }, @{ ledgerId = Id $cash; credit = 10 }) } } }
Check 'journal needs a narration' { Rejected { Post '/journals?type=JOURNAL' @{ docDate = $today; lines = @(@{ ledgerId = Id 'Rent'; debit = 10 }, @{ ledgerId = Id $cash; credit = 10 }) } } }
Check 'expense from bank in cash mode rejected' { Rejected { Post '/journals?type=EXPENSE' @{ docDate = $today; accountId = Id $bank; mode = 'CASH'; lines = @(@{ ledgerId = Id 'Rent'; amount = 10 }) } } }
Check 'edit expense re-posts' {
  $r0 = Bal 'Office Expenses'
  $x = Put "/journals/$($cashExp.id)" @{ docDate = $today; accountId = Id $cash; mode = 'CASH'; lines = @(@{ ledgerId = Id 'Electricity'; amount = 150 }, @{ ledgerId = Id 'Office Expenses'; amount = 200; gstPct = 18 }) }
  Assert ((Round2 ((Bal 'Office Expenses') - $r0)) -eq 100) 'office expenses did not rise by 100'
  "total $($x.amount); office expenses +100"
}
Check 'trial balance still tallies' { $t = Get-Api '/books/trial-balance'; Assert $t.balanced "Dr $($t.totalDebit) / Cr $($t.totalCredit)"; "Dr = Cr = $($t.totalDebit)" }
Check 'registers' { $j = Get-Api '/journals?type=JOURNAL'; $e = Get-Api '/journals?type=EXPENSE'; "journals: $((@($j) | ForEach-Object docNo) -join ', '); expenses: $((@($e) | ForEach-Object { "$($_.docNo) $($_.status)" }) -join ', ')" }

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
