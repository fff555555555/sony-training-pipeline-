@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Aur Field Notes - Tests

set "PY_CMD="
py -3 -c "import sys" >nul 2>nul
if not errorlevel 1 set "PY_CMD=py -3"
if not defined PY_CMD (
  python -c "import sys" >nul 2>nul
  if not errorlevel 1 set "PY_CMD=python"
)
if not defined PY_CMD goto :nopython

set "PYTHONIOENCODING=utf-8"
%PY_CMD% -X utf8 -m unittest discover -s tests -t . -v
pause
exit /b 0

:nopython
echo.
echo 未找到可用的 Python 3。请先安装 Python 3.9 或更高版本。
echo.
pause
exit /b 1
