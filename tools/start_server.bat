@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0.."
set "PYTHONIOENCODING=utf-8"

python -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
if not errorlevel 1 goto run_python
py -3 -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
if not errorlevel 1 goto run_py

echo 启动环境自检 · 必须项
echo   [缺失或版本过低] Python 3.11 或更新版本
echo   请从 python.org 安装支持的 Python，并确保 python 或 py 命令可用。
set "result=2"
goto finish

:run_python
python -u server.py %*
set "result=%errorlevel%"
goto finish

:run_py
py -3 -u server.py %*
set "result=%errorlevel%"

:finish
if not "%result%"=="0" if defined WORKBENCH_STARTUP_RESULT (
  >"%WORKBENCH_STARTUP_RESULT%" echo %result%
)
exit /b %result%
