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
python (Join-Path $PSScriptRoot 'stage_runtime.py') $Base $Packages $Target
if ($LASTEXITCODE -ne 0) { throw 'Could not stage the private runtime.' }
$Site = Join-Path $Target 'Lib\site-packages'
if (-not (Test-Path (Join-Path $Target 'tcl'))) { throw 'Bundled Python has no Tcl/Tk runtime.' }
python (Join-Path $PSScriptRoot 'license-inventory.py') $Site (Join-Path $Target 'THIRD-PARTY-INVENTORY.json')
if ($LASTEXITCODE -ne 0) { throw 'Could not inventory the staged Python packages.' }
python (Join-Path $PSScriptRoot 'native-inventory.py') $PSScriptRoot (Join-Path $Target 'NATIVE-INVENTORY.json')
if ($LASTEXITCODE -ne 0) { throw 'Could not inventory the staged FFmpeg and Qt files.' }
