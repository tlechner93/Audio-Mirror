@echo off
rem Double-click to start OBD Mirror Sync. Needs Python 3 from python.org or the Microsoft Store.
cd /d "%~dp0"
where py >nul 2>nul && (py -3 obd_mirror_sync.py %*) || (python obd_mirror_sync.py %*)
pause
