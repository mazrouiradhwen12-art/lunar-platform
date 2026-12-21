#define AppName "Lunar"
#ifndef AppVersion
  #define AppVersion "2.0.2"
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
UninstallDisplayName={#AppName}
UsePreviousAppDir=yes
UsePreviousGroup=yes
UsePreviousTasks=yes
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
CloseApplicationsFilter=Lunar.exe
RestartApplications=no
Uninstallable=yes
SetupLogging=yes
SetupMutex=LunarSetupMutex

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
 
[Run]
Filename: "{app}\{#AppExeName}"; Description: "Avvia Lunar"; Flags: postinstall nowait skipifsilent

[Messages]
italian.WelcomeLabel1=Benvenuto in Lunar
italian.WelcomeLabel2=Il programma installerà Lunar {#AppVersion} sul tuo PC. Le impostazioni e i preferiti esistenti verranno conservati durante gli aggiornamenti.
italian.SelectDirDesc=Scegli la cartella in cui installare Lunar.
italian.SelectTasksDesc=Scegli se creare anche un collegamento sul desktop.
italian.ReadyLabel1=Il programma è pronto per installare Lunar sul tuo PC.
italian.FinishedHeadingLabel=Installazione completata
italian.FinishedLabel=Lunar è stato installato correttamente. Premi Fine per chiudere il programma di installazione.
