$ErrorActionPreference = 'Continue'
$env:ALLOW_PAID_LLM_FALLBACK = 'true'
$env:LLM_MODE = 'allow_paid'
$env:LLM_PRIMARY_PROVIDER = 'deepseek'
$env:DEEPSEEK_MONTHLY_REQUEST_LIMIT = '5000'
$env:DEEPSEEK_MODEL = 'deepseek-flash'
$env:GEO_PROVIDER_CALLS_ENABLED = 'true'
$env:PLACES_ENRICHMENT_ENABLED = 'true'

# Wait for any existing scrape.ts to finish (e.g. seylan)
while (Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'cli[/\\]scrape\.ts' }) {
  Write-Host "$(Get-Date -Format o) waiting for active scrape..."
  Start-Sleep -Seconds 30
}

$banks = @('ndb', 'dfcc', 'pabc', 'nsb', 'combank')
foreach ($bank in $banks) {
  $log = "logs\rescrape-$bank.log"
  Write-Host "$(Get-Date -Format o) starting $bank"
  cmd /c "npx ts-node -r tsconfig-paths/register src/cli/scrape.ts --bank=$bank --cache --llm > $log 2>&1"
  Write-Host "$(Get-Date -Format o) finished $bank exit=$LASTEXITCODE"
}

# Peoples often hangs on SSL detail fetches — try with skip-details first
Write-Host "$(Get-Date -Format o) starting peoples --skip-details"
cmd /c "npx ts-node -r tsconfig-paths/register src/cli/scrape.ts --bank=peoples --cache --llm --skip-details > logs\rescrape-peoples.log 2>&1"
Write-Host "$(Get-Date -Format o) finished peoples exit=$LASTEXITCODE"
Write-Host 'ALL_REMAINING_DONE'
