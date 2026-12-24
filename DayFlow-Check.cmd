@echo off
setlocal
cd /d "%~dp0" || exit /b 1
call npm.cmd run check:local
set "result=%errorlevel%"
echo.
pause
exit /b %result%
