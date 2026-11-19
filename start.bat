@echo off
setlocal
cd /d "%~dp0"
where python >nul 2>nul
if %errorlevel%==0 (
  python server.py %*
) else (
  where py >nul 2>nul
  if %errorlevel%==0 (
    py -3 server.py %*
  ) else (
    echo Python 3 not found. Install Python 3, or open this folder with any static server.
  )
)
pause
