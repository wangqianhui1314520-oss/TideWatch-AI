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
echo 1. 设置或替换当前用户的 DeepSeek 密钥（输入不回显）
echo 2. 移除本机保存的潮汐助手密钥
echo 3. 取消
choice /c 123 /n
if errorlevel 3 exit /b
if errorlevel 2 (
  "%TW_PYTHON%" -s -B -X utf8 keyring_local.py --delete
) else (
  "%TW_PYTHON%" -s -B -X utf8 keyring_local.py
)
pause
