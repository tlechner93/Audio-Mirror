@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\install.ps1
pause
