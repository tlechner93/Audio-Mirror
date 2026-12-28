@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js from https://nodejs.org first. & pause & exit /b 1)
if not exist .env node setup.js
start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:3000"
node --env-file-if-exists=.env server.js
pause
