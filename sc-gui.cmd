@echo off
setlocal EnableExtensions
chcp 65001 >nul
set "ELECTRON_RUN_AS_NODE="
set "ELECTRON_DISABLE_SANDBOX=1"
set "BUCT_APP_DATA_DIR=%~dp0userdata"

set "APP_EXE="
if exist "%~dp0release\win-unpacked\BUCT-SmartClass.exe" (
  start "" "%~dp0release\win-unpacked\BUCT-SmartClass.exe" %*
  exit /b 0
)
rem 绿色版目录：启动器与 Electron 主程序平铺在根目录；兼容早期版本 app\ 嵌套布局。
for /f "delims=" %%D in ('dir /b /ad /o-d "%~dp0release\BUCT-SmartClass-*-win-x64" 2^>nul') do (
  if not defined APP_EXE if exist "%~dp0release\%%D\BUCT-SmartClass.exe" set "APP_EXE=%~dp0release\%%D\BUCT-SmartClass.exe"
  if not defined APP_EXE if exist "%~dp0release\%%D\app\BUCT-SmartClass.exe" set "APP_EXE=%~dp0release\%%D\app\BUCT-SmartClass.exe"
)
if defined APP_EXE (
  start "" "%APP_EXE%" %*
  exit /b 0
)
for /f "delims=" %%F in ('dir /b /o-d "%~dp0release\BUCT-SmartClass-*-portable.exe" 2^>nul') do (
  if not defined APP_EXE set "APP_EXE=%~dp0release\%%F"
)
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
