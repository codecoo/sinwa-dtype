#define AppVersion "0.1.10"

[Setup]
#ifdef Lite
AppId=SinwaDtype.BrowserPreview
AppName=Sinwa Dtype Browser Preview
DefaultDirName={localappdata}\Programs\Sinwa Dtype Browser Preview
ArchitecturesAllowed=x86compatible
OutputBaseFilename=SinwaDtype-{#AppVersion}-windows-browser-setup
#else
AppId=SinwaDtype.WindowsPreview
AppName=Sinwa Dtype Preview
DefaultDirName={localappdata}\Programs\Sinwa Dtype Preview
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=SinwaDtype-{#AppVersion}-windows-x64-offline-setup
#endif
AppVersion={#AppVersion}
PrivilegesRequired=lowest
MinVersion=10.0.17763
OutputDir=..\dist
Compression=lzma2/fast
SolidCompression=yes
SetupIconFile=..\sinwa\web\sinwa.ico

[Files]
Source: "..\sinwa\*"; DestDir: "{app}\sinwa"; Flags: recursesubdirs createallsubdirs ignoreversion; Excludes: "__pycache__,*.pyc"
Source: "..\models\paxa\*"; DestDir: "{app}\models\paxa"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "runtime-x86\*"; DestDir: "{app}\windows\runtime-x86"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "Launch.pyw"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "Start-Browser.cmd"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "README.md"; DestDir: "{app}\windows"; Flags: ignoreversion
#ifndef Lite
Source: "..\models\community-1\*"; DestDir: "{app}\models\community-1"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "runtime-x64\*"; DestDir: "{app}\windows\runtime-x64"; Flags: recursesubdirs createallsubdirs ignoreversion; Excludes: "__pycache__,*.pyc"
Source: "ffmpeg-x64\*"; DestDir: "{app}\windows\ffmpeg-x64"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "Start-Sinwa.cmd"; DestDir: "{app}\windows"; Flags: ignoreversion
Source: "Check-Setup.cmd"; DestDir: "{app}\windows"; Flags: ignoreversion
#endif

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Icons]
#ifdef Lite
Name: "{userprograms}\Sinwa Dtype Browser Preview"; Filename: "{app}\windows\runtime-x86\pythonw.exe"; Parameters: """{app}\windows\Launch.pyw"" browser"; WorkingDir: "{app}"; IconFilename: "{app}\sinwa\web\sinwa.ico"
Name: "{userdesktop}\Sinwa Dtype Browser"; Filename: "{app}\windows\runtime-x86\pythonw.exe"; Parameters: """{app}\windows\Launch.pyw"" browser"; WorkingDir: "{app}"; IconFilename: "{app}\sinwa\web\sinwa.ico"; Tasks: desktopicon
#else
Name: "{userprograms}\Sinwa Dtype Preview\Start"; Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: """{app}\windows\Launch.pyw"" desktop"; WorkingDir: "{app}"; IconFilename: "{app}\sinwa\web\sinwa.ico"
Name: "{userdesktop}\Sinwa Dtype"; Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: """{app}\windows\Launch.pyw"" desktop"; WorkingDir: "{app}"; IconFilename: "{app}\sinwa\web\sinwa.ico"; Tasks: desktopicon
Name: "{userprograms}\Sinwa Dtype Preview\Check Setup"; Filename: "{app}\windows\Check-Setup.cmd"; WorkingDir: "{app}"
Name: "{userprograms}\Sinwa Dtype Preview\Start in browser"; Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: """{app}\windows\Launch.pyw"" desktop --browser"; WorkingDir: "{app}"
#endif

[Run]
#ifdef Lite
Filename: "{app}\windows\runtime-x86\pythonw.exe"; Parameters: """{app}\windows\Launch.pyw"" browser"; Description: "Open Sinwa Dtype in your browser"; Flags: postinstall skipifsilent shellexec nowait
#else
Filename: "{app}\windows\runtime-x64\pythonw.exe"; Parameters: """{app}\windows\Launch.pyw"" desktop"; Description: "Start Sinwa Dtype"; Flags: postinstall skipifsilent shellexec nowait
#endif
