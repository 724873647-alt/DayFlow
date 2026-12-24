@echo off
setlocal
cd /d "%~dp0" || exit /b 1
node android-preview/personal.mjs
set "result=%errorlevel%"
pause
exit /b %result%
