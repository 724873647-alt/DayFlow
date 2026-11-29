@echo off
setlocal
cd /d "%~dp0"
title DayFlow - close this window to stop
if not exist ".env" (
  echo Missing .env
  pause
  exit /b 1
)
if not exist "node_modules\.bin\concurrently.cmd" (
  echo Dependencies missing. Run npm.cmd install first.
  pause
  exit /b 1
)
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js not found.
  pause
  exit /b 1
)
powershell -NoProfile -Command "if (Get-NetTCPConnection -State Listen -LocalPort 3001,5173 -ErrorAction SilentlyContinue) { exit 1 }"
if errorlevel 1 (
  echo Port 3001 or 5173 already in use. Stop previous DayFlow windows first.
  pause
  exit /b 1
)
start "" /min powershell -NoProfile -Command "for ($i=0; $i -lt 60; $i++) { try { $null=Invoke-WebRequest -UseBasicParsing 'http://localhost:5173' -TimeoutSec 2; $null=Invoke-WebRequest -UseBasicParsing 'http://localhost:3001/api/health' -TimeoutSec 2; Start-Process 'http://localhost:5173'; exit } catch { Start-Sleep -Seconds 1 } }"
node "%~dp0scripts\windows-launcher.cjs"
echo DayFlow stopped.
pause
