@echo off
setlocal
title ChangeScope - Start
cd /d "%~dp0" || exit /b 1
where node.exe >nul 2>&1
if errorlevel 1 (
  echo ChangeScope needs Node.js with npm. Install Node.js 24 from https://nodejs.org/ and try again.
  pause
  exit /b 1
)
node.exe scripts\launcher.mjs start
if errorlevel 1 (
  pause
  exit /b 1
)
exit /b 0
