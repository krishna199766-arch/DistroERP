# Audit log, data check and backup/restore test. Restores a backup taken seconds earlier (no data changes),
# then deletes the test backups it made.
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
function Send($method, $path, $body) { Invoke-RestMethod "$base$path" -Method $method -Headers $h -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 6) }
function Code($fn) { try { & $fn | Out-Null; 200 } catch { [int]$_.Exception.Response.StatusCode } }
function Assert($cond, $msg) { if (-not $cond) { throw $msg } }
$made = @()

Check 'change log lists recent changes with user, before and after' {
  $a = Get-Api '/admin/audit'
  Assert ($a.total -gt 0 -and $a.rows[0].user) 'empty log'
  $upd = $a.rows | Where-Object { $_.action -eq 'UPDATE' -and $_.before -and $_.after } | Select-Object -First 1
  Assert $upd 'no UPDATE with before/after'
  $f = Get-Api "/admin/audit?entity=$([uri]::EscapeDataString($upd.entity))&action=UPDATE"
  Assert (-not ($f.rows | Where-Object { $_.entity -ne $upd.entity -or $_.action -ne 'UPDATE' })) 'filter let other rows through'
  "$($a.total) entries; $(@($a.entities).Count) kinds; latest update: $($upd.entity) $($upd.entityId) by $($upd.user)"
}
Check 'data check: books, documents, stock and bills agree' {
  $v = Get-Api '/admin/verify'
  $bad = $v.checks | Where-Object { -not $_.ok }
  Assert $v.ok (($bad | ForEach-Object { "$($_.name): $($_.detail) [$($_.items -join '; ')]" }) -join ' | ')
  "$(@($v.checks).Count) checks passed: " + (($v.checks | ForEach-Object { $_.detail }) -join '; ')
}
$bk = $null
Check 'backup now: file appears in the list and downloads' {
  $script:bk = Send Post '/admin/backups' @{ note = 'test' }
  $script:made += $bk.name
  $l = Get-Api '/admin/backups'
  Assert ($l.files | Where-Object name -eq $bk.name) 'not listed'
  $tmp = Join-Path $env:TEMP $bk.name
  Invoke-WebRequest "$base/admin/backups/$($bk.name)" -Headers $h -OutFile $tmp -UseBasicParsing
  $len = (Get-Item $tmp).Length; Remove-Item $tmp
  Assert ($len -eq $bk.size -and $len -gt 10000) "downloaded $len bytes, file $($bk.size)"
  "$($bk.name) $([math]::Round($bk.size / 1024)) KB in $($l.dir); keep $($l.keep) automatic"
}
Check 'bad file names and unconfirmed restore are refused' {
  $a = Code { Get-Api '/admin/backups/..%2F..%2F.env' }
  $b = Code { Send Post "/admin/backups/$($bk.name)/restore" @{ confirm = 'yes' } }
  Assert ($a -in 400, 404 -and $b -eq 400) "got $a / $b"
  "traversal $a, no confirm $b"
}
Check 'restore: data identical afterwards, safety backup taken first' {
  $sales0 = (Get-Api '/sales').Count
  $tb0 = (Get-Api '/books/trial-balance').totalDebit
  $r = Send Post "/admin/backups/$($bk.name)/restore" @{ confirm = 'RESTORE' }
  $script:made += $r.safetyBackup
  Start-Sleep 2
  # Sessions survive (JWT), the data is the same as at the backup
  Assert ((Get-Api '/sales').Count -eq $sales0) 'sales count changed'
  Assert ((Get-Api '/books/trial-balance').totalDebit -eq $tb0) 'trial balance changed'
  "restored $($r.restored); safety copy $($r.safetyBackup); $sales0 sales, TB ₹ $tb0 unchanged"
}

foreach ($f in $made) { try { $null = Invoke-RestMethod "$base/admin/backups/$f" -Method Delete -Headers $h } catch {} }
$results | Format-Table -AutoSize -Wrap | Out-String -Width 240
"PASS: $(($results | Where-Object Result -eq 'PASS').Count)  FAIL: $(($results | Where-Object Result -eq 'FAIL').Count)"
