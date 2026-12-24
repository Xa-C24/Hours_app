$ErrorActionPreference = 'Stop'
if ($env:DATABASE_URL -or $env:NODE_ENV -eq 'production') {
  throw 'Utiliser un environnement local sans DATABASE_URL.'
}
Push-Location $PSScriptRoot
$names = 'PORT','NODE_ENV','HOURS_STRIPE_TEST','DB_PATH','ACCOUNT_BACKUP_DIR','HOURS_STRIPE_TEST_KEY','HOURS_STRIPE_TEST_PRICE'
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name) }
try {
  $env:PORT = '3101'
  $env:NODE_ENV = 'development'
  $env:HOURS_STRIPE_TEST = '1'
  $folder = Join-Path $env:TEMP ('hours-stripe-test-' + [guid]::NewGuid())
  $env:DB_PATH = Join-Path $folder 'hours-stripe-test.db'
  $env:ACCOUNT_BACKUP_DIR = Join-Path $folder 'backups'
  $secret = Read-Host 'Cle secrete Stripe TEST (tarif de 5 EUR/mois sans essai)' -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try { $env:HOURS_STRIPE_TEST_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secret.Dispose() }
  $price = node scripts/stripe-test-price.js
  if ($LASTEXITCODE -ne 0 -or $price -notmatch '^price_[A-Za-z0-9]+$') { throw 'Tarif non valide.' }
  $env:HOURS_STRIPE_TEST_PRICE = $price
  Write-Host 'Hours App TEST - http://127.0.0.1:3101 - Ctrl+C pour arreter'
  node server.js
} finally {
  foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
  Pop-Location
}
