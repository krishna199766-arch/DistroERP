# Import / export & integrations (38): master import (dry run, create, update, errors), export round trip, opening stock
# check, sales order import, supplier invoice preview, Tally XML (every voucher balances), messages. Cleans up after itself.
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
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }

$tag = Get-Random -Minimum 1000 -Maximum 9999
$vanilla = (Get-Api '/masters/products?q=Vanilla').rows | Select-Object -First 1
$rack0 = $vanilla.rackNo
$newCode = "IMP$tag"
$madeProduct = $null; $madeCustomer = $null; $madeSupplier = $null

Check 'product import dry run: create, update and a bad row reported; nothing written' {
  $rows = @(
    @{ code = $newCode; name = "Imported Kulfi $tag"; category = "Import Cat $tag"; manufacturer = "Import Mfr $tag"; hsnCode = '21050000'; gstPct = '18'; uom = 'NOS'; mrp = '30'; saleRate = '24'; costRate = '15'; rackNo = 'A1' },
    @{ code = $vanilla.code; name = $vanilla.name; rackNo = 'R9' },
    @{ code = "BAD$tag"; name = 'Bad GST'; gstPct = '7' }
  )
  $r = Send Post '/io/import/products' @{ rows = $rows; dryRun = $true }
  Assert ($r.summary.creates -eq 1 -and $r.summary.updates -eq 1 -and $r.summary.errors -eq 1) "summary $($r.summary | ConvertTo-Json -Compress)"
  Assert (-not ((Get-Api "/masters/products?q=$newCode").rows)) 'dry run wrote'
  "create 1, update 1, error: $((($r.results | Where-Object action -eq 'ERROR').errors) -join '; ')"
}
Check 'import with errors writes nothing; without the bad row it creates and updates (new category / manufacturer made)' {
  $bad = Send Post '/io/import/products' @{ rows = @(@{ code = "BAD$tag"; name = 'Bad GST'; gstPct = '7' }); dryRun = $false }
  Assert (-not $bad.imported) 'imported with errors'
  $r = Send Post '/io/import/products' @{ dryRun = $false; rows = @(
    @{ code = $newCode; name = "Imported Kulfi $tag"; category = "Import Cat $tag"; manufacturer = "Import Mfr $tag"; hsnCode = '21050000'; gstPct = '18'; uom = 'NOS'; mrp = '30'; saleRate = '24'; costRate = '15'; rackNo = 'A1' },
    @{ code = $vanilla.code; name = $vanilla.name; rackNo = 'R9' }) }
  Assert ($r.imported -and $r.summary.errors -eq 0) ($r.results | ConvertTo-Json -Compress)
  $script:madeProduct = (Get-Api "/masters/products?q=$newCode").rows | Select-Object -First 1
  Assert ($madeProduct.category.name -eq "Import Cat $tag" -and [double]$madeProduct.saleRate -eq 24) 'product fields'
  Assert ((Get-Api "/masters/products/$($vanilla.id)").rackNo -eq 'R9') 'update'
  "$($madeProduct.code) created in $($madeProduct.category.name) / $($madeProduct.manufacturer.name); $($vanilla.code) rack → R9"
}
Check 'customer import: state from GSTIN, mobile cleaned, wrong values reported' {
  $rows = @(
    @{ name = "Imported Mart $tag"; gstin = '33AABCU9603R1ZM'; mobile = '+91 98400 12345'; city = 'Chennai'; pincode = '600001'; address1 = '1 Main Rd'; creditLimit = '10000'; area = "Import Area $tag" },
    @{ name = "Bad Mart $tag"; stateCode = '33'; pincode = '12'; mobile = '12345' }
  )
  $d = Send Post '/io/import/customers' @{ rows = $rows; dryRun = $true }
  Assert ($d.summary.errors -eq 1) "errors $($d.summary.errors)"
  $r = Send Post '/io/import/customers' @{ rows = @($rows[0]); dryRun = $false }
  $script:madeCustomer = ((Get-Api "/masters/customers?q=Imported Mart $tag").rows | Select-Object -First 1)
  Assert ($madeCustomer.stateCode -eq '33' -and $madeCustomer.mobile -eq '9840012345' -and $madeCustomer.area.name -eq "Import Area $tag") "state $($madeCustomer.stateCode) mobile $($madeCustomer.mobile)"
  "$($madeCustomer.code) $($madeCustomer.name): state 33, mobile 9840012345; bad row: $((($d.results | Where-Object action -eq 'ERROR').errors) -join '; ')"
}
Check 'export products in the import layout (round trip)' {
  $x = Get-Api '/io/export/products'
  $row = $x.rows | Where-Object code -eq $newCode
  Assert ($row -and $row.gstPct -eq '18' -and $row.category -eq "Import Cat $tag") 'row'
  "$(@($x.rows).Count) products, $(@($x.columns).Count) columns"
}
Check 'opening stock import (check only): products matched by code / barcode / name' {
  $r = Send Post '/io/import/opening-stock' @{ dryRun = $true; rows = @(@{ product = $newCode; batchNo = 'OB1'; expiryDate = '12/27'; mrp = '30'; costRate = '15'; qty = '10' }, @{ product = 'NO SUCH THING'; costRate = '1'; qty = '1' }) }
  Assert ($r.summary.creates -eq 1 -and $r.summary.errors -eq 1 -and -not $r.imported) 'summary'
  "ok 1, error: $((($r.results | Where-Object action -eq 'ERROR').errors) -join '; ')"
}
Check 'sales order import: rows of one customer + reference make one order' {
  $rows = @(
    @{ customer = 'C00001'; reference = "PO-$tag"; product = $vanilla.code; qty = '5'; rate = '20' },
    @{ customer = 'Sri Ganesh Parlour'; reference = "PO-$tag"; product = $newCode; qty = '3' }
  )
  $d = Send Post '/io/import/sales-orders' @{ rows = $rows; dryRun = $true }
  Assert (@($d.orders).Count -eq 1 -and $d.orders[0].items -eq 2 -and $d.orders[0].value -eq 172) "orders $(@($d.orders).Count) value $($d.orders[0].value)"
  $r = Send Post '/io/import/sales-orders' @{ rows = $rows; dryRun = $false }
  Assert (@($r.made).Count -eq 1) 'not made'
  $o = (Get-Api "/sales-orders?q=PO-$tag") | Select-Object -First 1
  $null = Send Post "/sales-orders/$($o.id)/cancel" @{}
  "$($r.made[0]): 2 items ₹ 172 (5×20 + 3×24 at the product rate); cancelled again"
}
Check 'supplier invoice file maps to products and the supplier by GSTIN' {
  # A supplier with a GSTIN, made by supplier import (removed again at the end)
  $imp = Send Post '/io/import/suppliers' @{ dryRun = $false; rows = @(@{ name = "Imported Supplier $tag"; gstin = '33AAACI1195H1ZK'; city = 'Chennai'; pincode = '600002' }) }
  Assert $imp.imported ($imp.results | ConvertTo-Json -Compress)
  $script:madeSupplier = $sup = (Get-Api "/masters/suppliers?q=Imported Supplier $tag").rows | Select-Object -First 1
  $r = Send Post '/io/import/purchase-invoice' @{ rows = @(
    @{ invoiceNo = "SI-$tag"; invoiceDate = '04-12-2026'; supplierGstin = $sup.gstin; product = $newCode; hsnCode = '21050000'; batchNo = "b$tag"; expiryDate = '31/12/2027'; qty = '12'; freeQty = '1'; rate = '15'; mrp = '30' },
    @{ product = 'UNKNOWN ITEM'; batchNo = 'x'; qty = '1'; rate = '1' }) }
  Assert ($r.supplier.id -eq $sup.id -and @($r.lines).Count -eq 1 -and $r.lines[0].batchNo -eq "B$tag" -and $r.lines[0].expiryDate -eq '2027-12-31') ($r | ConvertTo-Json -Compress -Depth 4)
  "supplier $($r.supplier.name) (by GSTIN $($sup.gstin)), invoice $($r.invoiceNo) $($r.invoiceDate); 1 line ready, 1 not found"
}
Check 'Tally XML: ledgers and vouchers, each voucher balances' {
  $resp = Invoke-WebRequest "$base/io/tally?what=all" -Headers $h -UseBasicParsing
  [xml]$x = $resp.Content
  $vs = $x.ENVELOPE.BODY.IMPORTDATA.REQUESTDATA.TALLYMESSAGE | Where-Object { $_.VOUCHER }
  $ls = $x.ENVELOPE.BODY.IMPORTDATA.REQUESTDATA.TALLYMESSAGE | Where-Object { $_.LEDGER }
  $bad = $vs | Where-Object { [math]::Abs(($_.VOUCHER.'ALLLEDGERENTRIES.LIST' | ForEach-Object { [double]$_.AMOUNT } | Measure-Object -Sum).Sum) -gt 0.005 }
  Assert (@($vs).Count -gt 0 -and @($ls).Count -gt 0 -and -not $bad) "$(@($bad).Count) unbalanced"
  $types = ($vs | ForEach-Object { $_.VOUCHER.VCHTYPE } | Group-Object | ForEach-Object { "$($_.Name) $($_.Count)" }) -join ', '
  "$(@($ls).Count) ledgers, $(@($vs).Count) vouchers ($types), all balanced; $([math]::Round($resp.Content.Length / 1024)) KB"
}
Check 'messages: invoice, receipt and reminder text with WhatsApp / e-mail links' {
  $sale = (Get-Api '/sales') | Where-Object status -eq 'SAVED' | Select-Object -First 1
  $s = Get-Api "/io/share/SALE/$($sale.id)"
  Assert ($s.text -like "*$($sale.docNo)*" -and $s.whatsappUrl -like 'https://wa.me/*') 'sale message'
  $g = (Get-Api '/sales/customers') | Where-Object code -eq 'C00001'
  $rem = Get-Api "/io/share/REMINDER/$($g.id)"
  Assert ($rem.text -like '*overdue*' -or $rem.text -like '*due*') 'reminder'
  "invoice: '$($s.text)' | reminder: '$($rem.text.Substring(0, [math]::Min(90, $rem.text.Length)))…'"
}
Check 'cleanup: imported product and customer removed, rack restored' {
  $null = Invoke-RestMethod "$base/masters/products/$($vanilla.id)" -Method Put -Headers $h -ContentType 'application/json' -Body (@{ rackNo = $rack0 } | ConvertTo-Json)
  # The imported product is on a (cancelled) order line, so it is made inactive rather than deleted.
  if ($madeProduct) { $null = Invoke-RestMethod "$base/masters/products/$($madeProduct.id)" -Method Put -Headers $h -ContentType 'application/json' -Body (@{ isActive = $false } | ConvertTo-Json) }
  if ($madeSupplier) { $null = Invoke-RestMethod "$base/masters/suppliers/$($madeSupplier.id)" -Method Delete -Headers $h }
  if ($madeCustomer) { $null = Invoke-RestMethod "$base/masters/customers/$($madeCustomer.id)" -Method Delete -Headers $h }
  'done'
}

$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
