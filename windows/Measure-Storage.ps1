# Standalone, read-only. Does not require an installed Sinwa or Python.
[CmdletBinding()]
param(
    [string]$AppDirectory = (Join-Path $env:LOCALAPPDATA 'Programs\Sinwa Dtype Preview'),
    [string]$Installer
)
$ErrorActionPreference = 'Stop'
$DataDirectory = Join-Path $env:LOCALAPPDATA 'SinwaDtype'

function Measure-SinwaTree {
    param([string]$Group, [string]$Directory)
    $Bytes = 0L
    $Files = 0
    $Skipped = 0
    $Pending = New-Object 'System.Collections.Generic.Stack[string]'
    if (Test-Path -LiteralPath $Directory -PathType Container) { $Pending.Push($Directory) }
    while ($Pending.Count) {
        try {
            $Folder = Get-Item -LiteralPath $Pending.Pop() -Force
            if ($Folder.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                $Skipped++
                continue
            }
            foreach ($Item in $Folder.GetFileSystemInfos()) {
                if ($Item.Attributes -band [IO.FileAttributes]::ReparsePoint) { $Skipped++ }
                elseif ($Item -is [IO.DirectoryInfo]) { $Pending.Push($Item.FullName) }
                else { $Bytes += $Item.Length; $Files++ }
            }
        } catch {
            $Skipped++
        }
    }
    [pscustomobject]@{Group=$Group; Files=$Files; MiB=[Math]::Round($Bytes / 1MB, 2); Skipped=$Skipped}
}

if ($Installer) {
    $File = Get-Item -LiteralPath $Installer
    if ($File.PSIsContainer) { throw 'Specify the installer file.' }
    Write-Host "Installer MiB: $([Math]::Round($File.Length / 1MB, 2))"
    Write-Host "SHA-256: $((Get-FileHash -Algorithm SHA256 -LiteralPath $File.FullName).Hash)"
}
$Volume = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($AppDirectory))
if ($Volume -match '^[a-zA-Z]:') {
    $Drive = [IO.DriveInfo]::new($Volume)
    Write-Host "Free on application drive (MiB): $([Math]::Floor($Drive.AvailableFreeSpace / 1MB))"
}
Measure-SinwaTree 'Application total' $AppDirectory
Measure-SinwaTree '  Private Python' (Join-Path $AppDirectory 'windows\runtime-x64')
Measure-SinwaTree '  Bundled models' (Join-Path $AppDirectory 'models')
Measure-SinwaTree '  FFmpeg' (Join-Path $AppDirectory 'windows\ffmpeg-x64')
Measure-SinwaTree '  Bytecode cache' (Join-Path $AppDirectory 'windows\sinwa-bytecode')
Measure-SinwaTree 'Local data total' $DataDirectory
foreach ($Name in 'webview','webview-qt','webview-recovery-6','asr','huggingface','pythainlp','temp','venv') {
    Measure-SinwaTree "  $Name" (Join-Path $DataDirectory $Name)
}
if ($env:SINWA_ASR_DIR) {
    Measure-SinwaTree 'Custom ASR location' $env:SINWA_ASR_DIR
}
