[CmdletBinding()]
param([switch]$Meetings, [switch]$SkipShortcuts)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$AppData = Join-Path $env:LOCALAPPDATA 'SinwaDtype'
$Venv = Join-Path $AppData 'venv'
$Python = Join-Path $Venv 'Scripts\python.exe'
if ($env:OS -ne 'Windows_NT' -or -not [Environment]::Is64BitOperatingSystem) {
    throw 'Native dictation requires Windows x64.'
}
if (-not (Get-Command py -ErrorAction SilentlyContinue)) {
    throw 'Install Python 3.12 x64 from python.org with the Python launcher, then run Install again.'
}
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    throw 'Install FFmpeg and reopen PowerShell so ffmpeg.exe is available on PATH.'
}
function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE" }
}
if (-not (Test-Path $Python)) {
    Invoke-Checked 'py' @('-3.12', '-m', 'venv', $Venv)
}
Invoke-Checked $Python @('-c', 'import struct; assert struct.calcsize("P") == 8, "Install 64-bit Python 3.12 for native dictation"')
Invoke-Checked $Python @('-m', 'pip', 'install', '--upgrade', 'pip==26.3')
Invoke-Checked $Python @('-m', 'pip', 'install', '--index-url', 'https://download.pytorch.org/whl/cpu', 'torch==2.11.0', 'torchaudio==2.11.0')
# Resolve these runtime wheels from the exact Windows artifacts audited for the offline build.
Invoke-Checked $Python @('-m', 'pip', 'install', '--force-reinstall', '--no-deps', '--only-binary=:all:', '--require-hashes', '-r', (Join-Path $PSScriptRoot 'qt-wheels.txt'))
$Requirements = @('-r', (Join-Path $Root 'requirements-windows.txt'))
if ($Meetings) { $Requirements += @('-r', (Join-Path $Root 'requirements-meetings.txt')) }
Invoke-Checked $Python (@('-m','pip','install') + $Requirements)
Invoke-Checked $Python @('-m', 'pip', 'check')
if (-not $SkipShortcuts) {
    $Programs = [Environment]::GetFolderPath('Programs')
    $Shell = New-Object -ComObject WScript.Shell
    $Shortcut = $Shell.CreateShortcut((Join-Path $Programs 'Sinwa Dtype Preview.lnk'))
    $Shortcut.TargetPath = Join-Path $Venv 'Scripts\pythonw.exe'
    $Shortcut.Arguments = '-X utf8 -m sinwa.windows'
    $Shortcut.WorkingDirectory = $Root
    $Shortcut.Description = 'Sinwa Dtype Windows Preview'
    $Shortcut.Save()
}
Write-Host 'Installed. Run windows\Setup-Models.cmd once, then windows\Start-Sinwa.cmd.'
