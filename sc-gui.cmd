@echo off
setlocal EnableExtensions
chcp 65001 >nul
set "ELECTRON_RUN_AS_NODE="

set "APP_EXE="
for %%F in ("%~dp0release\BUCT-SmartClass-*-portable.exe") do set "APP_EXE=%%~fF"
if defined APP_EXE (
  start "" "%APP_EXE%" %*
  exit /b 0
)

if exist "%~dp0desktop\node_modules\electron\dist\electron.exe" (
  start "" "%~dp0desktop\node_modules\electron\dist\electron.exe" "%~dp0desktop" %*
  exit /b 0
)

echo [BUCT SmartClass] Packaged app not found.
echo Run: cd desktop ^&^& npm install ^&^& npm run dist
echo Or launch development mode: cd desktop ^&^& npm start
exit /b 1
