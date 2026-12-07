# Customer web ordering (34): web access and temporary password, sign-in rules (switched off, wrong password lockout,
# first-time password change), tokens kept apart (portal token on staff pages and staff token on portal pages refused),
# catalogue at the customer's own price with offers, cart pricing with free goods, credit WARN / BLOCK, place / cancel /
# confirm / turn down, billing from the web order, bills, print and dues, and no access to another customer's data.
# Restores every setting it changes.
$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3000/api'
$pw = ((Get-Content (Join-Path $PSScriptRoot '..\apps\api\.env') | Where-Object { $_ -match '^SEED_ADMIN_PASSWORD=' }) -replace '^SEED_ADMIN_PASSWORD=', '').Trim('"')
$c = Invoke-RestMethod "$base/auth/companies"
$demo = $c | Where-Object code -eq 'DEMO'
$h = @{ Authorization = 'Bearer ' + (Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username = 'admin'; password = $pw; companyId = $demo.id; fyId = $demo.years[0].id } | ConvertTo-Json)).token }
$results = @()
function Check($name, [scriptblock]$fn) {
  try { $d = & $fn; $script:results += [pscustomobject]@{ Test = $name; Result = 'PASS'; Detail = $d } }
  catch { $m = $_.ErrorDetails.Message; if ($m) { try { $m = (($m | ConvertFrom-Json).message) -join '; ' } catch {} } else { $m = $_.Exception.Message }; $script:results += [pscustomobject]@{ Test = $name; Result = 'FAIL'; Detail = $m } }
}
function Get-Api($path) { Invoke-RestMethod "$base$path" -Headers $h }
function Send($method, $path, $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) }
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
# Calls as the customer (portal token).
function Web($method, $path, $body) {
  $hh = @{ Authorization = "Bearer $script:webToken" }
  if ($null -eq $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $hh } else { Invoke-RestMethod "$base$path" -Method $method -Headers $hh -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8) }
}
# Status code and message of a refused request.
function Refused([scriptblock]$fn) {
  try { & $fn | Out-Null } catch {
    $code = [int]$_.Exception.Response.StatusCode
    $m = $_.ErrorDetails.Message; if ($m) { try { $m = (($m | ConvertFrom-Json).message) -join '; ' } catch {} }
    return [pscustomobject]@{ status = $code; message = $m }
  }
  throw 'expected the request to be refused'
}
function SetS($k, $v) { $null = Send Put "/settings/$k" @{ value = $v } }
function WebLogin($loginId, $password) { Invoke-RestMethod "$base/portal/login" -Method Post -ContentType 'application/json' -Body (@{ companyId = $demo.id; loginId = $loginId; password = $password } | ConvertTo-Json) }

$settings = Get-Api '/settings'
$keepKeys = 'portal.enabled', 'portal.creditCheck', 'portal.minOrderValue', 'portal.allowOutOfStock', 'portal.showStockQty'
$keep = @{}; foreach ($k in $keepKeys) { $keep[$k] = ($settings | Where-Object key -eq $k).value }
$today = (Get-Date).ToString('yyyy-MM-dd')
$stamp = Get-Date -Format 'MMddHHmmss'
$products = Get-Api '/sales/products'
$vanilla = $products | Where-Object name -like 'Vanilla*' | Select-Object -First 1
$mango = $products | Where-Object name -like 'Mango*' | Select-Object -First 1
$made = @{ orders = @(); sales = @() }

try {
  SetS 'portal.enabled' 'true'; SetS 'portal.creditCheck' 'WARN'; SetS 'portal.minOrderValue' '0'; SetS 'portal.allowOutOfStock' 'true'; SetS 'portal.showStockQty' 'false'

  Check 'set-up: a new customer (limit Rs 500) with its own 10 + 1 offer on Vanilla' {
    $script:cust = Send Post '/masters/customers' @{ name = "Web Test Store $stamp"; city = 'Chennai'; mobile = "97$stamp".Substring(0, 10); creditLimit = 500; creditDays = 7; billType = 'CREDIT'; allowBilling = $true; allowReturns = $true; isActive = $true; stateCode = '33'; gstRegType = 'UNREGISTERED' }
    $script:scheme = Send Post '/masters/schemes' @{ name = "Web test 10+1 $stamp"; type = 'FREE_QTY'; buyQty = 10; freeQty = 1; productId = $vanilla.id; customerId = $cust.id; validFrom = $today; validTo = (Get-Date).AddDays(5).ToString('yyyy-MM-dd'); isActive = $true }
    "$($cust.name) ($($cust.code)), scheme $($scheme.name)"
  }

  Check 'give web access: temporary password shown once; login id must be unique' {
    $g = Send Post "/portal-admin/accounts/$($cust.id)" @{ loginId = "web$stamp" }
    Assert ($g.password.Length -eq 10) 'no temporary password'
    $script:tempPw = $g.password; $script:loginId = $g.loginId
    $other = (Get-Api '/sales/customers') | Where-Object code -eq 'C00001'
    $e = Refused { Send Post "/portal-admin/accounts/$($other.id)" @{ loginId = "web$stamp" } }
    Assert ($e.status -eq 400 -and $e.message -like '*already used*') $e.message
    $row = (Get-Api "/portal-admin/accounts?q=$([uri]::EscapeDataString($cust.name))").rows | Where-Object id -eq $cust.id
    Assert ($row.access.mustChangePassword) 'should need a password change'
    "login id $loginId · temporary password given · same id refused for another customer"
  }

  Check 'sign-in refused while web ordering is switched off, and with a wrong password' {
    SetS 'portal.enabled' 'false'
    $e1 = Refused { WebLogin $loginId $tempPw }
    Assert ($e1.status -eq 401 -and $e1.message -like '*not open*') $e1.message
    SetS 'portal.enabled' 'true'
    $e2 = Refused { WebLogin $loginId 'wrong-password' }
    Assert ($e2.status -eq 401) $e2.status
    "off: '$($e1.message)' · wrong password: '$($e2.message)'"
  }

  Check 'first sign-in must change the temporary password' {
    $r = WebLogin $loginId $tempPw
    Assert ($r.account.mustChangePassword) 'mustChangePassword false'
    $script:webToken = $r.token
    $e = Refused { Web Post '/portal/change-password' @{ oldPassword = $tempPw; newPassword = 'short' } }
    Assert ($e.status -eq 400) 'short password accepted'
    $null = Web Post '/portal/change-password' @{ oldPassword = $tempPw; newPassword = 'MyShop@2026' }
    $script:webToken = (WebLogin $loginId 'MyShop@2026').token
    $me = Web Get '/portal/me'
    Assert (-not $me.account.mustChangePassword) 'still must change'
    "$($me.customer.name) signed in to $($me.company.name); owes Rs $($me.position.outstanding)"
  }

  Check 'tokens kept apart: portal token on staff pages and staff token on portal pages are refused' {
    $e1 = Refused { Web Get '/sales/products' }
    $e2 = Refused { Web Get '/portal-admin/accounts' }
    $e3 = Refused { Get-Api '/portal/me' }
    Assert ($e1.status -eq 403 -and $e2.status -eq 403 -and $e3.status -eq 403) "$($e1.status) $($e2.status) $($e3.status)"
    'portal → /sales/products 403, → /portal-admin 403; staff → /portal/me 403'
  }

  Check 'catalogue: own price, offer shown, stock as a band (no quantity)' {
    $cat = Web Get '/portal/catalogue'
    $v = $cat.items | Where-Object id -eq $vanilla.id
    Assert ($v -and $v.rate -gt 0) 'vanilla missing'
    Assert (($v.offers | Where-Object text -like 'Buy 10 get 1*')) 'offer missing'
    Assert ($null -eq $v.stockQty -and $v.stock -in 'IN', 'LOW', 'OUT') 'stock quantity shown'
    "$(@($cat.items).Count) products; Vanilla Rs $($v.rate), $($v.stock), offer '$(($v.offers | Select-Object -First 1).text)'"
  }

  Check 'product switched off for online orders leaves the catalogue and cannot be ordered' {
    $null = Send Put "/masters/products/$($mango.id)" @{ allowOnline = $false }
    try {
      $cat = Web Get '/portal/catalogue'
      Assert (-not ($cat.items | Where-Object id -eq $mango.id)) 'mango still listed'
      $p = Web Post '/portal/price' @{ lines = @(@{ productId = $mango.id; qty = 5 }) }
      Assert (@($p.errors | Where-Object { $_ -like '*no longer available*' }).Count -eq 1) ($p.errors -join '; ')
    } finally { $null = Send Put "/masters/products/$($mango.id)" @{ allowOnline = $true } }
    'hidden and refused; switched back on'
  }

  Check 'cart pricing: 20 Vanilla get 2 free by the offer; over the limit gives a warning (WARN)' {
    $p = Web Post '/portal/price' @{ lines = @(@{ productId = $vanilla.id; qty = 20 }, @{ productId = $mango.id; qty = 10 }, @{ productId = $vanilla.id; qty = 0 }) }
    $v = $p.lines | Where-Object productId -eq $vanilla.id
    Assert ($v.freeQty -eq 2) "free $($v.freeQty)"
    Assert ($v.offer -like '*10*1*') 'offer text'
    Assert (@($p.errors).Count -eq 0) ($p.errors -join '; ')
    Assert (@($p.warnings | Where-Object { $_ -like '*credit limit*' }).Count -eq 1) ($p.warnings -join '; ')
    $script:cartTotal = $p.total
    "value Rs $($p.value) + GST $($p.gst) = Rs $($p.total); warning: $(($p.warnings | Where-Object { $_ -like '*credit*' }))"
  }

  Check 'credit BLOCK stops the order; minimum order value applies' {
    SetS 'portal.creditCheck' 'BLOCK'
    $e = Refused { Web Post '/portal/orders' @{ lines = @(@{ productId = $vanilla.id; qty = 20 }, @{ productId = $mango.id; qty = 10 }) } }
    Assert ($e.status -eq 400 -and $e.message -like '*credit limit*') $e.message
    SetS 'portal.creditCheck' 'WARN'
    SetS 'portal.minOrderValue' '100000'
    $e2 = Refused { Web Post '/portal/orders' @{ lines = @(@{ productId = $vanilla.id; qty = 1 }) } }
    Assert ($e2.message -like '*Smallest order*') $e2.message
    SetS 'portal.minOrderValue' '0'
    "BLOCK: '$($e.message.Substring(0, [Math]::Min(80, $e.message.Length)))…' · minimum: refused"
  }

  Check 'place order: a sales order marked web, priced by the server, waiting for staff' {
    $r = Web Post '/portal/orders' @{ lines = @(@{ productId = $vanilla.id; qty = 20; rate = 0.01 }, @{ productId = $mango.id; qty = 10 }); reference = 'PO-77'; remarks = 'before 10 am' }
    $script:o1 = $r
    $script:made.orders += $r.id
    $so = Get-Api "/sales-orders/$($r.id)"
    Assert ($so.channel -eq 'PORTAL' -and -not $so.acceptedAt) "channel $($so.channel)"
    $vl = $so.lines | Where-Object productId -eq $vanilla.id
    Assert ([double]$vl.rate -gt 1 -and [double]$vl.freeQty -eq 2) "rate $($vl.rate) free $($vl.freeQty) (client rate must be ignored)"
    $w = Get-Api '/portal-admin/orders'
    Assert (($w | Where-Object id -eq $r.id).waiting) 'not waiting'
    Assert ((Get-Api '/portal-admin/orders/waiting').count -ge 1) 'badge count'
    $mine = Web Get "/portal/orders/$($r.id)"
    Assert ($mine.status -eq 'PLACED' -and $mine.canCancel) "status $($mine.status)"
    "$($r.docNo): rate $($vl.rate) + 2 free (client's rate ignored); staff list shows it waiting"
  }

  Check 'customer cancels an unconfirmed order' {
    $r = Web Post '/portal/orders' @{ lines = @(@{ productId = $vanilla.id; qty = 2 }) }
    $script:made.orders += $r.id
    $x = Web Post "/portal/orders/$($r.id)/cancel" $null
    Assert ($x.status -eq 'CANCELLED' -and -not $x.canCancel) $x.status
    Assert ((Get-Api "/sales-orders/$($r.id)").status -eq 'CANCELLED') 'not cancelled'
    "$($r.docNo) cancelled by the customer"
  }

  Check 'staff confirm: the customer sees it confirmed and can no longer cancel' {
    $null = Send Post "/portal-admin/orders/$($o1.id)/accept" @{}
    $mine = Web Get "/portal/orders/$($o1.id)"
    Assert ($mine.status -eq 'CONFIRMED' -and -not $mine.canCancel) $mine.status
    $e = Refused { Web Post "/portal/orders/$($o1.id)/cancel" $null }
    Assert ($e.status -eq 400 -and $e.message -like '*confirmed*') $e.message
    "$($o1.docNo) confirmed; web cancel refused"
  }

  Check 'staff turn down an order with a reason the customer sees' {
    $r = Web Post '/portal/orders' @{ lines = @(@{ productId = $vanilla.id; qty = 3 }) }
    $script:made.orders += $r.id
    $e = Refused { Send Post "/portal-admin/orders/$($r.id)/reject" @{ reason = '' } }
    Assert ($e.status -eq 400) 'empty reason accepted'
    $null = Send Post "/portal-admin/orders/$($r.id)/reject" @{ reason = 'Vanilla 3 is below one carton; please order 6' }
    $mine = Web Get "/portal/orders/$($r.id)"
    Assert ($mine.status -eq 'CANCELLED' -and $mine.cancelReason -like '*carton*') "$($mine.status) $($mine.cancelReason)"
    "$($r.docNo): '$($mine.cancelReason)'"
  }

  Check 'bill the web order: customer sees it supplied, the bill with its balance, print and dues' {
    $t = Get-Api "/sales-orders/$($o1.id)/to-bill"
    $lines = @($t.lines | Where-Object batchId | ForEach-Object { @{ productId = $_.productId; batchId = $_.batchId; qty = $_.qty; freeQty = $_.freeQty; rate = $_.rate; discPct = $_.discPct; orderLineId = $_.orderLineId } })
    Assert ($lines.Count -ge 2) "to-bill gave $($lines.Count) lines (stock short? $(@($t.short) -join ', '))"
    # The web order was taken with a credit warning; the office raises the limit before billing it.
    $null = Send Put "/masters/customers/$($cust.id)" @{ creditLimit = 10000 }
    $s = Send Post '/sales' @{ docDate = $today; customerId = $cust.id; billType = 'CREDIT'; lines = $lines }
    $script:made.sales += $s.id
    $script:bill = $s
    $mine = Web Get "/portal/orders/$($o1.id)"
    Assert ($mine.status -in 'SUPPLIED', 'PART_SUPPLIED') $mine.status
    Assert (($mine.bills | Where-Object id -eq $s.id)) 'bill not on the order'
    $b = (Web Get '/portal/bills') | Where-Object id -eq $s.id
    Assert ([math]::Abs($b.balance - [double]$s.netAmount) -lt 0.01) "balance $($b.balance) vs $($s.netAmount)"
    $pr = Web Get "/portal/bills/$($s.id)/print"
    Assert ($pr.docs[0].docNo -eq $s.docNo -and $pr.settings.'print.autoPrint' -eq 'false') 'print'
    $acc = Web Get '/portal/account'
    Assert (($acc.bills | Where-Object billNo -eq $s.docNo) -and $acc.position.outstanding -ge [double]$s.netAmount - 0.01) 'dues'
    "$($s.docNo) Rs $($s.netAmount): order $($mine.status), bill to pay Rs $($b.balance), printable, in dues (owes Rs $($acc.position.outstanding))"
  }

  Check "another customer's bill and order cannot be opened" {
    # Staff lists carry the customer's name (not id): pick saved documents of anyone else.
    $otherSale = (Get-Api '/sales?show=all') | Where-Object { $_.customerName -ne $cust.name -and $_.status -eq 'SAVED' } | Select-Object -First 1
    $e1 = Refused { Web Get "/portal/bills/$($otherSale.id)/print" }
    $otherOrder = (Get-Api '/sales-orders?show=all') | Where-Object { $_.customerId -ne $cust.id -and $_.customerName -ne $cust.name } | Select-Object -First 1
    $e2 = Refused { Web Get "/portal/orders/$($otherOrder.id)" }
    $e3 = Refused { Web Post "/portal/orders/$($otherOrder.id)/cancel" $null }
    Assert ($e1.status -eq 404 -and $e2.status -eq 404 -and $e3.status -eq 404) "$($e1.status) $($e2.status) $($e3.status)"
    Assert (-not ((Web Get '/portal/bills') | Where-Object id -eq $otherSale.id)) 'other bill listed'
    "bill $($otherSale.docNo) and order $($otherOrder.docNo) of other customers: 404"
  }

  Check 'switched-off account stops at once (even with a live token); switched on again' {
    $null = Send Post "/portal-admin/accounts/$($cust.id)/access" @{ active = $false }
    $e = Refused { Web Get '/portal/me' }
    Assert ($e.status -eq 401) $e.status
    $e2 = Refused { WebLogin $loginId 'MyShop@2026' }
    Assert ($e2.status -eq 401 -and $e2.message -like '*switched off*') $e2.message
    $null = Send Post "/portal-admin/accounts/$($cust.id)/access" @{ active = $true }
    $script:webToken = (WebLogin $loginId 'MyShop@2026').token
    'live token refused, sign-in refused, back on'
  }

  Check '5 wrong passwords lock the account; staff unlock it' {
    1..5 | ForEach-Object { $null = Refused { WebLogin $loginId 'nope-nope' } }
    $e = Refused { WebLogin $loginId 'MyShop@2026' }
    Assert ($e.message -like '*Too many*') $e.message
    $row = (Get-Api "/portal-admin/accounts?q=$([uri]::EscapeDataString($cust.name))").rows | Where-Object id -eq $cust.id
    Assert ($row.access.locked) 'not shown locked'
    $null = Send Post "/portal-admin/accounts/$($cust.id)/access" @{ unlock = $true }
    $null = WebLogin $loginId 'MyShop@2026'
    "locked even with the right password: '$($e.message)'; unlocked"
  }
}
finally {
  foreach ($k in $keepKeys) { if ($null -ne $keep[$k]) { SetS $k $keep[$k] } }
  # Leave the test bill (stock and accounts stay consistent); close what is left of the test orders so they do not
  # sit in Web orders; switch off the test customer's access and offer.
  foreach ($id in $made.orders) {
    try {
      $o = Get-Api "/sales-orders/$id"
      if ($o.state -eq 'OPEN' -and -not @($o.bills).Count) { $null = Send Post "/portal-admin/orders/$id/reject" @{ reason = 'Test order' } }
      elseif ($o.state -eq 'PART_BILLED') { $null = Send Post "/sales-orders/$id/close" @{ reason = 'Test order: rest not needed' } }
    } catch {}
  }
  try { if ($cust) { $null = Send Post "/portal-admin/accounts/$($cust.id)/access" @{ active = $false } } } catch {}
  try { if ($scheme) { $null = Send Put "/masters/schemes/$($scheme.id)" @{ isActive = $false } } } catch {}
}

$results | Format-Table -AutoSize -Wrap
$fail = @($results | Where-Object Result -eq 'FAIL').Count
"$($results.Count - $fail) passed, $fail failed"
