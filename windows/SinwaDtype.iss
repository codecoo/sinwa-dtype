#define AppVersion "0.1.0"

[Setup]
AppId=SinwaDtype.WindowsPreview
AppName=Sinwa Dtype Preview
AppVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\Sinwa Dtype Preview
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.22000
OutputDir=..\dist
OutputBaseFilename=SinwaDtype-{#AppVersion}-windows-x64-setup
Compression=lzma2
SolidCompression=yes
UninstallDisplayName=Sinwa Dtype Preview

[Files]
Source: "..\sinwa\*"; DestDir: "{app}\sinwa"; Flags: recursesubdirs createallsubdirs ignoreversion; Excludes: "__pycache__,*.pyc"
Source: "..\requirements*.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "Install.ps1"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "*.cmd"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "README.md"; DestDir: "{app}\windows"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\Sinwa Dtype Preview\Start"; Filename: "{app}\windows\Start-Sinwa.cmd"; WorkingDir: "{app}"
Name: "{userprograms}\Sinwa Dtype Preview\Install dependencies"; Filename: "{app}\windows\Install.cmd"
Name: "{userprograms}\Sinwa Dtype Preview\Connect Hugging Face"; Filename: "{app}\windows\Setup-Models.cmd"

[Run]
Filename: "{app}\windows\Install.cmd"; Description: "Install Python dependencies (requires Python 3.12 and FFmpeg)"; Flags: postinstall skipifsilent shellexec; Parameters: "-SkipShortcuts"
