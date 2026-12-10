@echo off
setlocal
set "PYTHONUTF8=1"
cd /d "%~dp0.."
set "HF_HOME=%LOCALAPPDATA%\SinwaDtype\huggingface"
set "VENV=%LOCALAPPDATA%\SinwaDtype\venv\Scripts"
"%VENV%\hf.exe" auth login
if errorlevel 1 exit /b %errorlevel%
"%VENV%\python.exe" -m sinwa.models %*
pause
