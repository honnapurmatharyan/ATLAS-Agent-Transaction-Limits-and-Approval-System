# Stops the background ATLAS server started by start-atlas.ps1.
# With autostart installed, ATLAS then stays off, also after a sign-in, until start-atlas.ps1 is run.
if (Get-ScheduledTask -TaskName 'ATLAS' -ErrorAction SilentlyContinue) {
    Disable-ScheduledTask -TaskName 'ATLAS' | Out-Null
    Stop-ScheduledTask -TaskName 'ATLAS'
}
$servers = Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
    Where-Object { $_.CommandLine -like '*uvicorn*atlas.main:app*' }
if (-not $servers) { Write-Output 'ATLAS is not running.'; exit 0 }
$servers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Output 'ATLAS stopped.'
