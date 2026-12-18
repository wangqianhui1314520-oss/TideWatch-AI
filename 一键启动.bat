@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
set "TW_PYTHON=.venv\Scripts\python.exe"
if not exist "%TW_PYTHON%" set "TW_PYTHON=runtime\python.exe"
if not exist "%TW_PYTHON%" (
  echo 请先按 README.md 安装运行环境，或按说明直接使用 Python 启动。
  pause
  exit /b 1
)
title TideWatch AI
if not defined TIDE_PORT set TIDE_PORT=18191
echo 潮汐 AI 正在启动。演示期间请保留本窗口，按 Ctrl+C 结束服务。
echo 若浏览器未打开，请访问 http://127.0.0.1:%TIDE_PORT%/
"%TW_PYTHON%" -s -B -X utf8 "server.py" --open
if errorlevel 1 (
  echo 请确认文件完整、端口未被占用，或使用新目录重新解压。
  pause
  exit /b 1
)

