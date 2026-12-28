@echo off
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
set "SC_PY=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
if exist "%SC_PY%" (
  "%SC_PY%" "%~dp0smartclass.py" %*
) else (
  python "%~dp0smartclass.py" %*
)
exit /b %ERRORLEVEL%
