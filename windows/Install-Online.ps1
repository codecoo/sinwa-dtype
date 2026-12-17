[CmdletBinding()]
param([switch]$SkipShortcuts)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
& (Join-Path $PSScriptRoot 'Install.ps1') -Meetings -SkipShortcuts:$SkipShortcuts

$Python = Join-Path $env:LOCALAPPDATA 'SinwaDtype\venv\Scripts\python.exe'
$Models = Join-Path $Root 'models'
$Fetcher = Join-Path $Root 'macos\fetch_models.py'
# Fetch both pinned model sets using the same checksum checks as the Mac installer.
& $Python -c 'import runpy,sys; from pathlib import Path; ns=runpy.run_path(sys.argv[1]); ns["checked_copy"](Path(sys.argv[2]) / ".download-source", Path(sys.argv[2]), "x86_64", include_speakers=True)' $Fetcher $Models
if ($LASTEXITCODE -ne 0) { throw 'Model download or verification failed. Run the installer again to retry.' }
Write-Host 'Ready. Start Sinwa from the Start menu or run windows\Start-Sinwa.cmd.'
