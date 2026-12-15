$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Target = Join-Path $PSScriptRoot 'runtime-x64'
$Base = python -c "import struct,sys; assert sys.version_info[:2]==(3,12) and struct.calcsize('P')==8; print(sys.base_prefix)"
if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 x64 is required on the build runner.' }
$Packages = Join-Path $env:LOCALAPPDATA 'SinwaDtype\venv\Lib\site-packages'
if (-not (Test-Path (Join-Path $Packages 'torch'))) { throw 'Build environment has no PyTorch.' }
New-Item -ItemType Directory -Path $Target -Force | Out-Null
Copy-Item -Path (Join-Path $Base '*') -Destination $Target -Recurse -Force
$Site = Join-Path $Target 'Lib\site-packages'
New-Item -ItemType Directory -Path $Site -Force | Out-Null
Copy-Item -Path (Join-Path $Packages '*') -Destination $Site -Recurse -Force
if (-not (Test-Path (Join-Path $Target 'tcl'))) { throw 'Bundled Python has no Tcl/Tk runtime.' }
python (Join-Path $PSScriptRoot 'license-inventory.py') $Site (Join-Path $Target 'THIRD-PARTY-INVENTORY.json')
if ($LASTEXITCODE -ne 0) { throw 'Could not inventory the staged Python packages.' }
python (Join-Path $PSScriptRoot 'native-inventory.py') $PSScriptRoot (Join-Path $Target 'NATIVE-INVENTORY.json')
if ($LASTEXITCODE -ne 0) { throw 'Could not inventory the staged FFmpeg and Qt files.' }
