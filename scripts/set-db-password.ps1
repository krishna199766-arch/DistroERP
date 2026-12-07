# Asks for the local PostgreSQL password (hidden while typing) and writes it, URL-encoded,
# into DATABASE_URL in apps/api/.env. Also makes sure the admin seed password is 8+ characters.
$ErrorActionPreference = 'Stop'
$envPath = Join-Path $PSScriptRoot '..\apps\api\.env' | Resolve-Path

function Read-Plain([string]$prompt) {
  $secure = Read-Host -Prompt $prompt -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

$psql = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
$ok = $false
for ($try = 1; $try -le 3 -and -not $ok; $try++) {
  $pg = Read-Plain 'PostgreSQL password for user "postgres"'
  if (-not $pg) { Write-Host 'No password entered. Nothing changed.' -ForegroundColor Yellow; exit 1 }
  if (-not $psql) { $ok = $true; break }
  $env:PGPASSWORD = $pg
  & $psql.FullName -h localhost -U postgres -d postgres -w -t -c 'select 1' *> $null
  $ok = ($LASTEXITCODE -eq 0)
  Remove-Item Env:PGPASSWORD
  if (-not $ok) { Write-Host "PostgreSQL did not accept that password (attempt $try of 3)." -ForegroundColor Red }
}
if (-not $ok) {
  Write-Host 'Not saved. If you have forgotten the postgres password, tell Claude and it will explain how to reset it.' -ForegroundColor Yellow
  exit 1
}
Write-Host 'Password accepted by PostgreSQL.' -ForegroundColor Green
$encoded = [uri]::EscapeDataString($pg)

$lines = Get-Content $envPath
$lines = $lines | ForEach-Object {
  if ($_ -match '^DATABASE_URL=') {
    "DATABASE_URL=`"postgresql://postgres:$encoded@localhost:5432/distro_erp?schema=public`""
  } else { $_ }
}

$seed = $lines | Where-Object { $_ -match '^SEED_ADMIN_PASSWORD=' } | Select-Object -First 1
$seedValue = if ($seed) { ($seed -replace '^SEED_ADMIN_PASSWORD=', '').Trim('"') } else { '' }
if ($seedValue.Length -lt 8) {
  Write-Host 'The admin password for the app (user "admin") must be at least 8 characters.'
  do { $admin = Read-Plain 'Choose a password for the app admin user (8+ characters)' } while ($admin.Length -lt 8)
  $lines = $lines | ForEach-Object { if ($_ -match '^SEED_ADMIN_PASSWORD=') { "SEED_ADMIN_PASSWORD=`"$($admin -replace '"','')`"" } else { $_ } }
}

Set-Content -Path $envPath -Value $lines -Encoding UTF8
Write-Host 'Saved. You can go back to Claude now.' -ForegroundColor Green
