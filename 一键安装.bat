@echo off
chcp 65001 >nul
echo ============================================
echo   OpenAE Copilot - Windows 一键安装程序
echo   适配 Adobe After Effects 2025 ~ 2027+
echo ============================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-win.ps1"
echo.
pause
