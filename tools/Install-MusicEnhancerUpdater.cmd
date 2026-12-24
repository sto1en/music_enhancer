@echo off
setlocal
powershell.exe -NoProfile -File "%~dp0install_native_updater.ps1" %*
if errorlevel 1 (echo Updater registration failed. & pause & exit /b 1)
pause
