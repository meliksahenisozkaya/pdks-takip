; Özkaya Personel Takip kurulum betiği (Inno Setup 6)
#define AppName "Personel Takibi"
#define AppVer GetEnv("APP_VERSION")
#if AppVer == ""
  #define AppVer "1.0.0"
#endif

[Setup]
AppId={{7F3B2C61-4D7A-4E0B-9C31-0E5A9D2B6A14}
AppName={#AppName}
AppVersion={#AppVer}
AppPublisher=Özkaya Gıda
DefaultDirName={localappdata}\Programs\Ozkaya PDKS
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=Ozkaya-PDKS-Kurulum
SetupIconFile=app.ico
UninstallDisplayIcon={app}\OzkayaPDKS.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "tr"; MessagesFile: "compiler:Languages\Turkish.isl"

[Tasks]
Name: "desktopicon"; Description: "Masaüstüne kısayol oluştur"; Flags: checkedonce

[Files]
Source: "bin\Release\net48\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion; Excludes: "*.pdb,*.xml"

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\OzkayaPDKS.exe"; IconFilename: "{app}\app.ico"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\OzkayaPDKS.exe"; IconFilename: "{app}\app.ico"; Tasks: desktopicon

[InstallDelete]
; Eski adla oluşturulmuş kısayollar kaldırılır (program adı Personel Takibi oldu)
Type: files; Name: "{autodesktop}\Özkaya Personel Takip.lnk"
Type: files; Name: "{autoprograms}\Özkaya Personel Takip.lnk"

[Run]
; Windows simge önbelleğini yenile (masaüstü kısayolunda eski simge kalmasın)
Filename: "{sys}\ie4uinit.exe"; Parameters: "-show"; Flags: runhidden nowait skipifdoesntexist
Filename: "{app}\OzkayaPDKS.exe"; Description: "Programı şimdi aç"; Flags: nowait postinstall skipifsilent
; Güncelleme sessiz kurulursa program kendiliğinden yeniden açılır
Filename: "{app}\OzkayaPDKS.exe"; Flags: nowait; Check: WizardSilent

[UninstallRun]
Filename: "{cmd}"; Parameters: "/c taskkill /f /im OzkayaPDKS.exe"; Flags: runhidden; RunOnceId: "KapatPDKS"

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    RegDeleteValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Run', 'OzkayaPDKS');
end;
