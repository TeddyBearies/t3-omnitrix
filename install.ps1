$ErrorActionPreference = "Stop"

$Repo = if ($env:OMNITRIX_REPO) { $env:OMNITRIX_REPO } else { "TeddyBearies/t3-omnitrix" }
$Action = if ($args.Length -gt 0) { $args[0] } else { "install" }
$ExtraArgs = if ($args.Length -gt 1) { $args[1..($args.Length - 1)] } else { @() }
$InstallDir = Join-Path $HOME ".t3\omnitrix-repacker"
$CliPath = Join-Path $InstallDir "omnitrix-repack.mjs"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js 20+ is required. Install it from https://nodejs.org and re-run."
  exit 1
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Write-Host "-> Fetching latest T3 Omnitrix installer from github.com/$Repo ..." -ForegroundColor Green
Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$Repo/releases/latest/download/omnitrix-repack.mjs" -OutFile $CliPath

Write-Host "-> Running T3 Omnitrix ($Action) ..." -ForegroundColor Green
& node $CliPath $Action @ExtraArgs
