#ifndef Payload
  #error Payload must point to the prepared release folder
#endif
#ifndef BuildOutput
  #error BuildOutput is required
#endif
#ifndef ProductVersion
  #define ProductVersion "2.0.0.11"
#endif
#ifndef ProductDisplayName
  #define ProductDisplayName "Smart Thinking Pro 2.0.0.11"
#endif
#ifndef InstallerBaseName
  #define InstallerBaseName "SmartThinkingPro-2.0.0.11"
#endif
#ifndef InstallKeyHash
  #error InstallKeyHash is required; plaintext keys must never be passed to the compiler
#endif
#ifndef SchemaHash
  #error SchemaHash is required
#endif
[Setup]
AppId={{BCB6DD12-6C9C-42C5-A151-D2F9C3A70E99}
AppName=Smart Thinking Pro
AppVersion={#ProductVersion}
AppVerName={#ProductDisplayName}
DefaultDirName={autopf}\SmartThinkingPro
DefaultGroupName=Smart Thinking Pro
DisableDirPage=no
UsePreviousAppDir=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19045
OutputDir={#BuildOutput}
OutputBaseFilename={#InstallerBaseName}
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=Smart Thinking Pro
SetupIconFile={#Payload}\assets\star.ico
UninstallDisplayIcon={app}\assets\star.ico
CloseApplications=no
SetupLogging=yes

[Languages]
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "{#Payload}\runtime\update-policy.cjs"; Flags: dontcopy
Source: "{#Payload}\runtime\node.exe"; Flags: dontcopy
Source: "{#Payload}\product.json"; Flags: dontcopy
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Registry]
Root: HKLM; Subkey: "Software\SmartThinkingPro"; ValueType: string; ValueName: "InstallDirectory"; ValueData: "{app}"
Root: HKLM; Subkey: "Software\SmartThinkingPro"; ValueType: string; ValueName: "DataDirectory"; ValueData: "{code:DataDirectory}"

[Icons]
Name: "{group}\Smart Thinking Pro"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\runtime\launch.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\star.ico"
Name: "{autodesktop}\Smart Thinking Pro"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\runtime\launch.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\star.ico"
Name: "{group}\초기 가입 안내"; Filename: "{code:DataDirectory}\initial-registration.txt"
Name: "{group}\로그 폴더"; Filename: "{win}\explorer.exe"; Parameters: """{code:DataDirectory}\logs"""
Name: "{group}\프로그램 제거"; Filename: "{uninstallexe}"

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{app}\runtime\launch.vbs"""; Description: "Smart Thinking Pro 초기 설정 시작"; Flags: postinstall nowait skipifsilent runasoriginaluser

[UninstallDelete]
Type: files; Name: "{app}\install.json"
Type: files; Name: "{app}\Smart Thinking Pro.url"
Type: files; Name: "{app}\install-info.ini"
Type: files; Name: "{app}\reset-preview.ini"

[Code]
var
  DataPage: TInputDirWizardPage;
  MaintenancePage: TInputOptionWizardPage;
  KeyPage: TInputQueryWizardPage;
  InspectionPage: TWizardPage;
  InspectionText: TNewStaticText;
  InspectionProgress: TOutputMarqueeProgressWizardPage;
  ExistingRoot: String;
  ExistingData: String;
  ResultCode: Integer;

function DataDirectory(Param: String): String;
begin
  Result := RemoveBackslashUnlessRoot(DataPage.Values[0]);
end;

function RequestedMode: String;
begin
  Result := 'auto';
  if MaintenancePage.SelectedValueIndex = 1 then Result := 'repair';
end;

function ExistingAuthorization: Boolean;
begin
  Result := (ExistingData <> '') and (CompareText(GetIniString('Installation', 'KeyHash', '', AddBackslash(ExistingData) + 'install-auth.ini'), '{#InstallKeyHash}') = 0);
end;

function EnteredKeyValid: Boolean;
var Canonical, InputValue: String; Index: Integer; Ch: Char;
begin
  Canonical := '';
  InputValue := Uppercase(KeyPage.Values[0]);
  for Index := 1 to Length(InputValue) do begin
    Ch := InputValue[Index];
    if (Ch <> '-') and (Ch <> ' ') and (Ch <> #9) and (Ch <> #10) and (Ch <> #13) then Canonical := Canonical + Ch;
  end;
  Result := (Length(Canonical) = 32) and (CompareText(GetSHA256OfString(AnsiString(Canonical)), '{#InstallKeyHash}') = 0);
end;

procedure InitializeWizard;
var DataOverride: String;
begin
  RegQueryStringValue(HKLM64, 'Software\SmartThinkingPro', 'InstallDirectory', ExistingRoot);
  RegQueryStringValue(HKLM64, 'Software\SmartThinkingPro', 'DataDirectory', ExistingData);
  MaintenancePage := CreateInputOptionPage(wpWelcome, '설치 작업 선택', '수행할 작업을 선택하세요.', '복구와 제거 시 기존 데이터는 보존됩니다.', True, False);
  MaintenancePage.Add('자동 설치 / 업데이트 / 복구');
  MaintenancePage.Add('동일 버전 복구');
  MaintenancePage.Add('프로그램 제거 (데이터 보존)');
  MaintenancePage.SelectedValueIndex := 0;
  KeyPage := CreateInputQueryPage(MaintenancePage.ID, '설치 인증', '본사에서 전달받은 설치 인증 키를 입력하세요.', '키는 설치 파일과 별도로 제공됩니다.');
  KeyPage.Add('설치 인증 키:', True);
  KeyPage.Edits[0].MaxLength := 128;
  DataPage := CreateInputDirPage(wpSelectDir, '데이터 저장 폴더', '설정과 생산 이력을 저장할 위치를 선택하세요.', '프로그램 폴더와 별도의 로컬 폴더를 사용합니다. 제거 후에도 데이터는 보존됩니다.', False, '');
  DataPage.Add('데이터 폴더:');
  if ExistingData <> '' then DataPage.Values[0] := ExistingData
  else DataPage.Values[0] := ExpandConstant('{commonappdata}\SmartThinkingPro');
  DataOverride := ExpandConstant('{param:DATADIR|}');
  if DataOverride <> '' then DataPage.Values[0] := DataOverride;
  InspectionPage := CreateCustomPage(DataPage.ID, '설치 환경 점검', '기존 설치 상태에 맞춰 작업합니다.');
  InspectionText := TNewStaticText.Create(InspectionPage);
  InspectionText.Parent := InspectionPage.Surface;
  InspectionText.AutoSize := False;
  InspectionText.WordWrap := True;
  InspectionText.Width := InspectionPage.SurfaceWidth;
  InspectionText.Height := InspectionPage.SurfaceHeight;
  InspectionText.Caption := '데이터 저장 폴더를 선택하면 점검 결과가 표시됩니다.';
  InspectionProgress := CreateOutputMarqueeProgressPage('설치 환경 점검 중', '설치 환경을 확인하고 있습니다. 잠시 기다려 주세요.');
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if PageID = KeyPage.ID then Result := ExistingAuthorization or (MaintenancePage.SelectedValueIndex = 2);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var Uninstaller, Arguments, ReportPath: String; ReportText: AnsiString;
  ShowProgress, InspectionSucceeded: Boolean;
begin
  Result := True;
  if (CurPageID = MaintenancePage.ID) and (MaintenancePage.SelectedValueIndex > 0) and not FileExists(ExistingRoot + '\install.json') then begin
    MsgBox('기존 설치가 없습니다. 설치를 선택하세요.', mbInformation, MB_OK); Result := False; exit;
  end;
  if (CurPageID = MaintenancePage.ID) and (MaintenancePage.SelectedValueIndex = 2) then begin
    Uninstaller := ExistingRoot + '\unins000.exe';
    if FileExists(Uninstaller) then Exec(Uninstaller, '', '', SW_SHOWNORMAL, ewWaitUntilTerminated, ResultCode);
    Result := False;
    WizardForm.Close;
    exit;
  end;
  if (CurPageID = KeyPage.ID) and not EnteredKeyValid then begin
    MsgBox('설치 인증 키가 올바르지 않습니다. 입력 내용을 확인하세요.', mbError, MB_OK); Result := False;
  end;
  if (CurPageID = wpSelectDir) and FileExists(ExistingRoot + '\install.json') and (CompareText(WizardDirValue, ExistingRoot) <> 0) then begin
    MsgBox('기존 설치의 업데이트 / 복구는 기존 설치 폴더를 사용해야 합니다.', mbError, MB_OK); Result := False;
  end;
  if CurPageID = DataPage.ID then begin
    if FileExists(ExistingRoot + '\install.json') and (CompareText(DataPage.Values[0], ExistingData) <> 0) then begin
      MsgBox('기존 데이터 폴더를 유지하세요. 데이터 이전은 별도 절차가 필요합니다.', mbError, MB_OK); Result := False;
    end;
    if not Result then exit;
    ShowProgress := not WizardSilent;
    if ShowProgress then InspectionProgress.Show;
    try
      if ShowProgress then InspectionProgress.Animate;
      ExtractTemporaryFile('node.exe');
      ExtractTemporaryFile('update-policy.cjs');
      ExtractTemporaryFile('product.json');
      ReportPath := ExpandConstant('{tmp}\installation-inspection.txt');
      Arguments := '"' + ExpandConstant('{tmp}\update-policy.cjs') + '" --inspect "' + WizardDirValue + '" "' + ExpandConstant('{tmp}\product.json') + '" "' + ReportPath + '" "' + DataDirectory('') + '" ' + RequestedMode;
      InspectionSucceeded := Exec(ExpandConstant('{tmp}\node.exe'), Arguments, '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
    finally
      if ShowProgress then InspectionProgress.Hide;
    end;
    if not InspectionSucceeded then begin
      ReportText := '설치 상태 점검에 실패했습니다. 기존 파일은 교체하지 않았습니다.';
      LoadStringFromFile(ReportPath, ReportText);
      MsgBox(UTF8Decode(ReportText), mbError, MB_OK); Result := False; exit;
    end;
    if LoadStringFromFile(ReportPath, ReportText) then InspectionText.Caption := UTF8Decode(ReportText);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var Arguments, DataPath, ProgramPath, ReportPath: String; ReportText: AnsiString;
    Entries: TFindRec;
begin
  Result := '';
  if not ExistingAuthorization and not EnteredKeyValid then begin
    Result := '유효한 설치 인증 키가 필요합니다. 설치 화면에서 인증 키를 입력하세요.'; exit;
  end;
  DataPath := Lowercase(AddBackslash(ExpandFileName(DataDirectory(''))));
  ProgramPath := Lowercase(AddBackslash(ExpandFileName(WizardDirValue)));
  if (Length(DataPath) < 5) or (Copy(DataPath, 1, 2) = '\\') or (Pos(DataPath, ProgramPath) = 1) or (Pos(ProgramPath, DataPath) = 1) or (Pos('onedrive', DataPath) > 0) then begin
    Result := '프로그램과 분리된 로컬 데이터 폴더를 선택하세요. 드라이브 루트와 동기화 폴더는 사용할 수 없습니다.'; exit;
  end;
  if DirExists(DataDirectory('')) and not FileExists(AddBackslash(DataDirectory('')) + 'installation.json') then begin
    if FindFirst(AddBackslash(DataDirectory('')) + '*', Entries) then begin
      try
        repeat
          if (Entries.Name <> '.') and (Entries.Name <> '..') then begin Result := '빈 데이터 폴더를 선택하세요.'; break; end;
        until not FindNext(Entries);
      finally FindClose(Entries); end;
    end;
    if Result <> '' then exit;
  end;
  if not FileExists(ExpandConstant('{commonpf}\Docker\Docker\resources\bin\docker.exe')) and not FileExists(ExpandConstant('{localappdata}\Programs\DockerDesktop\resources\bin\docker.exe')) then begin
    Result := 'Docker Desktop 설치가 필요합니다. 먼저 Docker Desktop을 설치하고 Linux 컨테이너 실행을 확인하세요.'; exit;
  end;
  ExtractTemporaryFile('node.exe');
  ExtractTemporaryFile('update-policy.cjs');
  ExtractTemporaryFile('product.json');
  ReportPath := ExpandConstant('{tmp}\installation-inspection.txt');
  Arguments := '"' + ExpandConstant('{tmp}\update-policy.cjs') + '" --inspect "' + WizardDirValue + '" "' + ExpandConstant('{tmp}\product.json') + '" "' + ReportPath + '" "' + DataDirectory('') + '" ' + RequestedMode;
  if (not Exec(ExpandConstant('{tmp}\node.exe'), Arguments, '', SW_HIDE, ewWaitUntilTerminated, ResultCode)) or (ResultCode <> 0) then begin
    Result := '설치 상태 점검에 실패했습니다. 파일 교체를 중단합니다.';
    if LoadStringFromFile(ReportPath, ReportText) then Result := Result + #13#10 + UTF8Decode(ReportText);
    exit;
  end;
  if FileExists(AddBackslash(WizardDirValue) + 'install.json') then begin
    ExtractTemporaryFile('node.exe');
    ExtractTemporaryFile('update-policy.cjs');
    ExtractTemporaryFile('product.json');
    ReportPath := ExpandConstant('{tmp}\installation-preflight.txt');
    Arguments := '"' + ExpandConstant('{tmp}\update-policy.cjs') + '" "' + WizardDirValue + '" "' + ExpandConstant('{tmp}\product.json') + '" "' + ReportPath + '"';
    if (not Exec(ExpandConstant('{tmp}\node.exe'), Arguments, WizardDirValue, SW_HIDE, ewWaitUntilTerminated, ResultCode)) or (ResultCode <> 0) then begin
      Result := '기존 설치 점검 또는 백업에 실패했습니다. 파일 교체를 중단합니다.';
      if LoadStringFromFile(ReportPath, ReportText) then Result := Result + #13#10 + UTF8Decode(ReportText);
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var Args: String;
begin
  if CurStep = ssPostInstall then begin
    Args := '"' + ExpandConstant('{app}\runtime\manage.cjs') + '" initialize "' + DataDirectory('') + '"';
    if (not Exec(ExpandConstant('{app}\runtime\node.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, ResultCode)) or (ResultCode <> 0) then RaiseException('데이터 폴더 초기화 실패. 별도의 빈 로컬 폴더를 선택하세요.');
    Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\runtime\protect-data.ps1') + '" -DataDirectory "' + DataDirectory('') + '"';
    if (not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, ResultCode)) or (ResultCode <> 0) then RaiseException('데이터 폴더 접근 권한을 설정하지 못했습니다.');
    if not SetIniString('Installation', 'KeyHash', '{#InstallKeyHash}', AddBackslash(DataDirectory('')) + 'install-auth.ini') then RaiseException('설치 인증 상태를 저장하지 못했습니다.');
    KeyPage.Values[0] := '';
  end;
end;

function InitializeUninstall: Boolean;
var Choice: Integer; FullReset: Boolean; Identity, DataRoot, RegisteredRoot: String;
begin
  Result := True;
  if FileExists(ExpandConstant('{app}\install.json')) then begin
    FullReset := False;
    if not UninstallSilent then begin
      Choice := MsgBox('완전 초기화를 함께 진행할까요?' + #13#10 + #13#10 + '예: 계정·설비·템플릿·DB·이력·백업까지 모두 삭제' + #13#10 + '아니오: 프로그램만 제거하고 데이터 보존' + #13#10 + '취소: 제거하지 않음', mbConfirmation, MB_YESNOCANCEL or MB_DEFBUTTON2);
      if Choice = IDCANCEL then begin Result := False; exit; end;
      FullReset := Choice = IDYES;
    end;
    if FullReset then begin
      if (not Exec(ExpandConstant('{app}\runtime\node.exe'), '"' + ExpandConstant('{app}\runtime\manage.cjs') + '" reset-plan', '', SW_HIDE, ewWaitUntilTerminated, ResultCode)) or (ResultCode <> 0) then begin
        MsgBox('설치 소유권을 확인하지 못해 초기화를 중단했습니다. 데이터는 삭제하지 않았습니다.', mbError, MB_OK); Result := False; exit;
      end;
      Identity := GetIniString('Reset', 'Id', '', ExpandConstant('{app}\reset-preview.ini'));
      DataRoot := GetIniString('Reset', 'DataDirectory', '', ExpandConstant('{app}\reset-preview.ini'));
      if (Identity = '') or (DataRoot = '') then begin Result := False; exit; end;
      if MsgBox('다음 데이터 폴더의 계정·설정·DB·생산 및 작업 이력·백업을 모두 삭제합니다.' + #13#10 + #13#10 + DataRoot + #13#10 + #13#10 + '진단 자료는 상위 폴더의 SmartThinkingPro-Diagnostics에 별도로 남깁니다. 정말 완전 삭제할까요?', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) <> IDYES then begin Result := False; exit; end;
    end;
    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\runtime\startup.ps1') + '" -Action Disable', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    if FullReset then begin
      if (not Exec(ExpandConstant('{app}\runtime\node.exe'), '"' + ExpandConstant('{app}\runtime\manage.cjs') + '" reset ' + Identity, '', SW_HIDE, ewWaitUntilTerminated, ResultCode)) or (ResultCode <> 0) then begin
        MsgBox('완전 초기화를 완료하지 못했습니다. Docker·설비 종료 상태와 진단 자료를 확인하세요. 프로그램 제거를 중단합니다.', mbError, MB_OK); Result := False; exit;
      end;
      if RegQueryStringValue(HKLM64, 'Software\SmartThinkingPro', 'InstallDirectory', RegisteredRoot) and (CompareText(RegisteredRoot, ExpandConstant('{app}')) = 0) then begin
        RegDeleteValue(HKLM64, 'Software\SmartThinkingPro', 'InstallDirectory');
        RegDeleteValue(HKLM64, 'Software\SmartThinkingPro', 'DataDirectory');
      end;
    end else if (not Exec(ExpandConstant('{app}\runtime\node.exe'), '"' + ExpandConstant('{app}\runtime\manage.cjs') + '" uninstall', '', SW_HIDE, ewWaitUntilTerminated, ResultCode)) or (ResultCode <> 0) then begin
      MsgBox('프로그램을 안전하게 중지하지 못했습니다. Docker 상태를 확인한 후 제거를 다시 실행하세요. 데이터는 보존됩니다.', mbError, MB_OK); Result := False;
    end;
  end;
end;
