param([ValidateSet('Status','Enable','Disable')][string]$Action='Status')
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$appRoot=Split-Path $PSScriptRoot -Parent
try {
  $install=Get-Content -LiteralPath (Join-Path $appRoot 'install.json') -Raw | ConvertFrom-Json
  $settings=Get-Content -LiteralPath (Join-Path $install.data 'installation.json') -Raw | ConvertFrom-Json
  $valueName='SmartThinkingPro-'+$settings.id
  $ownerFile=Join-Path $install.data 'startup-owner.json'
  $currentSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  if(Test-Path -LiteralPath $ownerFile){$owner=Get-Content -LiteralPath $ownerFile -Raw | ConvertFrom-Json; if($owner.sid -ne $currentSid){throw 'STARTUP_OWNER_MISMATCH'}}
  $key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  $expected='"'+$env:SystemRoot+'\System32\wscript.exe" //B //Nologo "'+(Join-Path $PSScriptRoot 'launch.vbs')+'" run'
  $actual=$null
  if(Test-Path -LiteralPath $key){$actual=(Get-ItemProperty -LiteralPath $key).PSObject.Properties[$valueName].Value}
  if($actual -and $actual -ne $expected){throw 'STARTUP_TASK_CONFLICT'}
  if($Action -eq 'Enable'){ New-Item -Path $key -Force | Out-Null; New-ItemProperty -LiteralPath $key -Name $valueName -Value $expected -PropertyType String -Force | Out-Null; @{sid=$currentSid} | ConvertTo-Json -Compress | Set-Content -LiteralPath $ownerFile -Encoding UTF8 }
  if(($Action -eq 'Disable') -and $actual){ Remove-ItemProperty -LiteralPath $key -Name $valueName }
  $enabled=$false
  if(Test-Path -LiteralPath $key){$enabled=[bool](Get-ItemProperty -LiteralPath $key).PSObject.Properties[$valueName].Value}
  $report=$null
  $reportFile=Join-Path $install.data 'status.json'
  if(Test-Path -LiteralPath $reportFile){$report=Get-Content -LiteralPath $reportFile -Raw | ConvertFrom-Json}
  @{supported=$true;enabled=$enabled;serverName=$env:COMPUTERNAME;windowsUser=$env:USERNAME;taskName=$valueName;taskState=$(if($enabled){'Enabled'}else{'Disabled'});report=$report} | ConvertTo-Json -Depth 5 -Compress
} catch { $code='STARTUP_CONFIGURATION_FAILED'; if($_.Exception -is [UnauthorizedAccessException]){$code='STARTUP_ADMIN_REQUIRED'}; @{error=$code} | ConvertTo-Json -Compress; exit 1 }
