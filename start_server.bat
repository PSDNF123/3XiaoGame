@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PORT=8080
if not "%~1"=="" set PORT=%~1
echo Starting 我在修仙界开小卖铺 standalone server (preferred port %PORT%)...
where py >nul 2>&1
if %errorlevel%==0 (
  py serve.py %PORT% --open
  goto :eof
)
where python >nul 2>&1
if %errorlevel%==0 (
  python serve.py %PORT% --open
  goto :eof
)
echo [Error] Python (py / python) was not found. You can also serve this folder with any static HTTP server (e.g. npx serve -l %PORT%).
pause
