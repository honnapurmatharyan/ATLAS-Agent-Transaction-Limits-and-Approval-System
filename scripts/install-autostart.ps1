# Keeps ATLAS running on this computer: it starts hidden at every Windows sign-in, and starts
# again by itself if it stops. Run once:
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
$keeper = Join-Path $PSScriptRoot 'keep-atlas.ps1'
$me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$keeper`"" -WorkingDirectory $PSScriptRoot
# The second trigger brings the keeper itself back. While it runs, IgnoreNew makes that do nothing.
$triggers = (New-ScheduledTaskTrigger -AtLogOn -User $me),
    (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5))
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)
$principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'ATLAS' -Description 'Keeps ATLAS (local, fake-money simulation) running' -Force `
    -Action $action -Trigger $triggers -Settings $settings -Principal $principal -ErrorAction Stop | Out-Null
$old = Join-Path ([Environment]::GetFolderPath('Startup')) 'ATLAS.lnk'  # how earlier versions did it
if (Test-Path $old) { Remove-Item $old }
Write-Output 'ATLAS will start at sign-in and stay running.'
& (Join-Path $PSScriptRoot 'start-atlas.ps1')