@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Aur Field Notes - Sony Training Pipeline

set "PY_CMD="
py -3 -c "import sys" >nul 2>nul
if not errorlevel 1 set "PY_CMD=py -3"
if not defined PY_CMD (
  python -c "import sys" >nul 2>nul
  if not errorlevel 1 set "PY_CMD=python"
)
if not defined PY_CMD goto :nopython

%PY_CMD% run.py serve --open
if errorlevel 1 pause
exit /b 0

:nopython
echo.
echo 未找到可用的 Python 3。
echo 请先安装 Python 3.9 或更高版本，并勾选 Add python.exe to PATH。
echo 下载地址: https://www.python.org/downloads/
echo.
pause
exit /b 1
