# Keeps ATLAS running: starts it, and starts it again if it stops or no longer answers.
# The ATLAS task made by install-autostart.ps1 runs this hidden. Stop it with stop-atlas.ps1.
$ErrorActionPreference = 'Continue'
$missed = 0; $starts = 0
while ($true) {
    $ok = $false
    try { $ok = (Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/health' -TimeoutSec 5).status -eq 'ok' } catch { }
    if ($ok) { $missed = 0; $starts = 0; Start-Sleep -Seconds 10; continue }
    $missed++
    $servers = @(Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -like '*uvicorn*atlas.main:app*--port 8000*' })
    # A server that is there but slow, or still starting, gets half a minute. One that is gone is started at once.
    if ($servers -and $missed -lt 6) { Start-Sleep -Seconds 5; continue }
    $servers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    # If it keeps failing, wait longer each time, up to 5 minutes.
    if ($starts -gt 0) { Start-Sleep -Seconds ([Math]::Min(300, 5 * [Math]::Pow(2, $starts))) }
    & (Join-Path $PSScriptRoot 'start-atlas.ps1') -FromKeeper | Out-Null
    $starts++; $missed = 0
    Start-Sleep -Seconds 5
}