@echo off
setlocal
set "PYTHONUTF8=1"
cd /d "%~dp0.."
if exist "%~dp0runtime-x64\python.exe" (
    set "PYTHONHOME=%~dp0runtime-x64"
    set "PYTHONPYCACHEPREFIX=%~dp0sinwa-bytecode"
    set "PYTHONNOUSERSITE=1"
    set "PATH=%~dp0ffmpeg-x64\bin;%PATH%"
    "%~dp0runtime-x64\python.exe" -m sinwa.windows
) else (
    "%LOCALAPPDATA%\SinwaDtype\venv\Scripts\python.exe" -m sinwa.windows
)
if errorlevel 1 pause
