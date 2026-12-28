param(
  [string]$Message = "Update Nocturne KDP120 practice site"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "1. Running headless Chrome + simulated iOS BLE MIDI regression suite..." -ForegroundColor Cyan
node "$Root\tests\verify-kdp120.mjs"
if ($LASTEXITCODE -ne 0) {
  throw "Automated verification failed. Aborting deployment."
}

Write-Host "2. Syncing local copy nocturne-kdp120.html from index.html..." -ForegroundColor Cyan
Copy-Item "$Root\index.html" "$Root\nocturne-kdp120.html" -Force

Write-Host "3. Committing and pushing to GitHub (origin/main)..." -ForegroundColor Cyan
git -C "$Root" add -A
$status = git -C "$Root" status --porcelain
if ($status) {
  git -C "$Root" commit -m $Message
  git -C "$Root" push origin main
  Write-Host "Deployed successfully to https://y1090026806-eng.github.io/kdp120-nocturne/" -ForegroundColor Green
} else {
  Write-Host "No changes to deploy." -ForegroundColor Yellow
}
