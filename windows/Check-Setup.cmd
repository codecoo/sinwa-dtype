@echo off
setlocal
set "PYTHONUTF8=1"
cd /d "%~dp0.."
set "PYTHONHOME=%~dp0runtime-x64"
set "PYTHONPYCACHEPREFIX=%~dp0sinwa-bytecode"
set "PYTHONNOUSERSITE=1"
set "PATH=%~dp0ffmpeg-x64\bin;%PATH%"
"%~dp0runtime-x64\python.exe" -m sinwa.check_setup
pause
