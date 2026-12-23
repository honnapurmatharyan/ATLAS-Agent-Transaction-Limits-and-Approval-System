# Starts ATLAS in the background on http://127.0.0.1:8000 (API + built UI).
# Safe to run repeatedly: it exits at once if ATLAS is already running.
# First run sets up backend\.venv and installs dependencies, which can take a few minutes.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$dataDir = Join-Path $backend 'data'
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$log = Join-Path $dataDir 'atlas-server.log'

try {
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/health' -TimeoutSec 2
    if ($health.status -eq 'ok') { Write-Output 'ATLAS is already running.'; exit 0 }
} catch { }

$python = Join-Path $backend '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    Write-Output 'Setting up the ATLAS backend (first run only)...'
    $basePython = (Get-Command py -ErrorAction SilentlyContinue).Source
    if ($basePython) { & $basePython -3 -m venv (Join-Path $backend '.venv') }
    else { & python -m venv (Join-Path $backend '.venv') }
    & $python -m pip install --disable-pip-version-check -r (Join-Path $backend 'requirements.txt')
}
if (-not (Test-Path $python)) { Write-Output 'Python was not found. Install Python 3.11+ and run this script again.'; exit 1 }

# Rebuild the UI only when its source is newer than the last build.
if (Get-Command npm -ErrorAction SilentlyContinue) {
    $builtIndex = Join-Path $frontend 'dist\index.html'
    $newestSource = Get-ChildItem -Path (Join-Path $frontend 'src'), (Join-Path $frontend 'index.html'), (Join-Path $frontend 'package.json') -Recurse -File |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not (Test-Path $builtIndex) -or $newestSource.LastWriteTime -gt (Get-Item $builtIndex).LastWriteTime) {
        Write-Output 'Building the ATLAS interface...'
        Push-Location $frontend
        if (-not (Test-Path 'node_modules')) { npm install --no-audit --no-fund }
        npm run build
        Pop-Location
    }
} else {
    Write-Output 'npm was not found; the API will start, but the interface needs Node.js to build.'
}

Start-Process -FilePath $python `
    -ArgumentList '-m', 'uvicorn', 'atlas.main:app', '--host', '127.0.0.1', '--port', '8000' `
    -WorkingDirectory $backend -WindowStyle Hidden `
    -RedirectStandardOutput $log -RedirectStandardError "$log.err"
Write-Output 'ATLAS started at http://127.0.0.1:8000/'
