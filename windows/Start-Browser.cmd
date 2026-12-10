@echo off
setlocal
cd /d "%~dp0.."
"%~dp0runtime-x86\python.exe" -c "import sys; sys.path.insert(0, '.'); from sinwa.browser import main; main()"
if errorlevel 1 pause
