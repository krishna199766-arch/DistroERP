# Owner approvals (35): large payment, purchase order, credit limit and extra discount go to the owner instead of being
# refused; approve / reject; an approval fits only what was asked and is used once. Restores every setting.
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
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
# Returns the API's error body (code, requestId, message) for a refused request.
function Fail([scriptblock]$fn) {
  try { & $fn | Out-Null; throw 'expected the request to be held for approval' }
  catch { if ($_.Exception.Message -eq 'expected the request to be held for approval') { throw }; $_.ErrorDetails.Message | ConvertFrom-Json }
}
$settings = Get-Api '/settings'
$keep = @{}; foreach ($k in 'approvals.paymentAbove', 'approvals.poAbove', 'approvals.discount', 'sales.creditLimitAction') { $keep[$k] = ($settings | Where-Object key -eq $k).value }
function With($hash, $extra) { $x = @{} + $hash; foreach ($k in $extra.Keys) { $x[$k] = $extra[$k] }; $x }
function SetS($k, $v) { $null = Send Put "/settings/$k" @{ value = $v } }

$today = (Get-Date).ToString('yyyy-MM-dd')
$bank = (Get-Api '/vouchers/accounts') | Where-Object type -eq 'BANK' | Select-Object -First 1
$sunrise = (Get-Api '/vouchers/parties?type=PAYMENT') | Where-Object name -eq 'Sunrise Foods Pvt Ltd'
$vanilla = (Get-Api '/sales/products') | Where-Object name -like 'Vanilla*'
$vb = (Get-Api "/sales/batches?productId=$($vanilla.id)") | Where-Object { -not $_.expiryDate -or [datetime]$_.expiryDate -gt (Get-Date).AddDays(60) } | Sort-Object { -[double]$_.qty } | Select-Object -First 1
$pay = @{ docDate = $today; partyId = $sunrise.id; accountId = $bank.id; mode = 'BANK'; reference = "UTR$(Get-Random)"; amount = 1500; allocations = @() }
$saved = @()

Check 'payment above the limit is held for approval; asking again points at the same request' {
  SetS 'approvals.paymentAbove' '1000'
  $e = Fail { Send Post '/vouchers?type=PAYMENT' $pay }
  Assert ($e.code -eq 'APPROVAL_NEEDED' -and $e.requestId) ($e | ConvertTo-Json -Compress)
  $e2 = Fail { Send Post '/vouchers?type=PAYMENT' $pay }
  Assert ($e2.code -eq 'APPROVAL_PENDING' -and $e2.requestId -eq $e.requestId) 'second request'
  $script:payReq = $e.requestId
  $cnt = Get-Api '/approvals/count'
  "request #$($e.requestId): $($e.message) | pending for the owner: $($cnt.pending)"
}
Check 'owner approves; the payment saves with it, the approval is used once' {
  $null = Send Post "/approvals/$payReq/approve" @{ note = 'OK, urgent supplier' }
  $p = Send Post '/vouchers?type=PAYMENT' ($pay + @{ approvalId = $payReq })
  $script:saved += @{ kind = 'voucher'; id = $p.id }
  $r = Get-Api "/approvals/$payReq"
  Assert ($r.status -eq 'USED') $r.status
  $e = Fail { Send Post '/vouchers?type=PAYMENT' ($pay + @{ approvalId = $payReq }) }
  Assert ($e.code -eq 'APPROVAL_NEEDED') 'reused approval'
  $null = Send Post "/approvals/$($e.requestId)/reject" @{ note = 'test cleanup' }
  "$($p.docNo) ₹ 1500 saved with approval #$payReq (now used); a second payment needs a new request"
}
Check 'an approval fits only what was asked: a different amount needs its own' {
  $e = Fail { Send Post '/vouchers?type=PAYMENT' (With $pay @{ amount = 1600 }) }
  $null = Send Post "/approvals/$($e.requestId)/approve" @{}
  $e2 = Fail { Send Post '/vouchers?type=PAYMENT' (With $pay @{ amount = 1700; approvalId = $e.requestId }) }
  Assert ($e2.code -eq 'APPROVAL_NEEDED' -and $e2.requestId -ne $e.requestId) 'approval for 1600 used for 1700'
  $null = Send Post "/approvals/$($e2.requestId)/reject" @{ note = 'test' }
  $p = Send Post '/vouchers?type=PAYMENT' (With $pay @{ amount = 1600; approvalId = $e.requestId })
  $script:saved += @{ kind = 'voucher'; id = $p.id }
  "approval for ₹1600 refused for ₹1700 (new request #$($e2.requestId)); used for ₹1600 → $($p.docNo)"
}
Check 'purchase order above the limit: rejected with a reason, the save is refused with it' {
  SetS 'approvals.poAbove' '100'
  $po = @{ docDate = $today; supplierId = $sunrise.id; lines = @(@{ productId = $vanilla.id; qty = 20; rate = 15 }) }
  $e = Fail { Send Post '/purchase-orders' $po }
  $x = try { Send Post "/approvals/$($e.requestId)/reject" @{}; 'allowed' } catch { (($_.ErrorDetails.Message | ConvertFrom-Json).message) }
  $null = Send Post "/approvals/$($e.requestId)/reject" @{ note = 'Too much stock already' }
  $r = Fail { Send Post '/purchase-orders' ($po + @{ approvalId = $e.requestId }) }
  Assert ($r.message -like '*Too much stock*') $r.message
  "reject without reason: $x | refused: $($r.message)"
}
Check 'credit limit set to "ask the owner": the bill waits, then saves with the approval' {
  SetS 'sales.creditLimitAction' 'APPROVAL'
  $tight = ((Get-Api '/masters/customers?q=Tight Credit').rows | Sort-Object code -Descending | Select-Object -First 1)
  $b = @{ docDate = $today; customerId = $tight.id; billType = 'CREDIT'; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 30; rate = 20 }) }
  $e = Fail { Send Post '/sales' $b }
  Assert ($e.code -eq 'APPROVAL_NEEDED') ($e | ConvertTo-Json -Compress)
  $null = Send Post "/approvals/$($e.requestId)/approve" @{}
  $s = Send Post '/sales' ($b + @{ approvalId = $e.requestId })
  $script:saved += @{ kind = 'sale'; id = $s.id }
  "$($tight.name) (limit ₹ $($tight.creditLimit)): held as #$($e.requestId), approved, $($s.docNo) ₹ $($s.netAmount) saved"
}
Check 'discount above the product limit goes to the owner when switched on' {
  SetS 'sales.creditLimitAction' $keep['sales.creditLimitAction']
  SetS 'approvals.discount' 'true'
  $max0 = (Get-Api "/masters/products/$($vanilla.id)").maxDiscountPct
  $null = Send Put "/masters/products/$($vanilla.id)" @{ maxDiscountPct = 5 }
  $g = (Get-Api '/sales/customers') | Where-Object code -eq 'C00001'
  $b = @{ docDate = $today; customerId = $g.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 2; rate = 20; discPct = 10 }) }
  try {
    $e = Fail { Send Post '/sales' $b }
    Assert ($e.code -eq 'APPROVAL_NEEDED') ($e | ConvertTo-Json -Compress)
    $list = Get-Api '/approvals?status=PENDING'
    $row = $list.rows | Where-Object id -eq $e.requestId
    $null = Send Post "/approvals/$($e.requestId)/approve" @{ note = 'Festival offer' }
    $s = Send Post '/sales' ($b + @{ approvalId = $e.requestId })
    $script:saved += @{ kind = 'sale'; id = $s.id }
    "request shows: '$($row.detail)' → approved, $($s.docNo) saved at 10%"
  } finally {
    $null = Send Put "/masters/products/$($vanilla.id)" @{ maxDiscountPct = $max0 }
  }
}
Check 'cleanup: documents cancelled, settings restored' {
  foreach ($s in $saved) { if ($s.kind -eq 'sale') { $null = Send Post "/sales/$($s.id)/cancel" @{} } else { $null = Send Post "/vouchers/$($s.id)/cancel" @{} } }
  foreach ($k in $keep.Keys) { SetS $k $keep[$k] }
  "$($saved.Count) documents cancelled; settings back"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
