param(
  [string]$Message = "Update Nocturne KDP120 practice site"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "0. Generating scores/manifest.json from scores/ folder..." -ForegroundColor Cyan
$ScoresDir = Join-Path $Root "scores"
if (-not (Test-Path $ScoresDir)) {
  New-Item -ItemType Directory -Path $ScoresDir | Out-Null
}
$AllowedExt = @(".mxl", ".musicxml", ".xml", ".mid", ".midi", ".json")
$ScoreFiles = Get-ChildItem -Path $ScoresDir -File | Where-Object {
  ($AllowedExt -contains $_.Extension.ToLowerInvariant()) -and ($_.Name.ToLowerInvariant() -ne "manifest.json")
} | Sort-Object Name

$ManifestItems = @()
foreach ($f in $ScoreFiles) {
  $title = [System.IO.Path]::GetFileNameWithoutExtension($f.Name)
  $composer = ""
  $ext = $f.Extension.ToLowerInvariant()
  try {
    if ($ext -eq ".musicxml" -or $ext -eq ".xml") {
      $raw = [System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8)
      $tm = [regex]::Match($raw, "<work-title[^>]*>([^<]+)</work-title>")
      if (-not $tm.Success) {
        $tm = [regex]::Match($raw, "<movement-title[^>]*>([^<]+)</movement-title>")
      }
      if ($tm.Success) { $title = $tm.Groups[1].Value.Trim() }
      $cm = [regex]::Match($raw, '<creator[^>]*type=["'']composer["''][^>]*>([^<]+)</creator>')
      if ($cm.Success) { $composer = $cm.Groups[1].Value.Trim() }
    } elseif ($ext -eq ".json") {
      $obj = [System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
      if ($obj.title) { $title = [string]$obj.title }
      if ($obj.composer) { $composer = [string]$obj.composer }
    }
  } catch {
    # Fallback to base filename
  }
  $ManifestItems += [ordered]@{
    file = $f.Name
    title = $title
    composer = $composer
  }
}

$ManifestObj = [ordered]@{
  generatedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  items = $ManifestItems
}
$ManifestJson = $ManifestObj | ConvertTo-Json -Depth 5
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $ScoresDir "manifest.json"), $ManifestJson, $Utf8NoBom)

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
  if ($LASTEXITCODE -ne 0) {
    throw "Git commit failed."
  }
  git -C "$Root" push origin main
  if ($LASTEXITCODE -ne 0) {
    throw "Git push to origin/main failed."
  }
  Write-Host "Deployed successfully to https://y1090026806-eng.github.io/kdp120-nocturne/" -ForegroundColor Green
} else {
  Write-Host "No changes to deploy." -ForegroundColor Yellow
}
