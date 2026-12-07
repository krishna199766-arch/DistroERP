# End-to-end API smoke test against a running dev server. Reads the admin password from apps/api/.env
# (never prints it). Creates and deletes a throw-away product and customer.
$ErrorActionPreference = 'Stop'
$base = 'http://localhost:3000/api'
$envFile = Join-Path $PSScriptRoot '..\apps\api\.env'
$pw = ((Get-Content $envFile | Where-Object { $_ -match '^SEED_ADMIN_PASSWORD=' }) -replace '^SEED_ADMIN_PASSWORD=', '').Trim('"')
$results = @()
function Check($name, [scriptblock]$fn) {
  try { $detail = & $fn; $script:results += [pscustomobject]@{ Test = $name; Result = 'PASS'; Detail = $detail } }
  catch { $msg = $_.ErrorDetails.Message; if (-not $msg) { $msg = $_.Exception.Message }; $script:results += [pscustomobject]@{ Test = $name; Result = 'FAIL'; Detail = $msg } }
}
function Expect-Status($code, [scriptblock]$fn) {
  try { & $fn | Out-Null; throw "expected HTTP $code but request succeeded" }
  catch [Microsoft.PowerShell.Commands.HttpResponseException] { if ([int]$_.Exception.Response.StatusCode -ne $code) { throw "got HTTP $([int]$_.Exception.Response.StatusCode)" }; $m = ($_.ErrorDetails.Message | ConvertFrom-Json).message; ($m -join '; ') }
  catch [System.Net.WebException] { if ([int]$_.Exception.Response.StatusCode -ne $code) { throw "got HTTP $([int]$_.Exception.Response.StatusCode)" }; "HTTP $code" }
}

Check 'health' { (Invoke-RestMethod "$base/health").ok }
$companies = Invoke-RestMethod "$base/auth/companies"
Check 'login screen data' { "$($companies[0].name) / $($companies[0].years[0].name)" }
Check 'reject bad password' { Expect-Status 401 { Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username='admin'; password='wrong-password'; companyId=$companies[0].id; fyId=$companies[0].years[0].id } | ConvertTo-Json) } }
$login = Invoke-RestMethod "$base/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username='admin'; password=$pw; companyId=$companies[0].id; fyId=$companies[0].years[0].id } | ConvertTo-Json)
$h = @{ Authorization = "Bearer $($login.token)" }
Check 'login as admin' { "$($login.user.fullName), role $($login.user.role), $($login.menus.Count) menus" }
Check 'reject no token' { Expect-Status 401 { Invoke-RestMethod "$base/masters/products" } }
foreach ($e in 'products','customers','suppliers','manufacturers','productCategories','taxCodes','areas','reps','accountGroups','users','roles') {
  Check "list $e" { $r = Invoke-RestMethod "$base/masters/$e" -Headers $h; "$($r.total) rows" }
}
Check 'search products "cone"' { $r = Invoke-RestMethod "$base/masters/products?q=cone" -Headers $h; ($r.rows | ForEach-Object name) -join ', ' }
$gst18 = (Invoke-RestMethod "$base/masters/taxCodes/lookup" -Headers $h) | Where-Object label -eq 'GST 18%'
$prod = $null
Check 'create product (auto code)' { $script:prod = Invoke-RestMethod "$base/masters/products" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ name='Smoke Test Item'; taxCodeId=$gst18.id; mrp='50'; saleRate='40'; hsnCode='21050000' } | ConvertTo-Json); "$($prod.code) $($prod.name) tax=$($prod.taxCode.name)" }
Check 'validation: bad HSN + missing name' { Expect-Status 400 { Invoke-RestMethod "$base/masters/products" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ hsnCode='12'; taxCodeId=$gst18.id } | ConvertTo-Json) } }
Check 'update product' { $u = Invoke-RestMethod "$base/masters/products/$($prod.id)" -Method Put -Headers $h -ContentType 'application/json' -Body (@{ saleRate='42.50' } | ConvertTo-Json); "saleRate=$($u.saleRate)" }
Check 'duplicate code rejected' { Expect-Status 409 { Invoke-RestMethod "$base/masters/products" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ code=$prod.code; name='Dup'; taxCodeId=$gst18.id } | ConvertTo-Json) } }
Check 'delete product' { (Invoke-RestMethod "$base/masters/products/$($prod.id)" -Method Delete -Headers $h).ok }
Check 'GSTIN validation on customer' { Expect-Status 400 { Invoke-RestMethod "$base/masters/customers" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ name='Bad GST'; gstin='12345' } | ConvertTo-Json) } }
$cust = $null
Check 'create + delete customer' { $script:cust = Invoke-RestMethod "$base/masters/customers" -Method Post -Headers $h -ContentType 'application/json' -Body (@{ name='Smoke Customer'; gstin='33ABCDE1234F1Z5'; mobile='9876543210'; creditLimit='10000' } | ConvertTo-Json); $null = Invoke-RestMethod "$base/masters/customers/$($cust.id)" -Method Delete -Headers $h; "$($cust.code) created and deleted" }
Check 'built-in account group cannot be deleted' { $gid = ((Invoke-RestMethod "$base/masters/accountGroups?q=Sundry Debtors" -Headers $h).rows[0]).id; Expect-Status 400 { Invoke-RestMethod "$base/masters/accountGroups/$gid" -Method Delete -Headers $h } }
Check 'in-use manufacturer cannot be deleted' { $mid = ((Invoke-RestMethod "$base/masters/manufacturers" -Headers $h).rows[0]).id; Expect-Status 409 { Invoke-RestMethod "$base/masters/manufacturers/$mid" -Method Delete -Headers $h } }
Check 'customers still linked to their group' { $c = (Invoke-RestMethod "$base/masters/customers" -Headers $h).rows; ($c | ForEach-Object { "$($_.name) -> $($_.group.name)" }) -join '; ' }
Check 'settings' { $s = Invoke-RestMethod "$base/settings" -Headers $h; "$($s.Count) settings" }
Check 'change a setting and back' { $null = Invoke-RestMethod "$base/settings/sales.showProfit" -Method Put -Headers $h -ContentType 'application/json' -Body '{"value":"true"}'; $v = ((Invoke-RestMethod "$base/settings" -Headers $h) | Where-Object key -eq 'sales.showProfit').value; $null = Invoke-RestMethod "$base/settings/sales.showProfit" -Method Put -Headers $h -ContentType 'application/json' -Body '{"value":"false"}'; "set to $v, restored" }
Check 'role rights grid' { $roles = (Invoke-RestMethod "$base/masters/roles" -Headers $h).rows; $c = $roles | Where-Object name -eq 'Counter Staff'; $r = Invoke-RestMethod "$base/roles/$($c.id)/rights" -Headers $h; "$($r.rows.Count) menus, $(($r.rows | Where-Object canView).Count) visible to Counter Staff" }
Check 'company profile' { $c = Invoke-RestMethod "$base/company" -Headers $h; "$($c.name), $($c.years.Count) year(s)" }

$results | Format-Table -AutoSize -Wrap
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
