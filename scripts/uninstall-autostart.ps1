# Stops ATLAS from starting at sign-in and from restarting by itself. It keeps running until you stop it. Deletes no data.
if (Get-ScheduledTask -TaskName 'ATLAS' -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName 'ATLAS' -Confirm:$false
    Write-Output 'ATLAS will no longer start by itself.'
} else { Write-Output 'ATLAS autostart was not installed.' }
$old = Join-Path ([Environment]::GetFolderPath('Startup')) 'ATLAS.lnk'  # how earlier versions did it
if (Test-Path $old) { Remove-Item $old }