@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 goto missing_node
where npm.cmd >nul 2>&1
if errorlevel 1 goto missing_node
if not exist "node_modules\.package-lock.json" (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
call npm.cmd start -- %*
if errorlevel 1 goto failed
exit /b 0

:missing_node
echo Install Node.js 24 LTS with npm, then run Start.cmd again.
:failed
pause
exit /b 1
