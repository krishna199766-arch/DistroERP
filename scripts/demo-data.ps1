# Sample data for every module, so each workflow can be seen in the app (see docs/Demo-Walkthrough.md).
# Everything goes through the API, so stock, accounts and every business rule apply exactly as from the screens.
# Run once on the demo company (it stops if the sample data is already there):  .\scripts\demo-data.ps1
$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3000/api'
$pw = ((Get-Content (Join-Path $PSScriptRoot '..\apps\api\.env') | Where-Object { $_ -match '^SEED_ADMIN_PASSWORD=' }) -replace '^SEED_ADMIN_PASSWORD=', '').Trim('"')
function Login($code) {
  $c = (Invoke-RestMethod "$base/auth/companies") | Where-Object code -eq $code
  if (-not $c) { return $null }
  @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username = 'admin'; password = $pw; companyId = $c.id; fyId = $c.years[0].id } | ConvertTo-Json)).token }
}
$h = Login 'DEMO'
function Get-Api($path, $hh = $h) { Invoke-RestMethod "$base$path" -Headers $hh }
function Send($method, $path, $body, $hh = $h) { Invoke-RestMethod "$base$path" -Method $method -Headers $hh -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) }
$log = [System.Collections.Generic.List[object]]::new()
function Step($area, [scriptblock]$fn) {
  try { $r = & $fn; $log.Add([pscustomobject]@{ Area = $area; Result = 'OK'; Made = "$r" }) }
  catch { $m = $_.ErrorDetails.Message; if ($m) { try { $m = (($m | ConvertFrom-Json).message) -join '; ' } catch {} } else { $m = $_.Exception.Message }; $log.Add([pscustomobject]@{ Area = $area; Result = 'FAILED'; Made = $m }) }
}
function D($days) { (Get-Date).AddDays($days).ToString('yyyy-MM-dd') }
function Batches($productId, $hh = $h) { Get-Api "/sales/batches?productId=$productId" $hh }
function BatchOf($productId, $batchNo, $hh = $h) { (Batches $productId $hh) | Where-Object batchNo -eq $batchNo | Select-Object -First 1 }

if ((Get-Api '/masters/customers?q=Annapoorna').rows) { Write-Host 'Sample data is already loaded (customer "Annapoorna Stores" exists). Nothing done.'; return }

# ───────────── 1. Masters ─────────────
$gst5 = (Get-Api '/masters/taxCodes/lookup') | Where-Object label -eq 'GST 5%'
$gst18 = (Get-Api '/masters/taxCodes/lookup') | Where-Object label -eq 'GST 18%'
$gst12 = (Get-Api '/masters/taxCodes/lookup') | Where-Object label -eq 'GST 12%'
$A = @{}; $R = @{}; $C = @{}; $S = @{}; $P = @{}
Step 'Areas & reps' {
  # (PowerShell names are not case-sensitive: loop variables must not reuse the names of the tables $A / $R / $C / $S / $P.)
  foreach ($beat in 'Anna Nagar', 'Adyar', 'Velachery') { $A[$beat] = Send Post '/masters/areas' @{ name = $beat; type = 'SALES_BEAT'; city = 'Chennai'; isActive = $true } }
  $R['Kumar'] = Send Post '/masters/reps' @{ code = 'RKUMAR'; name = 'Kumar S'; mobile = '9840011111'; monthlyTarget = 300000; commissionPct = 1; isActive = $true }
  $R['Priya'] = Send Post '/masters/reps' @{ code = 'RPRIYA'; name = 'Priya M'; mobile = '9840022222'; monthlyTarget = 250000; commissionPct = 1; isActive = $true }
  '3 beats (Anna Nagar, Adyar, Velachery), reps Kumar S and Priya M'
}
Step 'Categories & manufacturers' {
  $script:catIce = (Get-Api '/masters/productCategories').rows | Where-Object name -eq 'Frozen desserts' | Select-Object -First 1
  $script:catDairy = Send Post '/masters/productCategories' @{ name = 'Dairy' }
  $script:catRaw = Send Post '/masters/productCategories' @{ name = 'Raw & packing material' }
  $script:mfrA = (Get-Api '/masters/manufacturers').rows | Where-Object code -eq 'M00001' | Select-Object -First 1
  $script:mfrB = Send Post '/masters/manufacturers' @{ code = 'MDAIRY'; name = 'Aavin-style Dairy Co-op'; creditDays = 15 }
  'categories Dairy, Raw & packing; manufacturer Aavin-style Dairy Co-op'
}
Step 'Products' {
  $defs = @(
    @{ k = 'Butterscotch'; code = 'P10001'; name = 'Butterscotch Tub 500 ml'; tax = $gst18; cat = $catIce; mfr = $mfrA; hsn = '21050000'; uom = 'NOS'; mrp = 180; sale = 140; rack = 'A2'; reorder = 20; maxDisc = 5 },
    @{ k = 'Strawberry'; code = 'P10002'; name = 'Strawberry Cone 110 ml'; tax = $gst18; cat = $catIce; mfr = $mfrA; hsn = '21050000'; uom = 'NOS'; mrp = 40; sale = 31; rack = 'A3'; reorder = 50 },
    @{ k = 'Milk'; code = 'P10003'; name = 'Toned Milk 500 ml'; tax = $gst5; cat = $catDairy; mfr = $mfrB; hsn = '04012000'; uom = 'NOS'; mrp = 28; sale = 25; rack = 'C1'; reorder = 100 },
    @{ k = 'Curd'; code = 'P10004'; name = 'Curd Cup 400 g'; tax = $gst5; cat = $catDairy; mfr = $mfrB; hsn = '04039010'; uom = 'NOS'; mrp = 40; sale = 34; rack = 'C2'; reorder = 60 },
    @{ k = 'Ghee'; code = 'P10005'; name = 'Ghee 1 L Tin'; tax = $gst12; cat = $catDairy; mfr = $mfrB; hsn = '04059020'; uom = 'NOS'; mrp = 690; sale = 610; rack = 'C3'; reorder = 10 },
    @{ k = 'PartyPack'; code = 'P10006'; name = 'Kulfi Party Pack (12 pcs)'; tax = $gst18; cat = $catIce; mfr = $mfrA; hsn = '21050000'; uom = 'BOX'; mrp = 300; sale = 240; rack = 'A4'; reorder = 5 },
    @{ k = 'Carton'; code = 'P10007'; name = 'Party Pack Carton (packing)'; tax = $gst18; cat = $catRaw; mfr = $mfrA; hsn = '48191010'; uom = 'NOS'; mrp = 10; sale = 8; rack = 'R1'; reorder = 50; noSale = $true }
  )
  foreach ($d in $defs) {
    $body = @{ code = $d.code; name = $d.name; taxCodeId = $d.tax.id; categoryId = $d.cat.id; manufacturerId = $d.mfr.id; hsnCode = $d.hsn; uom = $d.uom; mrp = $d.mrp; saleRate = $d.sale; rackNo = $d.rack; reorderLevel = $d.reorder; shelfLifeDays = 180; isActive = $true; allowSale = -not $d.noSale; maxDiscountPct = ($d.maxDisc ?? 0) }
    $P[$d.k] = Send Post '/masters/products' $body
  }
  $all = Get-Api '/sales/products'
  $P['Vanilla'] = $all | Where-Object name -like 'Vanilla*'; $P['Mango'] = $all | Where-Object name -like 'Mango*' | Select-Object -First 1
  $P['Choco'] = $all | Where-Object name -like 'Chocolate*' | Select-Object -First 1; $P['Paneer'] = $all | Where-Object name -like 'Paneer*' | Select-Object -First 1
  "$($defs.Count) new products (ice cream, dairy, a party pack made in-house and its carton)"
}
Step 'Customers' {
  $debt = @(
    @{ k = 'Annapoorna'; name = 'Annapoorna Stores'; city = 'Chennai'; area = 'Anna Nagar'; rep = 'Kumar'; gstin = '33AAKFA1234B1Z5'; pin = '600040'; mobile = '9841000001'; limit = 50000; days = 15; addr = '12, 2nd Avenue, Anna Nagar' },
    @{ k = 'Saravana'; name = 'Saravana Super Market'; city = 'Chennai'; area = 'Adyar'; rep = 'Priya'; gstin = '33AAECS5678C1Z2'; pin = '600020'; mobile = '9841000002'; limit = 100000; days = 21; addr = '45, LB Road, Adyar' },
    @{ k = 'Lakshmi'; name = 'Lakshmi Bakery'; city = 'Chennai'; area = 'Velachery'; rep = 'Priya'; gstin = $null; pin = '600042'; mobile = '9841000003'; limit = 20000; days = 7; addr = '8, Taramani Link Rd, Velachery' },
    @{ k = 'Hotel'; name = 'Hotel Sangeetha Residency'; city = 'Chennai'; area = 'Anna Nagar'; rep = 'Kumar'; gstin = '33AAFCH9012D1Z8'; pin = '600102'; mobile = '9841000004'; limit = 150000; days = 30; addr = '3rd Main Road, Anna Nagar West' },
    @{ k = 'Tight'; name = 'New Moon Cool Bar'; city = 'Chennai'; area = 'Velachery'; rep = 'Kumar'; gstin = $null; pin = '600042'; mobile = '9841000005'; limit = 2000; days = 7; addr = '1, Bypass Rd, Velachery' },
    @{ k = 'Blr'; name = 'Bengaluru Fresh Mart'; city = 'Bengaluru'; area = $null; rep = 'Priya'; gstin = '29AABCB3456E1Z1'; pin = '560038'; mobile = '9845000006'; limit = 200000; days = 30; addr = '100 Feet Rd, Indiranagar' }
  )
  foreach ($d in $debt) {
    $body = @{ name = $d.name; address1 = $d.addr; city = $d.city; pincode = $d.pin; mobile = $d.mobile; creditLimit = $d.limit; creditDays = $d.days; repId = $R[$d.rep].id; billType = 'CREDIT'; allowBilling = $true; allowReturns = $true; smsConsent = $true; isActive = $true }
    if ($d.gstin) { $body.gstin = $d.gstin; $body.gstRegType = 'REGULAR'; $body.stateCode = $d.gstin.Substring(0, 2) } else { $body.stateCode = '33'; $body.gstRegType = 'UNREGISTERED' }
    if ($d.area) { $body.areaId = $A[$d.area].id }
    $C[$d.k] = Send Post '/masters/customers' $body
  }
  $C['Ganesh'] = (Get-Api '/sales/customers') | Where-Object code -eq 'C00001'
  "$($debt.Count) customers: retail, supermarket, bakery, hotel, a tight-credit cool bar, and an out-of-state B2B (Bengaluru)"
}
Step 'Suppliers' {
  $S['Sunrise'] = (Get-Api '/purchases/suppliers') | Where-Object name -eq 'Sunrise Foods Pvt Ltd'
  $S['Dairy'] = Send Post '/masters/suppliers' @{ name = 'Aavin-style Dairy Co-op'; gstin = '33AAAAD7788F1Z3'; gstRegType = 'REGULAR'; stateCode = '33'; city = 'Chennai'; pincode = '600035'; mobile = '9841000010'; creditDays = 15; billType = 'CREDIT'; isActive = $true }
  $S['Pack'] = Send Post '/masters/suppliers' @{ name = 'Chennai Packaging Works'; gstin = '33AABCC4455G1Z9'; gstRegType = 'REGULAR'; stateCode = '33'; city = 'Chennai'; pincode = '600058'; creditDays = 30; billType = 'CREDIT'; isActive = $true }
  'Aavin-style Dairy Co-op, Chennai Packaging Works'
}
Step 'Pricing: special rate, scheme, price level' {
  $null = Send Post '/masters/customerRates' @{ customerId = $C['Hotel'].id; productId = $P['Butterscotch'].id; rate = 128; validFrom = (D -30); validTo = (D 90); isActive = $true; remarks = 'Hotel contract rate' }
  $null = Send Post '/masters/schemes' @{ name = 'Strawberry Cone 10 + 1'; type = 'FREE_QTY'; buyQty = 10; freeQty = 1; productId = $P['Strawberry'].id; validFrom = (D -30); validTo = (D 60); isActive = $true }
  $lvl = (Get-Api '/masters/priceLevels').rows | Where-Object { $_.name -like '*holesale*' } | Select-Object -First 1
  if ($lvl) { $null = Send Put "/masters/customers/$($C['Saravana'].id)" @{ priceLevelId = $lvl.id } }
  "Hotel: Butterscotch at ₹128; scheme Strawberry 10+1; Saravana on $($lvl.name) price level"
}

# ───────────── 2. Stock in: purchases (one through a purchase order) ─────────────
function Buy($sup, $inv, $date, $lines) {
  # The supplier's invoice total is what the purchase works out to (GST, rounding), as on a real bill.
  $tax = @{}; foreach ($t in (Get-Api '/masters/taxCodes').rows) { $tax[$t.id] = [double]$t.igst }
  $net = 0; foreach ($l in $lines) { $p = (Get-Api "/masters/products/$($l.productId)"); $taxable = $l.qty * $l.rate * (1 - ($l.discPct ?? 0) / 100); $net += $taxable * (1 + $tax[$p.taxCodeId] / 100) }
  Send Post '/purchases' @{ docDate = $date; supplierId = $sup.id; supplierInvoiceNo = $inv; supplierInvoiceDate = $date; invoiceAmount = [math]::Round($net, 0, [MidpointRounding]::AwayFromZero); billType = 'CREDIT'; lines = $lines }
}
$po = $null
Step 'Purchase order → part received' {
  $script:po = Send Post '/purchase-orders' @{ docDate = (D -14); supplierId = $S['Sunrise'].id; deliveryDate = (D -10); reference = 'Weekly indent'; lines = @(@{ productId = $P['Butterscotch'].id; qty = 200; rate = 105 }, @{ productId = $P['Strawberry'].id; qty = 400; rate = 22 }, @{ productId = $P['PartyPack'].id; qty = 10; rate = 190 }) }
  $o = Get-Api "/purchase-orders/$($po.id)"
  $bl = $o.lines | Where-Object productId -eq $P['Butterscotch'].id; $sl = $o.lines | Where-Object productId -eq $P['Strawberry'].id
  $p = Buy $S['Sunrise'] 'SF-2611' (D -12) @(
    @{ productId = $P['Butterscotch'].id; batchNo = 'BT2611'; expiryDate = (D 170); qty = 160; rate = 105; mrp = 180; saleRate = 140; poLineId = $bl.id },
    @{ productId = $P['Strawberry'].id; batchNo = 'ST2611'; expiryDate = (D 120); qty = 400; freeQty = 0; rate = 22; mrp = 40; saleRate = 31; poLineId = $sl.id })
  "$($po.docNo) (Butterscotch 200, Strawberry 400, Party pack 10) → $($p.docNo): 160 + 400 received, rest pending"
}
Step 'Purchases (dairy, more ice cream, packing, a near-expiry lot)' {
  $p1 = Buy $S['Dairy'] 'AD-7781' (D -11) @(
    @{ productId = $P['Milk'].id; batchNo = 'MK1125'; expiryDate = (D 4); qty = 300; rate = 21; mrp = 28; saleRate = 25 },
    @{ productId = $P['Curd'].id; batchNo = 'CD1125'; expiryDate = (D 12); qty = 200; rate = 28; mrp = 40; saleRate = 34 },
    @{ productId = $P['Ghee'].id; batchNo = 'GH1125'; expiryDate = (D 300); qty = 40; rate = 540; mrp = 690; saleRate = 610 })
  $p2 = Buy $S['Sunrise'] 'SF-2615' (D -9) @(
    @{ productId = $P['Vanilla'].id; batchNo = 'VC2615'; expiryDate = (D 200); qty = 400; rate = 18; mrp = 30; saleRate = 24 },
    @{ productId = $P['Mango'].id; batchNo = 'MK2615'; expiryDate = (D 200); qty = 400; rate = 12; mrp = 20; saleRate = 16 },
    @{ productId = $P['Choco'].id; batchNo = 'CC2615'; expiryDate = (D 150); qty = 200; rate = 30; mrp = 50; saleRate = 40 },
    @{ productId = $P['Strawberry'].id; batchNo = 'ST2601'; expiryDate = (D 10); qty = 60; rate = 20; mrp = 40; saleRate = 31 })
  $p3 = Buy $S['Pack'] 'CPW-310' (D -9) @(@{ productId = $P['Carton'].id; batchNo = 'CTN310'; expiryDate = (D 700); qty = 200; rate = 6; mrp = 10; saleRate = 8 })
  "$($p1.docNo) dairy (milk expiring in 4 days), $($p2.docNo) ice cream (a Strawberry lot expiring in 10 days), $($p3.docNo) cartons"
}

# ───────────── 3. Sales: quotation → order → challan / bills ─────────────
$bills = @{}
function Sell($k, $cust, $date, $lines, $type = 'CREDIT') {
  $b = Send Post '/sales' @{ docDate = $date; customerId = $cust.id; billType = $type; acceptCreditWarning = $true; lines = $lines }
  $bills[$k] = $b; $b
}
function L($prodKey, $batchNo, $qty, $rate, $extra = @{}) { $x = @{ productId = $P[$prodKey].id; batchId = (BatchOf $P[$prodKey].id $batchNo).batchId; qty = $qty; rate = $rate }; foreach ($e in $extra.Keys) { $x[$e] = $extra[$e] }; $x }
$order = $null
Step 'Quotation → sales order' {
  $q = Send Post '/sales-orders' @{ kind = 'QUOTE'; docDate = (D -8); customerId = $C['Hotel'].id; validUntil = (D 7); reference = 'Wedding season enquiry'; lines = @(@{ productId = $P['Butterscotch'].id; qty = 30; rate = 128 }, @{ productId = $P['Vanilla'].id; qty = 100; rate = 22 }) }
  $script:order = Send Post "/sales-orders/$($q.id)/convert" @{ docDate = (D -7) }
  $q2 = Send Post '/sales-orders' @{ kind = 'QUOTE'; docDate = (D -2); customerId = $C['Saravana'].id; validUntil = (D 12); reference = 'New year stock'; lines = @(@{ productId = $P['Ghee'].id; qty = 10; rate = 600 }) }
  "quotation → order $($order.docNo) for Hotel Sangeetha; open quotation $($q2.docNo) for Saravana"
}
Step 'Order delivered on a challan, part billed' {
  $o = Get-Api "/sales-orders/$($order.id)"
  $bl = $o.lines | Where-Object productId -eq $P['Butterscotch'].id; $vl = $o.lines | Where-Object productId -eq $P['Vanilla'].id
  $script:dc1 = Send Post '/delivery-challans' @{ docDate = (D -6); customerId = $C['Hotel'].id; orderId = $order.id; vehicleNo = 'TN09BX4521'; lines = @(@{ productId = $P['Butterscotch'].id; batchId = (BatchOf $P['Butterscotch'].id 'BT2611').batchId; qty = 20; rate = 128; orderLineId = $bl.id }, @{ productId = $P['Vanilla'].id; batchId = (BatchOf $P['Vanilla'].id 'VC2615').batchId; qty = 60; rate = 22; orderLineId = $vl.id }) }
  $tb = Get-Api "/delivery-challans/to-bill?ids=$($dc1.id)"
  $first = @($tb.lines | Where-Object productId -eq $P['Butterscotch'].id | ForEach-Object { @{ productId = $_.productId; batchId = $_.batchId; qty = $_.qty; rate = $_.rate; dcLineId = $_.dcLineId; orderLineId = $_.orderLineId } })
  $b = Sell 'hotelDc' $C['Hotel'] (D -5) $first
  $script:dc2 = Send Post '/delivery-challans' @{ docDate = (D -1); customerId = $C['Saravana'].id; vehicleNo = 'TN09BX4521'; remarks = 'Goods sent ahead of the invoice'; lines = @(@{ productId = $P['Curd'].id; batchId = (BatchOf $P['Curd'].id 'CD1125').batchId; qty = 40; rate = 34 }) }
  "$($dc1.docNo) to Hotel (order $($order.docNo)) → $($b.docNo) bills the Butterscotch, Vanilla still unbilled; $($dc2.docNo) to Saravana not billed yet"
}
Step 'Sales bills (cash, credit, scheme, special rate, IGST)' {
  $null = Sell 'anna1' $C['Annapoorna'] (D -10) @((L 'Milk' 'MK1125' 60 25), (L 'Curd' 'CD1125' 30 34), (L 'Vanilla' 'VC2615' 40 24))
  $null = Sell 'anna2' $C['Annapoorna'] (D -4) @((L 'Strawberry' 'ST2611' 20 31 @{ freeQty = 2 }), (L 'Choco' 'CC2615' 24 40))
  $null = Sell 'sar1' $C['Saravana'] (D -9) @((L 'Ghee' 'GH1125' 12 610), (L 'Butterscotch' 'BT2611' 24 140), (L 'Milk' 'MK1125' 100 25))
  $null = Sell 'sar2' $C['Saravana'] (D -3) @((L 'Mango' 'MK2615' 120 16), (L 'Strawberry' 'ST2611' 50 31 @{ freeQty = 5 }))
  $null = Sell 'lak1' $C['Lakshmi'] (D -6) @((L 'Milk' 'MK1125' 40 25), (L 'Curd' 'CD1125' 20 34)) 'CASH'
  $null = Sell 'lak2' $C['Lakshmi'] (D -2) @((L 'Ghee' 'GH1125' 2 610), (L 'Milk' 'MK1125' 30 25))
  $null = Sell 'hotel2' $C['Hotel'] (D -2) @((L 'Butterscotch' 'BT2611' 10 128), (L 'Choco' 'CC2615' 50 40))
  $null = Sell 'blr1' $C['Blr'] (D -1) @((L 'Ghee' 'GH1125' 20 600), (L 'Butterscotch' 'BT2611' 40 140), (L 'Vanilla' 'VC2615' 150 22))
  $null = Sell 'ganesh1' $C['Ganesh'] (D 0) @((L 'Vanilla' 'VC2615' 20 24), (L 'Mango' 'MK2615' 30 16))
  $null = Sell 'cool1' $C['Tight'] (D -1) @((L 'Strawberry' 'ST2601' 10 31), (L 'Choco' 'CC2615' 10 40))
  "$($bills.Count) bills: cash bill (Lakshmi), scheme free goods, contract rate (Hotel), inter-state IGST (Bengaluru, ₹ $($bills['blr1'].netAmount))"
}

# ───────────── 4. Money: receipts, cheques, payments, expenses ─────────────
$bank = (Get-Api '/vouchers/accounts') | Where-Object type -eq 'BANK' | Select-Object -First 1
$cash = (Get-Api '/vouchers/accounts') | Where-Object type -eq 'CASH' | Select-Object -First 1
function Rec($cust, $date, $amount, $mode, $billKey, $extra = @{}) {
  $b = @{ docDate = $date; partyId = $cust.id; accountId = $(if ($mode -eq 'CASH') { $cash.id } else { $bank.id }); mode = $mode; amount = $amount; allocations = @() }
  if ($billKey) { $b.allocations = @(@{ billType = 'SALE'; billId = $bills[$billKey].id; amount = [math]::Min($amount, [double]$bills[$billKey].netAmount) }) }
  foreach ($e in $extra.Keys) { $b[$e] = $extra[$e] }
  Send Post '/vouchers?type=RECEIPT' $b
}
$recs = @{}
Step 'Receipts: cash, UPI, cheques (cleared, due, post-dated, bounced)' {
  $recs.cash = Rec $C['Annapoorna'] (D -7) ([double]$bills['anna1'].netAmount) 'CASH' 'anna1'
  $recs.upi = Rec $C['Saravana'] (D -5) 10000 'UPI' 'sar1' @{ reference = 'UPI-SAR-1205' }
  $recs.cleared = Rec $C['Hotel'] (D -4) ([double]$bills['hotelDc'].netAmount) 'CHEQUE' 'hotelDc' @{ chequeNo = '456711'; chequeDate = (D -4); bankName = 'Indian Bank' }
  $recs.due = Rec $C['Saravana'] (D -1) 3000 'CHEQUE' 'sar2' @{ chequeNo = '220034'; chequeDate = (D -1); bankName = 'HDFC Bank' }
  $recs.pdc = Rec $C['Blr'] (D 0) ([double]$bills['blr1'].netAmount) 'CHEQUE' 'blr1' @{ chequeNo = '889120'; chequeDate = (D 15); bankName = 'Canara Bank' }
  $recs.bounce = Rec $C['Lakshmi'] (D -3) ([double]$bills['lak2'].netAmount) 'CHEQUE' 'lak2' @{ chequeNo = '100551'; chequeDate = (D -3); bankName = 'SBI' }
  $null = Send Post "/banking/brs/$($bank.id)/dates" @{ items = @(@{ sourceType = 'RECEIPT'; sourceId = $recs.cleared.id; bankDate = (D -3) }, @{ sourceType = 'RECEIPT'; sourceId = $recs.upi.id; bankDate = (D -5) }) }
  $null = Send Post "/banking/cheques/$($recs.bounce.id)/bounce" @{ date = (D -1); reason = 'Funds insufficient' }
  "cash $($recs.cash.docNo); UPI and Hotel cheque cleared in the bank; Saravana cheque due; Bengaluru PDC dated $(D 15); Lakshmi cheque bounced"
}
Step 'Payments and expenses' {
  $o = Get-Api "/vouchers/open-bills?type=PAYMENT&partyId=$($S['Dairy'].id)"
  $bill = $o.bills | Select-Object -First 1
  $pay = Send Post '/vouchers?type=PAYMENT' @{ docDate = (D -2); partyId = $S['Dairy'].id; accountId = $bank.id; mode = 'BANK'; reference = 'NEFT-AD-7781'; amount = [math]::Round([double]$bill.balance, 2); allocations = @(@{ billType = $bill.billType; billId = $bill.billId; amount = [math]::Round([double]$bill.balance, 2) }) }
  $ledgers = Get-Api '/books/ledgers'
  $id = { param($n) ($ledgers | Where-Object name -eq $n | Select-Object -First 1).id }
  $e1 = Send Post '/journals?type=EXPENSE' @{ docDate = (D -5); accountId = $bank.id; mode = 'UPI'; reference = 'UPI-RENT-DEC'; narration = 'Godown rent, December'; lines = @(@{ ledgerId = (& $id 'Rent'); amount = 15000; gstPct = 18 }) }
  $elec = & $id 'Electricity'; if (-not $elec) { $elec = & $id 'Power & Fuel' }
  $e2 = if ($elec) { Send Post '/journals?type=EXPENSE' @{ docDate = (D -3); accountId = $cash.id; mode = 'CASH'; narration = 'Cold room electricity'; lines = @(@{ ledgerId = $elec; amount = 4200; gstPct = 0 }) } } else { $null }
  "payment $($pay.docNo) clears the dairy bill; expenses: rent ₹15,000 + GST$(if ($e2) { ', electricity ₹4,200' })"
}

# ───────────── 5. Returns, godowns, expiry & damage, stock audit ─────────────
Step 'Returns (saleable, damaged) and a purchase return' {
  $sale = Get-Api "/sales/$($bills['sar2'].id)"
  $ml = $sale.lines | Where-Object productId -eq $P['Mango'].id
  $r1 = Send Post '/returns?kind=SALES' @{ docDate = (D -1); partyId = $C['Saravana'].id; refBillId = $sale.id; lines = @(@{ refLineId = $ml.id; productId = $ml.productId; batchId = $ml.batchId; qty = 10; condition = 'SALEABLE' }) }
  $annaBill = Get-Api "/sales/$($bills['anna2'].id)"
  $cl = $annaBill.lines | Where-Object productId -eq $P['Choco'].id
  $r2 = Send Post '/returns?kind=SALES' @{ docDate = (D 0); partyId = $C['Annapoorna'].id; refBillId = $annaBill.id; lines = @(@{ refLineId = $cl.id; productId = $cl.productId; batchId = $cl.batchId; qty = 4; condition = 'DAMAGED' }) }
  $pb = (Get-Api "/returns/bills?kind=PURCHASE&partyId=$($S['Dairy'].id)") | Select-Object -First 1
  $cdl = $pb.lines | Where-Object productId -eq $P['Curd'].id
  $r3 = Send Post '/returns?kind=PURCHASE' @{ docDate = (D -2); partyId = $S['Dairy'].id; refBillId = $pb.id; lines = @(@{ refLineId = $cdl.lineId; productId = $cdl.productId; batchId = $cdl.batchId; qty = 10 }) }
  "$($r1.docNo) 10 Mango back to stock; $($r2.docNo) 4 Chocolate cones damaged → damage godown; $($r3.docNo) 10 curd back to the dairy"
}
Step 'Branch godown and a transfer' {
  $script:branch = Send Post '/masters/godowns' @{ code = 'ADYAR'; name = 'Adyar branch godown'; kind = 'NORMAL'; isSaleable = $true; isActive = $true; address = 'Adyar, Chennai' }
  $main = (Get-Api '/stock/godowns') | Where-Object isDefault
  $t = Send Post '/stock-transfers' @{ docDate = (D -4); fromGodownId = $main.id; toGodownId = $branch.id; reason = 'Stock for the Adyar beat'; lines = @(@{ productId = $P['Vanilla'].id; batchId = (BatchOf $P['Vanilla'].id 'VC2615').batchId; qty = 30 }, @{ productId = $P['Butterscotch'].id; batchId = (BatchOf $P['Butterscotch'].id 'BT2611').batchId; qty = 4 }) }
  "godown Adyar branch; $($t.docNo) moved 30 Vanilla + 4 Butterscotch there"
}
Step 'Expiry: near-expiry milk moved to the damage godown, then written off' {
  $main = (Get-Api '/stock/godowns') | Where-Object isDefault; $damage = (Get-Api '/stock/godowns') | Where-Object kind -eq 'DAMAGE' | Select-Object -First 1
  $b = BatchOf $P['Milk'].id 'MK1125'
  $t = Send Post '/stock-transfers' @{ docDate = (D 0); fromGodownId = $main.id; toGodownId = $damage.id; reason = 'Expires in 4 days, not sold'; lines = @(@{ productId = $P['Milk'].id; batchId = $b.batchId; qty = 20 }) }
  $w = Send Post '/stock-counts' @{ kind = 'WRITE_OFF'; docDate = (D 0); reason = 'Milk past use, destroyed'; lines = @(@{ productId = $P['Milk'].id; batchId = $b.batchId; qty = 12 }) }
  $null = Send Post "/stock-counts/$($w.id)/post" @{}
  "$($t.docNo) 20 milk → damage godown; write-off $($w.docNo) destroys 12 (8 left there to claim)"
}
Step 'Stock audit: a posted count with a shortage, an adjustment, and a count still in draft' {
  $main = (Get-Api '/stock/godowns') | Where-Object isDefault
  $bg = BatchOf $P['Ghee'].id 'GH1125'
  $c1 = Send Post '/stock-counts' @{ kind = 'COUNT'; docDate = (D -1); godownId = $main.id; reason = 'Monthly count: dairy rack'; lines = @(@{ productId = $P['Ghee'].id; batchId = $bg.batchId; countedQty = [double]$bg.qty - 1; note = 'One tin missing' }) }
  $null = Send Post "/stock-counts/$($c1.id)/post" @{}
  $ab = BatchOf $P['Strawberry'].id 'ST2611'
  $a = Send Post '/stock-counts' @{ kind = 'ADJUSTMENT'; docDate = (D -1); godownId = $main.id; reason = 'Breakage in the freezer'; lines = @(@{ productId = $P['Strawberry'].id; batchId = $ab.batchId; diffQty = -3 }) }
  $null = Send Post "/stock-counts/$($a.id)/post" @{}
  $sheet = Get-Api "/stock-counts/sheet?godownId=$($main.id)&categoryId=$($catIce.id)"
  $d = Send Post '/stock-counts' @{ kind = 'COUNT'; docDate = (D 0); godownId = $main.id; reason = 'Ice cream freezer count'; lines = @($sheet.lines | Select-Object -First 6 | ForEach-Object { @{ productId = $_.productId; batchId = $_.batchId; countedQty = $null } }) }
  "$($c1.docNo) posted (1 ghee short); $($a.docNo) breakage −3; $($d.docNo) left in draft for you to count"
}

# ───────────── 6. Dispatch ─────────────
Step 'Delivery trips: one out for delivery, one planned' {
  $t1 = Send Post '/dispatch' @{ docDate = (D -1); vehicleNo = 'TN09BX4521'; driverName = 'Murugan'; driverMobile = '9840033333'; deliveryBy = 'Ravi'; route = 'Adyar – Velachery'; items = @(@{ sourceType = 'SALE'; sourceId = $bills['sar2'].id }, @{ sourceType = 'SALE'; sourceId = $bills['cool1'].id }, @{ sourceType = 'DELIVERY_CHALLAN'; sourceId = $dc2.id }) }
  $t1 = Send Post "/dispatch/$($t1.id)/load" @{ items = @($t1.items | ForEach-Object { @{ id = $_.id; checked = $true; packages = 3 } }) }
  $t1 = Send Post "/dispatch/$($t1.id)/send" @{}
  $first = $t1.items | Select-Object -First 1
  $null = Send Post "/dispatch/$($t1.id)/deliver" @{ items = @(@{ id = $first.id; status = 'DELIVERED'; receivedBy = 'Store manager'; collected = 0 }) }
  $t2 = Send Post '/dispatch' @{ docDate = (D 0); vehicleNo = 'TN09CK7788'; driverName = 'Selvam'; deliveryBy = 'Kumar S'; route = 'Anna Nagar'; items = @(@{ sourceType = 'SALE'; sourceId = $bills['hotel2'].id }, @{ sourceType = 'SALE'; sourceId = $bills['ganesh1'].id }) }
  "$($t1.docNo) out for delivery (1 of 3 delivered — mark the rest and close it); $($t2.docNo) planned (print pick slip, check & load)"
}

# ───────────── 7. Production ─────────────
Step 'BOM and production runs' {
  $bom = Send Post '/production/boms' @{ code = 'BOM-PP12'; name = 'Kulfi Party Pack (12)'; productId = $P['PartyPack'].id; outputQty = 1; labourCost = 8; overheadCost = 4; qcRequired = $true; lines = @(@{ productId = $P['Mango'].id; qty = 12; scrapPct = 0 }, @{ productId = $P['Carton'].id; qty = 1; scrapPct = 2 }) }
  $r1 = Send Post '/production' @{ docDate = (D -3); bomId = $bom.id; plannedQty = 20; remarks = 'For the wedding orders' }
  $r1 = Send Post "/production/$($r1.id)/complete" @{ producedQty = 19; rejectedQty = 1; batchNo = 'PP1203'; expiryDate = (D 150); mrp = 300; saleRate = 240; qcNote = 'One pack seal broken' }
  $r2 = Send Post '/production' @{ docDate = (D 0); bomId = $bom.id; plannedQty = 15; remarks = 'Next batch' }
  "$($bom.code): 12 Mango kulfi + 1 carton per pack; $($r1.docNo) made 19 (1 rejected in QC) at ₹ $($r1.unitCost)/pack; $($r2.docNo) planned"
}

# ───────────── 8. Loyalty ─────────────
Step 'Loyalty programme, members, points, a redemption' {
  $null = Send Put '/loyalty/program' @{ name = 'DistroERP Rewards'; slabs = @(@{ from = 0; pointsPer100 = 1 }, @{ from = 5000; pointsPer100 = 1.5 }); pointValue = 0.5; minRedeemPoints = 50; expiryDays = 365; isActive = $true }
  foreach ($k in 'Annapoorna', 'Saravana', 'Lakshmi', 'Hotel') { $null = Send Post '/loyalty/members' @{ partyId = $C[$k].id; enrolledOn = (D -30) } }
  $r = Send Post '/loyalty/recalc' @{}
  $null = Send Post '/masters/loyaltyGifts' @{ name = 'Steel water bottle'; points = 150; isActive = $true }
  $null = Send Post '/masters/loyaltyGifts' @{ name = 'Wall clock'; points = 400; isActive = $true }
  $sar = Get-Api "/loyalty/statement/$($C['Saravana'].id)"
  $red = if ($sar.balance -ge 60) { Send Post '/loyalty/redeem' @{ partyId = $C['Saravana'].id; mode = 'DISCOUNT'; points = 60; note = 'Festival redemption' } } else { $null }
  "programme on (1 pt/₹100, 1.5 from ₹5,000; point = ₹0.50); 4 members, points from $($r.bills) past bills; gifts: bottle 150, clock 400$(if ($red) { "; Saravana redeemed 60 pts → credit note ₹ $($red.value)" })"
}

# ───────────── 9. E-invoice & e-way bill ─────────────
Step 'E-invoice switched on; transport on the Bengaluru bill' {
  $null = Send Put '/settings/gst.einvoiceEnabled' @{ value = 'true' }
  $null = Send Post "/einvoice/$($bills['blr1'].id)/transport" @{ vehicleNo = 'KA01AB2345'; distanceKm = 350; transMode = '1'; transporterName = 'Southern Roadways' }
  "B2B bills now listed for an IRN; $($bills['blr1'].docNo) (₹ $($bills['blr1'].netAmount)) needs an e-way bill too — transport filled in"
}

# ───────────── 10. Approvals (left waiting for the owner) ─────────────
Step 'Approval rules and requests waiting' {
  $null = Send Put '/settings/approvals.paymentAbove' @{ value = '50000' }
  $null = Send Put '/settings/approvals.poAbove' @{ value = '75000' }
  $null = Send Put '/settings/approvals.discount' @{ value = 'true' }
  $msgs = @()
  try { $null = Send Post '/vouchers?type=PAYMENT' @{ docDate = (D 0); partyId = $S['Sunrise'].id; accountId = $bank.id; mode = 'BANK'; reference = 'NEFT-SF-ADV'; amount = 60000; allocations = @() } } catch { $msgs += 'payment ₹60,000 to Sunrise' }
  try { $null = Send Post '/sales' @{ docDate = (D 0); customerId = $C['Annapoorna'].id; billType = 'CREDIT'; acceptCreditWarning = $true; lines = @((L 'Butterscotch' 'BT2611' 6 140 @{ discPct = 12 })) } } catch { $msgs += 'Annapoorna bill at 12% discount (limit 5%)' }
  try { $null = Send Post '/purchase-orders' @{ docDate = (D 0); supplierId = $S['Dairy'].id; reference = 'Pongal stock'; lines = @(@{ productId = $P['Ghee'].id; qty = 150; rate = 540 }) } } catch { $msgs += 'purchase order ₹81,000 to the dairy' }
  "rules: payments > ₹50,000, POs > ₹75,000, extra discount; waiting for the owner: $($msgs -join '; ')"
}

# ───────────── 11. Multi-company ─────────────
Step 'Sister company: a counter bill split across both companies' {
  $hb = Login 'DEMOB'
  if (-not $hb) { $null = Send Post '/multi/companies' @{ code = 'DEMOB'; name = 'Demo Foods (sister concern)'; gstin = '33AAACD1234E1Z2'; address1 = '5 Market Rd'; city = 'Chennai'; pincode = '600017'; copyProducts = $true }; $hb = Login 'DEMOB' }
  $vb = (Get-Api '/sales/products' $hb) | Where-Object name -like 'Vanilla*'
  $bb = (Get-Api "/multi/batches?productId=$($vb.id)") | Sort-Object { -[double]$_.qty } | Select-Object -First 1
  if (-not $bb) { return 'sister company has no stock (run multi-company-test once)' }
  $meB = (Get-Api '/auth/me' $hb).company.id; $meA = (Get-Api '/auth/me').company.id
  $r = Send Post '/multi/bill' @{ docDate = (D 0); customerId = $C['Annapoorna'].id; acceptCreditWarning = $true; createMissingCustomers = $true; lines = @(@{ companyId = $meA; productId = $P['Choco'].id; batchId = (BatchOf $P['Choco'].id 'CC2615').batchId; qty = 12; rate = 40 }, @{ companyId = $meB; productId = $vb.id; batchId = $bb.batchId; qty = 10; rate = 24 }) }
  "one bill → $(($r.invoices | ForEach-Object { "$($_.company) $($_.docNo)" }) -join ' + '); Annapoorna copied to the sister company and linked"
}

# ───────────── 12. Customer web ordering ─────────────
Step 'Customer web ordering: access, two web orders (one confirmed), a first sign-in still to do' {
  $null = Send Put '/settings/portal.enabled' @{ value = 'true' }
  $null = Send Put '/settings/portal.welcome' @{ value = 'Orders placed by 4 pm are delivered the next morning. Ice cream goes in the cold van on Tue, Thu and Sat.' }
  # Demo sign-ins for /shop (test values for this local app): Annapoorna and Saravana have chosen their password; Lakshmi has a temporary one.
  $null = Send Post "/portal-admin/accounts/$($C['Annapoorna'].id)" @{ loginId = '9841000001'; password = 'Temp@2026' }
  $null = Send Post "/portal-admin/accounts/$($C['Saravana'].id)" @{ loginId = '9841000002'; password = 'Temp@2026' }
  $null = Send Post "/portal-admin/accounts/$($C['Lakshmi'].id)" @{ loginId = '9841000003'; password = 'Welcome@1' }
  $web = @{}
  $demoId = ((Invoke-RestMethod "$base/auth/companies") | Where-Object code -eq 'DEMO').id
  foreach ($id in '9841000001', '9841000002') {
    $t = (Invoke-RestMethod "$base/portal/login" -Method Post -ContentType 'application/json' -Body (@{ companyId = $demoId; loginId = $id; password = 'Temp@2026' } | ConvertTo-Json)).token
    $null = Invoke-RestMethod "$base/portal/change-password" -Method Post -Headers @{ Authorization = "Bearer $t" } -ContentType 'application/json' -Body (@{ oldPassword = 'Temp@2026'; newPassword = 'Shop@2026' } | ConvertTo-Json)
    $web[$id] = @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/portal/login" -Method Post -ContentType 'application/json' -Body (@{ companyId = $demoId; loginId = $id; password = 'Shop@2026' } | ConvertTo-Json)).token }
  }
  $o1 = Invoke-RestMethod "$base/portal/orders" -Method Post -Headers $web['9841000001'] -ContentType 'application/json' -Body (@{ reference = 'AS/WEB/14'; remarks = 'Weekend stock, deliver before 10 am'; lines = @(@{ productId = $P['Choco'].id; qty = 24 }, @{ productId = $P['Vanilla'].id; qty = 20 }) } | ConvertTo-Json -Depth 5)
  $null = Send Post "/portal-admin/orders/$($o1.id)/accept" @{}
  $o2 = Invoke-RestMethod "$base/portal/orders" -Method Post -Headers $web['9841000002'] -ContentType 'application/json' -Body (@{ deliveryDate = (D 2); lines = @(@{ productId = $P['Mango'].id; qty = 30 }, @{ productId = $P['Curd'].id; qty = 24 }) } | ConvertTo-Json -Depth 5)
  "web orders $($o1.docNo) (Annapoorna, confirmed) and $($o2.docNo) (Saravana, waiting); Lakshmi has a temporary password"
}

# ───────────── 13. Branch / head-office sync ─────────────
Step 'Head office with two outlets (Adyar, T. Nagar) that have sent a week of bills, stock and outstanding' {
  if ((Get-Api '/sync/status').role -ne 'HQ') { $null = Send Post '/sync/role' @{ role = 'HQ' } }
  $have = (Get-Api '/sync/status').branches
  $prods = @((Get-Api '/masters/products?take=500').rows | Where-Object { $_.isActive -and [double]$_.saleRate -gt 0 } | Select-Object -First 8)
  $rnd = [System.Random]::new(32)
  $done = @()
  foreach ($b in @(@{ code = 'ADYAR'; name = 'Adyar outlet'; prefix = 'ADY'; bills = 14; people = @('Hotel Sangeetha', 'Adyar Bakery', 'Kamala Stores', 'Gandhi Nagar Mess') },
                   @{ code = 'TNAGAR'; name = 'T. Nagar outlet'; prefix = 'TNG'; bills = 10; people = @('Pondy Bazaar Juice Centre', 'Ranganathan St Sweets', 'Usman Road Cafe') })) {
    $row = $have | Where-Object code -eq $b.code
    # The key is shown once; a demo re-run makes a new one (as head office would for a reinstalled outlet).
    $key = if ($row) { (Send Post "/sync/branches/$($row.id)/key" @{}).key } else { (Send Post '/sync/branches' @{ code = $b.code; name = $b.name }).key }
    $hb = @{ 'X-Branch-Code' = $b.code; 'X-Branch-Key' = $key }
    $version = (Get-Date).ToUniversalTime().ToString('o')
    $docs = for ($i = 1; $i -le $b.bills; $i++) {
      $party = $b.people[$rnd.Next($b.people.Count)]
      $lines = foreach ($p in ($prods | Sort-Object { $rnd.Next() } | Select-Object -First (2 + $rnd.Next(3)))) {
        $q = 6 * (1 + $rnd.Next(5)); $tx = [math]::Round($q * [double]$p.saleRate, 2); $tax = [math]::Round($tx * 0.18, 2)
        @{ productCode = $p.code; productName = $p.name; qty = $q; freeQty = 0; taxable = $tx; tax = $tax; total = $tx + $tax }
      }
      $tx = ($lines | Measure-Object taxable -Sum).Sum; $tax = ($lines | Measure-Object tax -Sum).Sum
      @{ type = 'SALE'; docNo = '{0}/INV/{1:d4}' -f $b.prefix, $i; docDate = (D (-[math]::Floor(($b.bills - $i) / 2))); partyCode = $null; partyName = $party; billType = $(if ($i % 3) { 'CREDIT' } else { 'CASH' })
         taxable = $tx; tax = $tax; net = [math]::Round($tx + $tax); status = 'SAVED'; version = $version; lines = @($lines) }
    }
    $r1 = $docs[0].lines[0]
    $docs += @{ type = 'SALES_RETURN'; docNo = '{0}/SR/0001' -f $b.prefix; docDate = (D -1); partyName = $b.people[0]; taxable = [math]::Round($r1.taxable / 6, 2); tax = [math]::Round($r1.tax / 6, 2); net = [math]::Round(($r1.taxable + $r1.tax) / 6); status = 'SAVED'; version = $version
                lines = @(@{ productCode = $r1.productCode; productName = $r1.productName; qty = $r1.qty / 6; freeQty = 0; taxable = [math]::Round($r1.taxable / 6, 2); tax = [math]::Round($r1.tax / 6, 2); total = [math]::Round(($r1.taxable + $r1.tax) / 6, 2) }) }
    $asOf = (Get-Date).ToUniversalTime().ToString('o')
    $stock = foreach ($p in $prods) { $q = 12 * (2 + $rnd.Next(10)); @{ productCode = $p.code; productName = $p.name; qty = $q; value = [math]::Round($q * [double]$(if ($p.ptr) { $p.ptr } else { $p.saleRate }) * 0.85, 2) } }
    $out = foreach ($n in $b.people) { $bal = 500 * (2 + $rnd.Next(12)); @{ partyCode = ($n -replace '[^A-Za-z]', '').Substring(0, 6).ToUpper(); partyName = $n; balance = $bal; overdue = $(if ($rnd.Next(2)) { [math]::Round($bal * 0.4) } else { 0 }) } }
    $body = @{ pullVersion = $null; queueLength = 0; docs = @($docs); stock = @{ asOf = $asOf; rows = @($stock) }; outstanding = @{ asOf = $asOf; rows = @($out) } }
    $res = Invoke-RestMethod "$base/sync/hq/push" -Method Post -Headers $hb -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8)
    $done += "$($b.code) $(@($res.results).Count) documents"
  }
  "head office; $($done -join ', '); see Reports → Consolidated (all branches)"
}

# ───────────── 14. Sales rep app ─────────────
Step 'Rep app: Kumar and Priya with access and beat plans; yesterday''s and today''s calls, orders and collections' {
  $kumar = (Get-Api '/masters/reps?q=RKUMAR').rows[0]; $priya = (Get-Api '/masters/reps?q=RPRIYA').rows[0]
  $areas = (Get-Api '/masters/areas?take=100').rows
  $an = ($areas | Where-Object name -eq 'Anna Nagar').id; $vel = ($areas | Where-Object name -eq 'Velachery').id; $ady = ($areas | Where-Object name -eq 'Adyar').id
  # Kumar: Anna Nagar on Mon / Wed / Fri / Sun, Velachery on Tue / Thu / Sat. Priya: Adyar and Velachery every weekday.
  $null = Send Put "/rep-admin/beats/$($kumar.id)" @{ beats = @(1, 3, 5, 7 | ForEach-Object { @{ weekday = $_; areaId = $an } }) + @(2, 4, 6 | ForEach-Object { @{ weekday = $_; areaId = $vel } }) }
  $null = Send Put "/rep-admin/beats/$($priya.id)" @{ beats = @(1..6 | ForEach-Object { @{ weekday = $_; areaId = $ady }; @{ weekday = $_; areaId = $vel } }) }
  # Demo sign-ins for /rep (test values for this local app): Kumar has chosen his password; Priya has a temporary one.
  $null = Send Post "/rep-admin/accounts/$($kumar.id)" @{ loginId = '9840011111'; password = 'Temp@2026' }
  $null = Send Post "/rep-admin/accounts/$($priya.id)" @{ loginId = '9840022222'; password = 'Welcome@1' }
  $demoId = ((Invoke-RestMethod "$base/auth/companies") | Where-Object code -eq 'DEMO').id
  $t = (Invoke-RestMethod "$base/rep/login" -Method Post -ContentType 'application/json' -Body (@{ companyId = $demoId; loginId = '9840011111'; password = 'Temp@2026' } | ConvertTo-Json)).token
  $null = Invoke-RestMethod "$base/rep/change-password" -Method Post -Headers @{ Authorization = "Bearer $t" } -ContentType 'application/json' -Body (@{ oldPassword = 'Temp@2026'; newPassword = 'Field@2026' } | ConvertTo-Json)
  $rk = @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/rep/login" -Method Post -ContentType 'application/json' -Body (@{ companyId = $demoId; loginId = '9840011111'; password = 'Field@2026' } | ConvertTo-Json)).token }
  $day = Invoke-RestMethod "$base/rep/today?date=$(D 0)" -Headers $rk
  $cu = @{}; foreach ($x in $day.customers) { $cu[$x.name] = $x.id }
  $pr = @{}; foreach ($x in $day.products) { $pr[$x.name] = $x.id }
  $choco = ($day.products | Where-Object name -like 'Choco*' | Select-Object -First 1).id
  $vanilla = ($day.products | Where-Object name -like 'Vanilla*' | Select-Object -First 1).id
  $mango = ($day.products | Where-Object name -like 'Mango*' | Select-Object -First 1).id
  $n = 0
  function RA($date, $hhmm, $kind, $lat, $lng, $extra = @{}) {
    $script:n++
    $a = @{ clientId = "demo-rep-$date-$script:n"; kind = $kind; date = $date; at = ([datetime]"$($date)T$($hhmm):00").ToUniversalTime().ToString('o'); lat = $lat; lng = $lng; accuracy = 12 }
    foreach ($k in $extra.Keys) { $a[$k] = $extra[$k] }
    $a
  }
  $y = D -1; $d0 = D 0
  $yesterday = @(
    (RA $y '09:10' 'DAY_START' 13.0820 80.2090),
    (RA $y '09:40' 'ORDER' 13.0850 80.2101 @{ partyId = $cu['Annapoorna Stores']; lines = @(@{ productId = $choco; qty = 24 }, @{ productId = $vanilla; qty = 30 }); remarks = 'Weekend stock' }),
    (RA $y '10:25' 'NO_ORDER' 13.0870 80.2050 @{ partyId = $cu['Hotel Sangeetha Residency']; reason = 'Stock still enough' }),
    (RA $y '12:05' 'COLLECTION' 12.9790 80.2180 @{ partyId = $cu['New Moon Cool Bar']; mode = 'CASH'; amount = 1500 }),
    (RA $y '12:10' 'NO_ORDER' 12.9790 80.2180 @{ partyId = $cu['New Moon Cool Bar']; reason = 'Payment pending'; remarks = 'Paid part of the dues' }),
    (RA $y '17:30' 'DAY_END' 13.0820 80.2090)
  )
  $today = @(
    (RA $d0 '09:05' 'DAY_START' 13.0820 80.2090),
    (RA $d0 '09:35' 'ORDER' 13.0871 80.2049 @{ partyId = $cu['Hotel Sangeetha Residency']; lines = @(@{ productId = $mango; qty = 40 }, @{ productId = $vanilla; qty = 24 }) }),
    (RA $d0 '10:15' 'COLLECTION' 13.0851 80.2100 @{ partyId = $cu['Annapoorna Stores']; mode = 'CHEQUE'; amount = 12000; chequeNo = '204518'; chequeDate = $d0; bankName = 'Indian Bank' })
  )
  $res = (Invoke-RestMethod "$base/rep/sync" -Method Post -Headers $rk -ContentType 'application/json' -Body (@{ actions = @($yesterday + $today) } | ConvertTo-Json -Depth 6)).results
  $bad = @($res | Where-Object { -not $_.ok }); if ($bad.Count) { throw ($bad | ForEach-Object message) -join '; ' }
  # The office approved yesterday's cash; today's cheque waits (the "Rep collections" badge).
  $cash = (Get-Api '/rep-admin/collections') | Where-Object { $_.mode -eq 'CASH' -and $_.party.name -eq 'New Moon Cool Bar' } | Select-Object -First 1
  $rec = Send Post "/rep-admin/collections/$($cash.id)/approve" @{}
  "Kumar (signed in) and Priya (temporary password) with beat plans; $(@($res).Count) actions over two days: orders $(($res | Where-Object docNo | ForEach-Object docNo) -join ', '), cash $($rec.receiptNo), a cheque waiting"
}

Write-Host ''
$log | Format-Table -AutoSize -Wrap | Out-String -Width 220
"OK: $(($log | Where-Object Result -eq 'OK').Count)  FAILED: $(($log | Where-Object Result -eq 'FAILED').Count)"
