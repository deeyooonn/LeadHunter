@echo off
cd /d "%~dp0"
if not exist node_modules call npm ci
if errorlevel 1 goto failed
if not exist .next\BUILD_ID call npm run build
if errorlevel 1 goto failed
echo Open http://127.0.0.1:3310 in your browser.
echo Keep this window open while using LeadHunter. Press Ctrl+C to stop.
call npm run start:local
if errorlevel 1 goto failed
exit /b 0
:failed
echo LeadHunter could not start. Check the error above. If port 3310 is in use, open the existing app.
pause
exit /b 1
