@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "PY="
where python >nul 2>nul && set "PY=python"
if not defined PY ( where py >nul 2>nul && set "PY=py -3" )
if not defined PY (
  echo 未检测到 Python 3，请先安装 Python 3.9+ 后再打包。
  pause
  exit /b 1
)

if not exist ".build_venv\Scripts\python.exe" (
  echo [1/3] 正在创建独立打包虚拟环境 .build_venv ...
  %PY% -m venv .build_venv
  if errorlevel 1 (
    echo 创建虚拟环境失败。
    pause
    exit /b 1
  )
)

echo [2/3] 正在安装/校验 PyInstaller 与 pywebview ...
".build_venv\Scripts\python.exe" -m pip install --upgrade --quiet pip pyinstaller pywebview
if errorlevel 1 (
  echo 依赖安装失败，请检查网络连接（可重试或配置国内镜像源）。
  pause
  exit /b 1
)

echo [3/3] 正在生成独立桌面软件 dist\中国气象监测平台.exe ...
".build_venv\Scripts\python.exe" build_exe.py
if errorlevel 1 (
  echo 打包失败，请查看上方报错信息。
  pause
  exit /b 1
)

echo.
echo ====================================================================
echo 打包成功！独立软件位于：dist\中国气象监测平台.exe
echo 如需启用小米 MiMo AI 助手，请把你的 .env 复制到 dist\ 目录同级即可
echo （打包过程不会把你的私钥写进 .exe，可放心分享给他人）。
echo ====================================================================
explorer /select,"%cd%\dist\中国气象监测平台.exe"
pause
