@echo off
setlocal
cd /d "%~dp0.."
"%LOCALAPPDATA%\SinwaDtype\venv\Scripts\python.exe" -m sinwa.windows
if errorlevel 1 pause
