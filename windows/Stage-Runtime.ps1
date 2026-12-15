$ErrorActionPreference = 'Stop'
$Target = Join-Path $PSScriptRoot 'runtime-x64'
$Base = python -c "import struct,sys; assert sys.version_info[:2]==(3,12) and struct.calcsize('P')==8; print(sys.base_prefix)"
if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 x64 is required on the build runner.' }
$Packages = Join-Path $env:LOCALAPPDATA 'SinwaDtype\venv\Lib\site-packages'
if (-not (Test-Path (Join-Path $Packages 'torch'))) { throw 'Build environment has no PyTorch.' }
if (Test-Path -LiteralPath $Target) {
    if ((Get-Item -LiteralPath $Target).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'The generated runtime directory must not be a reparse point.'
    }
    Remove-Item -LiteralPath $Target -Recurse -Force
}
New-Item -ItemType Directory -Path $Target -Force | Out-Null
Get-ChildItem -LiteralPath $Base -Force | Where-Object Name -ne 'Lib' |
    Copy-Item -Destination $Target -Recurse -Force
# Use only the build virtual environment's distributions, not the base Python's tooling wheels.
$Library = Join-Path $Target 'Lib'
New-Item -ItemType Directory -Path $Library | Out-Null
Get-ChildItem -LiteralPath (Join-Path $Base 'Lib') -Force | Where-Object Name -ne 'site-packages' |
    Copy-Item -Destination $Library -Recurse -Force
$Site = Join-Path $Library 'site-packages'
New-Item -ItemType Directory -Path $Site -Force | Out-Null
Copy-Item -Path (Join-Path $Packages '*') -Destination $Site -Recurse -Force
if (-not (Test-Path (Join-Path $Target 'tcl'))) { throw 'Bundled Python has no Tcl/Tk runtime.' }
python (Join-Path $PSScriptRoot 'license-inventory.py') $Site (Join-Path $Target 'THIRD-PARTY-INVENTORY.json')
if ($LASTEXITCODE -ne 0) { throw 'Could not inventory the staged Python packages.' }
python (Join-Path $PSScriptRoot 'native-inventory.py') $PSScriptRoot (Join-Path $Target 'NATIVE-INVENTORY.json')
if ($LASTEXITCODE -ne 0) { throw 'Could not inventory the staged FFmpeg and Qt files.' }
