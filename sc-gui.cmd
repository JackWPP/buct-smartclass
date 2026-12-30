@echo off
setlocal EnableExtensions
chcp 65001 >nul
set "ELECTRON_RUN_AS_NODE="

rem 1. 优先启动已安装版本（保持纯净环境，不强制关闭沙箱或覆盖 userData）。
if exist "%LOCALAPPDATA%\Programs\BUCT SmartClass\BUCT-SmartClass.exe" (
  start "" /D "%LOCALAPPDATA%\Programs\BUCT SmartClass" "%LOCALAPPDATA%\Programs\BUCT SmartClass\BUCT-SmartClass.exe" %*
  exit /b 0
)
if exist "%ProgramFiles%\BUCT SmartClass\BUCT-SmartClass.exe" (
  start "" /D "%ProgramFiles%\BUCT SmartClass" "%ProgramFiles%\BUCT SmartClass\BUCT-SmartClass.exe" %*
  exit /b 0
)
if defined ProgramFiles(x86) if exist "%ProgramFiles(x86)%\BUCT SmartClass\BUCT-SmartClass.exe" (
  start "" /D "%ProgramFiles(x86)%\BUCT SmartClass" "%ProgramFiles(x86)%\BUCT SmartClass\BUCT-SmartClass.exe" %*
  exit /b 0
)

rem 2. 其次启动 release\ 中的便携版 EXE（保持纯净环境，仅清除 ELECTRON_RUN_AS_NODE）。
set "APP_EXE="
for /f "delims=" %%F in ('dir /b /o-d "%~dp0release\BUCT-SmartClass-*-portable.exe" 2^>nul') do (
  if not defined APP_EXE set "APP_EXE=%~dp0release\%%F"
)
if defined APP_EXE (
  start "" "%APP_EXE%" %*
  exit /b 0
)
if exist "%~dp0release\win-unpacked\BUCT-SmartClass.exe" (
  start "" /D "%~dp0release\win-unpacked" "%~dp0release\win-unpacked\BUCT-SmartClass.exe" %*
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

rem 3. 最后回退到开发态 Electron（使用仓库内 userdata）。
if exist "%~dp0desktop\node_modules\electron\dist\electron.exe" (
  set "BUCT_APP_DATA_DIR=%~dp0userdata"
  start "" /D "%~dp0desktop" "%~dp0desktop\node_modules\electron\dist\electron.exe" "%~dp0desktop" %*
  exit /b 0
)

echo [BUCT SmartClass] Packaged app not found.
echo Run: cd desktop ^&^& npm install ^&^& npm run dist:win
echo Or launch development mode: cd desktop ^&^& npm start
exit /b 1
