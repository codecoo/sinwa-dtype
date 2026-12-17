#define AppVersion "0.1.21"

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
Compression=lzma2/max
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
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

[UninstallDelete]
; Only the private interpreter's generated cache belongs to this installer.
Type: filesandordirs; Name: "{app}\windows\sinwa-bytecode"
Type: dirifempty; Name: "{localappdata}\SinwaDtype\temp"
Type: dirifempty; Name: "{localappdata}\SinwaDtype"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Icons]
Name: "{userprograms}\Sinwa Dtype Preview\Start"; Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: "-X utf8 -X ""pycache_prefix={app}\windows\sinwa-bytecode"" ""{app}\windows\Launch.pyw"""; WorkingDir: "{app}"; IconFilename: "{app}\sinwa\web\sinwa.ico"
Name: "{userdesktop}\Sinwa Dtype"; Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: "-X utf8 -X ""pycache_prefix={app}\windows\sinwa-bytecode"" ""{app}\windows\Launch.pyw"""; WorkingDir: "{app}"; IconFilename: "{app}\sinwa\web\sinwa.ico"; Tasks: desktopicon
Name: "{userprograms}\Sinwa Dtype Preview\Check Setup"; Filename: "{app}\windows\Check-Setup.cmd"; WorkingDir: "{app}"

[Run]
Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: "-X utf8 -X ""pycache_prefix={app}\windows\sinwa-bytecode"" ""{app}\windows\Launch.pyw"""; Description: "Start Sinwa Dtype"; Flags: postinstall skipifsilent shellexec nowait

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Destination, DataRoot: String;
begin
  Result := '';
  Destination := AddBackslash(ExpandFileName(ExpandConstant('{app}')));
  DataRoot := AddBackslash(ExpandFileName(ExpandConstant('{localappdata}\SinwaDtype')));
  if (Pos(Lowercase(DataRoot), Lowercase(Destination)) = 1) or
     (Pos(Lowercase(Destination), Lowercase(DataRoot)) = 1) then
    Result := 'Choose a separate program folder outside the SinwaDtype data directory.';
end;
