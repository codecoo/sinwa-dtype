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
Source: "Measure-Storage.ps1"; DestDir: "{app}\windows"; Flags: ignoreversion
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

// Only retire known 0.1.21 build artifacts. Leave locally modified files alone.
procedure RetireArtifact(FileName, Expected: String);
begin
  if FileExists(FileName) then
  begin
    try
      if CompareText(GetSHA256OfFile(FileName), Expected) = 0 then
        if not DeleteFile(FileName) then Log('Old runtime artifact still in use.');
    except
      Log('Could not verify old runtime artifact. Keeping it.');
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Runtime, Qt: String;
begin
  if CurStep = ssPostInstall then
  begin
    Runtime := ExpandConstant('{app}\windows\runtime-x64\');
    Qt := Runtime + 'Lib\site-packages\PySide6\resources\';
    RetireArtifact(Runtime + 'python-3.12.10-amd64.exe', '67b5635e80ea51072b87941312d00ec8927c4db9ba18938f7ad2d27b328b95fb');
    RetireArtifact(Qt + 'qtwebengine_devtools_resources.debug.pak', 'ff8f4dafe34609a7a718b6a0a5a85d5276d972f48a7ccda796a26e315d190e50');
    RetireArtifact(Qt + 'qtwebengine_resources.debug.pak', 'f022ba3422e90551b5a08a8b610c770bad611f2e9e887878097c5f5b1dc3da0a');
    RetireArtifact(Qt + 'qtwebengine_resources_100p.debug.pak', '92ce86175f403820f3d8c7aedd0e875ea16de44c1407aa1c4fd05c0d8ac2767f');
    RetireArtifact(Qt + 'qtwebengine_resources_200p.debug.pak', '8ea74bd87e90b76a3645e947c79a00e1c4b1aba5d11878c5be82c944b67224e7');
    RetireArtifact(Qt + 'v8_context_snapshot.debug.bin', '92474c45cc87f9fd125650ee412273ecdfb09c25f47ca4dc2ae4a0c0735472ce');
  end;
end;
