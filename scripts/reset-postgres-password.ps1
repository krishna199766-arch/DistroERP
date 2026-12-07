# Resets the password of the local PostgreSQL "postgres" user when it has been forgotten.
# MUST be run in a PowerShell window opened with "Run as administrator".
#
# What it does:
#   1. Backs up pg_hba.conf.
#   2. Temporarily lets local connections in without a password (localhost only).
#   3. Restarts PostgreSQL, sets the new password you type.
#   4. Puts the original pg_hba.conf back and restarts PostgreSQL again,
#      so passwords are required again exactly as before.
#   5. Writes the new password into DistroERP's apps/api/.env.
$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Write-Host 'Please run this in PowerShell opened with "Run as administrator".' -ForegroundColor Red; exit 1 }

$service = Get-Service | Where-Object { $_.Name -like 'postgresql*' } | Select-Object -First 1
if (-not $service) { Write-Host 'PostgreSQL service not found.' -ForegroundColor Red; exit 1 }
$root = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory | Sort-Object Name -Descending | Select-Object -First 1
$hba = Join-Path $root.FullName 'data\pg_hba.conf'
$psql = Join-Path $root.FullName 'bin\psql.exe'
if (-not (Test-Path $hba)) { Write-Host "pg_hba.conf not found at $hba" -ForegroundColor Red; exit 1 }

function Read-Plain([string]$prompt) {
  $secure = Read-Host -Prompt $prompt -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

do {
  $new = Read-Plain 'New password for PostgreSQL user "postgres" (8+ characters)'
  $again = Read-Plain 'Type it again'
  if ($new -ne $again) { Write-Host 'They did not match. Try again.' -ForegroundColor Yellow }
  elseif ($new.Length -lt 8) { Write-Host 'Use at least 8 characters.' -ForegroundColor Yellow }
} until ($new -eq $again -and $new.Length -ge 8)

$backup = "$hba.distroerp-backup"
Copy-Item $hba $backup -Force
Write-Host "Backed up pg_hba.conf to $backup"
try {
  $trust = @(
    '# TEMPORARY - written by DistroERP reset script; original restored automatically',
    'host    all    postgres    127.0.0.1/32    trust',
    'host    all    postgres    ::1/128         trust'
  )
  Set-Content -Path $hba -Value ($trust + (Get-Content $backup)) -Encoding ASCII
  Restart-Service $service.Name -Force
  Start-Sleep -Seconds 3

  $escaped = $new -replace "'", "''"
  & $psql -h 127.0.0.1 -U postgres -d postgres -w -c "ALTER USER postgres WITH PASSWORD '$escaped';" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not change the password.' }
  Write-Host 'Password changed.' -ForegroundColor Green
}
finally {
  Copy-Item $backup $hba -Force
  Restart-Service $service.Name -Force
  Write-Host 'Original pg_hba.conf restored and PostgreSQL restarted: passwords are required again.'
}

# Save into DistroERP
$envPath = Join-Path $PSScriptRoot '..\apps\api\.env'
if (Test-Path $envPath) {
  $encoded = [uri]::EscapeDataString($new)
  $lines = Get-Content $envPath | ForEach-Object {
    if ($_ -match '^DATABASE_URL=') { "DATABASE_URL=`"postgresql://postgres:$encoded@localhost:5432/distro_erp?schema=public`"" } else { $_ }
  }
  Set-Content -Path $envPath -Value $lines -Encoding UTF8
  Write-Host 'Saved into DistroERP apps/api/.env. You can go back to Claude now.' -ForegroundColor Green
}
Write-Host 'Remember this password: pgAdmin will ask for it too.'
