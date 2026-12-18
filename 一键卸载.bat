@echo off
chcp 65001 >nul
echo ============================================
echo   OpenAE Copilot - Windows 一键卸载程序
echo ============================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\uninstall-win.ps1"
echo.
pause
