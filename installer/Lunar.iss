#define AppName "Lunar"
#define AppVersion "1.2.0"
#define AppPublisher "Lunar"
#define AppExeName "Lunar.exe"

[Setup]
AppId={{B1A34D19-7A80-4D7B-8B68-5A1D4B89C1F2}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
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
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
CloseApplications=yes
Uninstallable=yes

[Languages]
Name: "italian"; MessagesFile: "compiler:Languages\Italian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Crea un collegamento sul desktop"; GroupDescription: "Collegamenti aggiuntivi:"; Flags: unchecked

[InstallDelete]
; Remove legacy .NET/WPF files left by version 1.1.0 when upgrading to the native launcher.
Type: files; Name: "{app}\*.dll"
Type: files; Name: "{app}\*.deps.json"
Type: files; Name: "{app}\*.runtimeconfig.json"
Type: files; Name: "{app}\*.pdb"

[Files]
Source: "..\publish\win-x64\Lunar.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\Lunar"; Filename: "{app}\{#AppExeName}"
Name: "{userdesktop}\Lunar"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Classes\lunar"; ValueType: string; ValueName: ""; ValueData: "URL:Lunar Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\lunar"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\lunar\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#AppExeName}"" ""%1"""

[Run]
Filename: "{app}\{#AppExeName}"; Description: "Avvia Lunar"; Flags: postinstall nowait skipifsilent
