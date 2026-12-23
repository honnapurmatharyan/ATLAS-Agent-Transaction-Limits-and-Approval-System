# Makes ATLAS start automatically (hidden) every time you sign in to Windows,
# so the browser extension is always connected. Run once:
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
$startScript = Join-Path $PSScriptRoot 'start-atlas.ps1'
$startup = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startup 'ATLAS.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$startScript`""
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.WindowStyle = 7
$shortcut.Description = 'Start ATLAS (local, fake-money simulation) at sign-in'
$shortcut.Save()
Write-Output "Installed: $shortcutPath"
& $startScript
