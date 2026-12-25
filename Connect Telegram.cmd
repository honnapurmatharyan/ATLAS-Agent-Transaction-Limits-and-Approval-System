@echo off
cd /d "%~dp0"
"backend\.venv\Scripts\python.exe" "scripts\connect_telegram.py"
echo.
pause
