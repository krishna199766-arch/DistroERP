# E-invoice & e-way bill (26): NIC e-invoice JSON (totals agree with the bill), B2C refused, IRN recorded by hand and by
# the portal's response file, invoice locked by the IRN, QR printed, e-way bill JSON and number, IRN cancel.
# Turns e-invoicing on for the test and back off; cancels its bills.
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
function Send($method, $path, $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) }
function Refused($status, [scriptblock]$fn) {
  try { & $fn | Out-Null; throw 'expected the request to be refused' }
  catch { if ($_.Exception.Message -eq 'expected the request to be refused') { throw }
          $code = [int]$_.Exception.Response.StatusCode; if ($code -ne $status) { throw "got HTTP $code, expected $status" }
          (($_.ErrorDetails.Message | ConvertFrom-Json).message) -join '; ' }
}
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
$hex = { -join (1..64 | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) }) }

$today = (Get-Date).ToString('yyyy-MM-dd')
$settingWas = ((Get-Api '/settings') | Where-Object key -eq 'gst.einvoiceEnabled').value
$null = Send Put '/settings/gst.einvoiceEnabled' @{ value = 'true' }
# A registered out-of-state customer with a full address
$mysore = ((Get-Api '/masters/customers?q=Mysore Stores').rows | Sort-Object code -Descending | Select-Object -First 1)
$null = Send Put "/masters/customers/$($mysore.id)" @{ address1 = '12 Sayyaji Rao Rd'; city = 'Mysuru'; pincode = '570001' }
$ganesh = (Get-Api '/sales/customers') | Where-Object code -eq 'C00001'
$vanilla = (Get-Api '/sales/products') | Where-Object name -like 'Vanilla*'
$vb = (Get-Api "/sales/batches?productId=$($vanilla.id)") | Where-Object { -not $_.expiryDate -or [datetime]$_.expiryDate -gt (Get-Date).AddDays(60) } | Sort-Object { -[double]$_.qty } | Select-Object -First 1
$mk = { param($cust, $q) Send Post '/sales' @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = $q; rate = 20; discPct = 5 }) } }
$b2b = & $mk $mysore 3
$b2b2 = & $mk $mysore 2
$b2c = & $mk $ganesh 1

Check 'B2B bill listed as needing an IRN' {
  $l = Get-Api '/einvoice'
  $row = $l.rows | Where-Object id -eq $b2b.id
  Assert ($l.enabled -and $row -and 'IRN' -in $row.todo -and -not $row.problems) "row $($row | ConvertTo-Json -Compress)"
  "$($b2b.docNo) to $($mysore.name): to do $($row.todo -join ', ')"
}
Check 'e-invoice JSON (schema 1.1): values agree with the bill, inter-state IGST, UQC unit, batch' {
  $j = Get-Api "/einvoice/json?ids=$($b2b.id),$($b2c.id)"
  Assert (@($j.documents).Count -eq 1 -and @($j.errors).Count -eq 1) "docs $(@($j.documents).Count) errors $(@($j.errors).Count)"
  $d = $j.documents[0]; $v = $d.ValDtls
  $items = $d.ItemList
  $ass = ($items | Measure-Object -Property AssAmt -Sum).Sum
  Assert ($d.Version -eq '1.1' -and $d.DocDtls.No -eq $b2b.docNo -and $d.BuyerDtls.Pin -eq 570001 -and $d.BuyerDtls.Pos -eq '29') 'header'
  Assert ([math]::Abs($ass - $v.AssVal) -lt 0.01 -and $v.IgstVal -gt 0 -and $v.CgstVal -eq 0) "AssVal $($v.AssVal) items $ass"
  Assert ([math]::Abs($v.AssVal + $v.IgstVal + $v.CesVal + $v.OthChrg + $v.RndOffAmt - $v.TotInvVal) -lt 0.01 -and $v.TotInvVal -eq [double]$b2b.netAmount) "total $($v.TotInvVal)"
  Assert ($items[0].Unit -ne 'OTH' -and $items[0].BchDtls.Nm -eq $vb.batchNo -and $items[0].Discount -gt 0) 'item'
  "AssVal $($v.AssVal) + IGST $($v.IgstVal) + round $($v.RndOffAmt) = $($v.TotInvVal); unit $($items[0].Unit); B2C: $($j.errors[0].problems -join ' ')"
}
$irn = & $hex
$qr = 'eyJhbGciOiJSUzI1NiIsImtpZCI6IjE1MTNCODIxRUU0NkM3NDlBNjNCODZFMzE4QkY3MTEwOTkyODdEMUYiLCJ0eXAiOiJKV1QiLCJ4NXQiOiJGUk80SWU1R3gwbW1PNGJqR0w5eEVKa29mUjgifQ.' + ('eyJkYXRhIjoie1wiU2VsbGVyR3N0aW5cIjpcIjMzQUFCQ0QxMjM0RTFaNVwifSJ9' * 12) + '.signature'
Check 'IRN recorded: bad codes refused; invoice locked; QR and IRN printed' {
  $a = Refused 400 { Send Post "/einvoice/$($b2b.id)/irn" @{ irn = 'abc'; ackNo = '112010036563310' } }
  $s = Send Post "/einvoice/$($b2b.id)/irn" @{ irn = $irn; ackNo = '112010036563310'; ackDate = "$today 18:05:00"; signedQr = $qr }
  Assert ($s.irnStatus -eq 'GENERATED' -and $s.hasQr) 'not recorded'
  $e = Refused 400 { Send Put "/sales/$($b2b.id)" @{ docDate = $today; customerId = $mysore.id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @(@{ productId = $vanilla.id; batchId = $vb.batchId; qty = 1; rate = 20 }) } }
  $x = Refused 400 { Send Post "/sales/$($b2b.id)/cancel" @{} }
  $p = Get-Api "/print/SALE/$($b2b.id)"
  $meta = ($p.docs[0].meta | ForEach-Object { $_[0] }) -join ','
  Assert ($p.docs[0].qrSvg -like '<svg*' -and $meta -like '*IRN*' -and $meta -like '*Ack no.*') "meta $meta"
  "bad IRN: $a | edit: $e | cancel: $x | print has IRN, Ack and a $([math]::Round($p.docs[0].qrSvg.Length / 1024)) KB QR"
}
Check 'portal response file records the second invoice' {
  $resp = @(@{ AckNo = 112010036563311; AckDt = "$today 18:10:00"; Irn = (& $hex); SignedQRCode = $qr; Status = 'ACT'; DocDtls = @{ Typ = 'INV'; No = $b2b2.docNo; Dt = '04/12/2026' } }, @{ Irn = (& $hex); AckNo = 1; DocNo = 'NO/SUCH/1' })
  $r = Send Post '/einvoice/response' $resp
  Assert ($r.recorded -contains $b2b2.docNo -and @($r.failed).Count -eq 1) ($r | ConvertTo-Json -Compress)
  "recorded $($r.recorded -join ', '); not matched: $($r.failed[0].docNo) ($($r.failed[0].error))"
}
Check 'e-way bill: transport details needed; JSON for the bulk tool; number recorded' {
  $j0 = Get-Api "/einvoice/ewb-json?ids=$($b2b.id)"
  Assert (@($j0.errors).Count -eq 1) 'no transport error'
  $bad = Refused 400 { Send Post "/einvoice/$($b2b.id)/transport" @{ vehicleNo = 'XYZ'; distanceKm = 350 } }
  $null = Send Post "/einvoice/$($b2b.id)/transport" @{ vehicleNo = 'tn 01 ab 1234'; distanceKm = 350; transMode = '1' }
  $j = Get-Api "/einvoice/ewb-json?ids=$($b2b.id)"
  $bl = $j.json.billLists[0]
  Assert ($j.json.version -and $bl.toGstin -eq $mysore.gstin -and $bl.vehicleNo -eq 'TN01AB1234' -and $bl.transDistance -eq '350' -and $bl.itemList[0].igstRate -gt 0 -and $bl.totInvValue -eq [double]$b2b.netAmount) ($bl | ConvertTo-Json -Compress -Depth 4)
  $x = Refused 400 { Send Post "/einvoice/$($b2b.id)/ewb" @{ ewbNo = '123' } }
  $ewb = '35' + (-join (1..10 | ForEach-Object { Get-Random -Maximum 10 }))
  $s = Send Post "/einvoice/$($b2b.id)/ewb" @{ ewbNo = $ewb; ewbDate = '04/12/2026 06:20:00 PM'; validUpto = '06/12/2026 11:59:00 PM' }
  Assert ($s.ewbNo -eq $ewb -and $s.ewbValidUpto) 'ewb'
  "bad vehicle: $bad | EWB JSON to $($bl.toGstin), $($bl.transDistance) km, IGST $($bl.itemList[0].igstRate)% | bad no.: $x | EWB $($s.ewbNo) valid till $($s.ewbValidUpto)"
}
Check 'IRN cancel needs a reason; then the bill can be cancelled' {
  $a = Refused 400 { Send Post "/einvoice/$($b2b.id)/irn/cancel" @{} }
  $s = Send Post "/einvoice/$($b2b.id)/irn/cancel" @{ reason = 'Data entry mistake' }
  Assert ($s.irnStatus -eq 'CANCELLED') $s.irnStatus
  $null = Send Post "/sales/$($b2b.id)/cancel" @{}
  "no reason: $a | IRN cancelled, bill cancelled"
}
Check 'cleanup: other bills cancelled, setting restored' {
  $null = Send Post "/einvoice/$($b2b2.id)/irn/cancel" @{ reason = 'test' }
  foreach ($b in @($b2b2, $b2c)) { $null = Send Post "/sales/$($b.id)/cancel" @{} }
  $null = Send Put '/settings/gst.einvoiceEnabled' @{ value = $settingWas }
  "e-invoicing back to $settingWas"
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
