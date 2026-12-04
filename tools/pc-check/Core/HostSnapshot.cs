namespace PCCheck;

public sealed class HostSnapshot
{
    public string Caption { get; set; } = "";
    public int Build { get; set; }
    public string Edition { get; set; } = "";
    public int ProductType { get; set; }
    public double MemoryGB { get; set; }
    public double FreeMemoryGB { get; set; }
    public int Cores { get; set; }
    public string CpuName { get; set; } = "";
    public bool? Virtualization { get; set; }
    public bool? Slat { get; set; }
    public bool Hypervisor { get; set; }
    public bool Elevated { get; set; }
    public string WslFeature { get; set; } = "";
    public string VmFeature { get; set; } = "";
    public string LanmanState { get; set; } = "";
    public string LanmanStart { get; set; } = "";
    public string DockerPath { get; set; } = "";
    public string DesktopVersion { get; set; } = "";
    public string InstalledVersion { get; set; } = "";
    public static string Script => """
        $ErrorActionPreference='Stop'
        [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
        $os=Get-CimInstance Win32_OperatingSystem
        $cs=Get-CimInstance Win32_ComputerSystem
        $cpus=@(Get-CimInstance Win32_Processor)
        $admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        $wsl='Unknown'; $vm='Unknown'
        if($admin){try {$wsl=[string](Get-WindowsOptionalFeature -Online -FeatureName Microsoft-Windows-Subsystem-Linux).State; $vm=[string](Get-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform).State} catch {}}
        $docker=Get-Command docker.exe -ErrorAction SilentlyContinue
        $desktop=@("$env:ProgramFiles\Docker\Docker\Docker Desktop.exe", "$env:LOCALAPPDATA\Programs\DockerDesktop\Docker Desktop.exe") | Where-Object {Test-Path -LiteralPath $_} | Select-Object -First 1
        $dp=if($docker){$docker.Source}else{''}
        if(!$dp){$dp=@("$env:ProgramFiles\Docker\Docker\resources\bin\docker.exe", "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe") | Where-Object {Test-Path -LiteralPath $_} | Select-Object -First 1}
        $dv=if($desktop){(Get-Item -LiteralPath $desktop).VersionInfo.ProductVersion}else{''}
        $reg=Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
        $service=Get-CimInstance Win32_Service -Filter "Name='LanmanServer'" -ErrorAction SilentlyContinue
        $installed=@(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object {$_.DisplayName -like 'Smart Thinking Pro*' -or $_.DisplayName -like 'SmartThinkingPro*'}) | Select-Object -First 1
        [ordered]@{ Caption=$os.Caption; Build=[int]$os.BuildNumber; Edition=[string]$reg.EditionID; ProductType=[int]$os.ProductType; MemoryGB=[math]::Round($cs.TotalPhysicalMemory/1GB,2); FreeMemoryGB=[math]::Round($os.FreePhysicalMemory/1MB,2); Cores=[int](($cpus|Measure-Object NumberOfCores -Sum).Sum); CpuName=[string]$cpus[0].Name; Virtualization=($cpus[0].VirtualizationFirmwareEnabled); Slat=($cpus[0].SecondLevelAddressTranslationExtensions); Hypervisor=[bool]$cs.HypervisorPresent; Elevated=$admin; WslFeature=$wsl; VmFeature=$vm; LanmanState=[string]$service.State; LanmanStart=[string]$service.StartMode; DockerPath=[string]$dp; DesktopVersion=[string]$dv; InstalledVersion=[string]$installed.DisplayVersion } | ConvertTo-Json -Compress
        """;
}
