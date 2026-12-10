@echo off
setlocal
cd /d "%~dp0"
set FOUND=
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":5173 .*LISTENING"') do (
  taskkill /PID %%p /T /F >nul 2>nul
  set FOUND=1
)
if defined FOUND (
  echo The dashboard has been stopped.
) else (
  echo The dashboard was not running.
)
ping -n 4 127.0.0.1 >nul
exit /b 0
