@echo off
setlocal
cd /d "%~dp0"
title Student Dashboard

echo Student Dashboard - starting (this window closes by itself when the dashboard is ready)
echo.

rem npm is always called as npm.cmd: where PowerShell blocks npm.ps1, plain "npm" can fail.

where node >nul 2>nul
if errorlevel 1 goto nonode
where npm.cmd >nul 2>nul
if errorlevel 1 goto nonpm
set NODE_MAJOR=
for /f "delims=" %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODE_MAJOR=%%v
if not defined NODE_MAJOR goto nonode
if %NODE_MAJOR% LSS 22 goto oldnode

rem --- already running? then just open it ---
netstat -ano | findstr /r /c:":5173 .*LISTENING" >nul 2>nul
if not errorlevel 1 goto alreadyup

if not exist "node_modules" (
  echo First run: installing the packages. This takes a minute and needs the internet once.
  call npm.cmd install
  if errorlevel 1 goto failed
  echo.
)

echo Reading the course files in data\courses ...
call npm.cmd run data
if errorlevel 1 goto databad
echo.

echo Starting the dashboard in the background ...
if exist server.log del server.log >nul 2>nul
powershell -NoProfile -Command "Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','npm.cmd run dev > server.log 2>&1' -WorkingDirectory '%~dp0' -WindowStyle Hidden"
if errorlevel 1 goto failed

set TRIES=0
:wait
ping -n 2 127.0.0.1 >nul
netstat -ano | findstr /r /c:":5173 .*LISTENING" >nul 2>nul
if not errorlevel 1 goto ready
set /a TRIES+=1
if %TRIES% LSS 40 goto wait
goto noserver

:ready
start "" http://localhost:5173
echo The dashboard is open in your browser. To stop it, double-click stop.bat.
ping -n 4 127.0.0.1 >nul
exit /b 0

:alreadyup
start "" http://localhost:5173
echo The dashboard was already running. Opened it in your browser. To stop it, double-click stop.bat.
ping -n 4 127.0.0.1 >nul
exit /b 0

:noserver
echo The dashboard did not start. The details are in the file server.log in this folder (last lines below).
echo.
if exist server.log powershell -NoProfile -Command "Get-Content -Tail 15 server.log"
echo.
pause
exit /b 1

:nonode
echo Node.js 22 was not found on this computer. Install it from https://nodejs.org/ then double-click this file again.
echo.
pause
exit /b 1

:nonpm
echo npm was not found next to Node. Reinstall Node 22 from https://nodejs.org/ (it includes npm) then double-click this file again.
echo.
pause
exit /b 1

:oldnode
echo This needs Node.js 22 or newer, and this computer has a different version. Install Node 22 from https://nodejs.org/ then double-click this file again.
node -v
echo.
pause
exit /b 1

:databad
echo The course files in data\courses\ could not be read. The message above says which file and why.
echo Fix that file (or move it out of the folder) and double-click this file again.
echo.
pause
exit /b 1

:failed
echo A step above failed. Read the message above, then press any key to close.
pause
exit /b 1
