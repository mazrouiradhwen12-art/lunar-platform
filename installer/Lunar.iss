#define AppName "Lunar"
#ifndef AppVersion
  #define AppVersion "2.0.0"
#endif
#define AppPublisher "Lunar"
#define AppExeName "Lunar.exe"

[Setup]
AppId={{B1A34D19-7A80-4D7B-8B68-5A1D4B89C1F2}
AppName={#AppName}
AppVersion={#AppVersion}
VersionInfoVersion={#AppVersion}.0
VersionInfoProductVersion={#AppVersion}.0
VersionInfoProductTextVersion={#AppVersion}
AppPublisher={#AppPublisher}
LicenseFile=Lunar-Terms.txt
AppPublisherURL=https://github.com/mazrouiradhwen12-art/lunar-platform
AppSupportURL=https://github.com/mazrouiradhwen12-art/lunar-platform/issues
AppUpdatesURL=https://github.com/mazrouiradhwen12-art/lunar-platform/releases
DefaultDirName={localappdata}\Programs\Lunar
DefaultGroupName=Lunar
UninstallDisplayIcon={app}\{#AppExeName}
OutputDir=..\release
OutputBaseFilename=Lunar-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
MinVersion=10.0.17763
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
CloseApplications=yes
RestartApplications=no
Uninstallable=yes
SetupLogging=yes

[Languages]
Name: "italian"; MessagesFile: "compiler:Languages\Italian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Crea un collegamento sul desktop"; GroupDescription: "Collegamenti aggiuntivi:"; Flags: unchecked

[InstallDelete]
; The program directory contains only Lunar binaries. User preferences remain outside it.
Type: filesandordirs; Name: "{app}\*"

[Files]
Source: "..\artifacts\win-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\Lunar"; Filename: "{app}\{#AppExeName}"
Name: "{userdesktop}\Lunar"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon
 
[Registry]
Root: HKCU; Subkey: "Software\Classes\lunar"; ValueType: string; ValueName: ""; ValueData: "URL:Lunar Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\lunar"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\lunar\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#AppExeName}"" ""%1"""

[Run]
Filename: "{app}\{#AppExeName}"; Description: "Avvia Lunar"; Flags: postinstall nowait skipifsilent
