#define AppVersion "0.1.19"

[Setup]
AppId=SinwaDtype.WindowsPreview
AppName=Sinwa Dtype Preview
DefaultDirName={localappdata}\Programs\Sinwa Dtype Preview
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=SinwaDtype-{#AppVersion}-windows-x64-offline-setup
AppVersion={#AppVersion}
PrivilegesRequired=lowest
MinVersion=10.0.17763
OutputDir=..\dist
Compression=lzma2/normal
SolidCompression=yes
SetupIconFile=..\sinwa\web\sinwa.ico

[Files]
Source: "..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\THIRD_PARTY_NOTICES.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\sinwa\*"; DestDir: "{app}\sinwa"; Flags: recursesubdirs createallsubdirs ignoreversion; Excludes: "__pycache__,*.pyc,\web\paxa\*"
Source: "..\models\paxa\*"; DestDir: "{app}\models\paxa"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "Launch.pyw"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "README.md"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "qt-wheels.txt"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "licenses\*.txt"; DestDir: "{app}\windows\licenses"; Flags: ignoreversion
Source: "..\models\community-1\*"; DestDir: "{app}\models\community-1"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "runtime-x64\*"; DestDir: "{app}\windows\runtime-x64"; Flags: recursesubdirs createallsubdirs ignoreversion; Excludes: "__pycache__,*.pyc,\Doc\*,\Lib\test\*,\Tools\*,\include\*,\libs\*"
Source: "ffmpeg-x64\*"; DestDir: "{app}\windows\ffmpeg-x64"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "Start-Sinwa.cmd"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "Check-Setup.cmd"; DestDir: "{app}\windows"; Flags: ignoreversion

[InstallDelete]
Type: files; Name: "{userprograms}\Sinwa Dtype Preview\Start in browser.lnk"
Type: files; Name: "{userprograms}\Sinwa Dtype Preview\Start Browser Mode.lnk"
Type: files; Name: "{app}\windows\Start-Browser.cmd"
Type: files; Name: "{app}\sinwa\browser.py"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Icons]
Name: "{userprograms}\Sinwa Dtype Preview\Start"; Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: "-X utf8 ""{app}\windows\Launch.pyw"""; WorkingDir: "{app}"; IconFilename: "{app}\sinwa\web\sinwa.ico"
Name: "{userdesktop}\Sinwa Dtype"; Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: "-X utf8 ""{app}\windows\Launch.pyw"""; WorkingDir: "{app}"; IconFilename: "{app}\sinwa\web\sinwa.ico"; Tasks: desktopicon
Name: "{userprograms}\Sinwa Dtype Preview\Check Setup"; Filename: "{app}\windows\Check-Setup.cmd"; WorkingDir: "{app}"

[Run]
Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: "-X utf8 ""{app}\windows\Launch.pyw"""; Description: "Start Sinwa Dtype"; Flags: postinstall skipifsilent shellexec nowait
