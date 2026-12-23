# Stops the background ATLAS server started by start-atlas.ps1.
$servers = Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
    Where-Object { $_.CommandLine -like '*uvicorn*atlas.main:app*' }
if (-not $servers) { Write-Output 'ATLAS is not running.'; exit 0 }
$servers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Output 'ATLAS stopped.'
