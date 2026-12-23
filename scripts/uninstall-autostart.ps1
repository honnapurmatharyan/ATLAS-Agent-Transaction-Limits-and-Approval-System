# Stops ATLAS from starting at sign-in. Does not delete any data.
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'ATLAS.lnk'
if (Test-Path $shortcutPath) { Remove-Item $shortcutPath; Write-Output 'ATLAS will no longer start at sign-in.' }
else { Write-Output 'ATLAS autostart was not installed.' }
