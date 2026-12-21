@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "PORT=8020"
set "PY="
where python >nul 2>nul && set "PY=python"
if not defined PY ( where py >nul 2>nul && set "PY=py -3" )
if not defined PY (
  echo Python 3 not found. Install Python 3, or open this folder with any static server.
  pause
  exit /b 1
)

echo 启动中国实时气象与空气质量监测大屏（端口 %PORT%）...
start "WeatherBigScreenServer" /min %PY% server.py --port %PORT% %*
timeout /t 2 /nobreak >nul

set "URL=http://127.0.0.1:%PORT%/"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"

if exist "%EDGE%" (
  start "" "%EDGE%" --app=%URL% --start-fullscreen
) else if exist "%CHROME%" (
  start "" "%CHROME%" --app=%URL% --start-fullscreen
) else (
  start "" "%URL%"
)

echo.
echo 大屏已打开：%URL%
echo 快捷键：[A] AI 气象助手   [L] 自动定位   [Esc] 返回全国/关闭抽屉   [R] 刷新实况   [F] 全屏
echo 关闭本窗口可停止后台服务，或按任意键立即停止...
pause >nul
taskkill /fi "WINDOWTITLE eq WeatherBigScreenServer*" /t /f >nul 2>nul
