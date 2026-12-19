@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
title Sentinel 01
"runtime\python.exe" -X utf8 -s -B server.py --open %*
if errorlevel 1 pause
