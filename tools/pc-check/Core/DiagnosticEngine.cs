using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace PCCheck;

public sealed class DiagnosticEngine(Policy policy, ICommandRunner runner)
{
    public const string ToolVersion = "0.1.0";
    private readonly List<CheckResult> results = [];
    private IProgress<CheckResult>? progress;
    private void Add(CheckResult result) { results.Add(result); progress?.Report(result); }
    public async Task<DiagnosticReport> RunAsync(CheckOptions options, IProgress<CheckResult>? updates, CancellationToken ct)
    {
        results.Clear(); progress = updates;
        if (!OperatingSystem.IsWindows())
        {
            Add(new("platform", "Windows", "실행 환경", CheckState.Unsupported, true, "Windows x64 전용 도구입니다."));
            return Report();
        }
        Add(new("architecture", "Windows", "64비트 x64", RuntimeInformation.OSArchitecture == Architecture.X64 ? CheckState.Pass : CheckState.Unsupported, true, RuntimeInformation.OSArchitecture.ToString()));
        var encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(HostSnapshot.Script));
        var snapshot = await runner.RunAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], TimeSpan.FromSeconds(35), ct);
        HostSnapshot? host = null;
        if (snapshot.ExitCode == 0) { try { host = JsonSerializer.Deserialize<HostSnapshot>(snapshot.Output); } catch (JsonException) { } }
        if (host is null)
            Add(new("inventory", "PC 사양", "Windows·하드웨어 조회", CheckState.Unknown, true, "시스템 정보를 읽지 못했거나 제한 시간을 초과했습니다.", "권한과 시스템 상태를 확인한 후 다시 검사하세요."));
        else foreach (var item in EvaluateHost(host, policy)) Add(item);
        ct.ThrowIfCancellationRequested();
        await CheckWsl(ct);
        await CheckDocker(host, ct);
        await CheckInstallation(options, host, ct);
        if (options.CheckInternet)
        {
            foreach (var url in policy.NetworkUrls)
            {
                ct.ThrowIfCancellationRequested();
                var state = await ProbeHttp(url, ct, registry: true);
                Add(new("network-" + new Uri(url).Host, "네트워크", new Uri(url).Host, state, false,
                    state == CheckState.Pass ? "HTTPS 응답 확인. 이미지 다운로드·대용량 전송은 검사하지 않았습니다." : "HTTPS 응답을 확인하지 못했습니다.",
                    state == CheckState.Pass ? "" : "프록시·방화벽·인터넷 연결을 확인하세요. 오프라인 설치 가능 여부는 별도 확인이 필요합니다."));
            }
        }
        else Add(new("network-skipped", "네트워크", "인터넷 검사", CheckState.Unknown, false, "사용자가 제외했습니다."));
        return Report();
    }
    private DiagnosticReport Report() => new(DateTimeOffset.Now, ToolVersion, policy.Version, Verdict.Evaluate(results), results.ToArray());

    public static IEnumerable<CheckResult> EvaluateHost(HostSnapshot h, Policy p)
    {
        var minimum = h.Build >= 22000 ? p.Windows11Build : p.Windows10Build;
        yield return new("windows-build", "Windows", "Windows 버전", h.ProductType != 1 || h.Build < minimum ? CheckState.Unsupported : CheckState.Pass, true,
            $"{h.Caption} / {h.Edition} / 빌드 {h.Build}", "Windows Server는 제외합니다. 설치된 Docker 버전의 지원 조건도 확인하세요.", p.DockerGuide);
        // A supported build number alone does not establish current servicing eligibility.
        yield return new("windows-support", "Windows", "공식 지원 수명 확인", CheckState.Unknown, true,
            "빌드 번호만으로 ESU/LTSC·에디션·서비스 수명과 Docker 버전별 공식 지원을 확정하지 않습니다.",
            "도구의 기술 점검 결과와 별개로 Docker 공식 지원표에서 현재 OS·Docker 조합을 확인하세요.", p.DockerGuide);
        yield return new("memory", "PC 사양", "시스템 메모리", h.MemoryGB < p.MinimumMemoryGB - 0.5 ? CheckState.Unsupported : h.MemoryGB < p.RecommendedMemoryGB - 0.5 ? CheckState.Warning : CheckState.Pass, true,
            $"총 {h.MemoryGB:0.0} GB / 현재 여유 {h.FreeMemoryGB:0.0} GB. 최소 {p.MinimumMemoryGB} GB, 제품 권장 {p.RecommendedMemoryGB} GB.", "권장값은 초기 정책이며 설비·카메라 수별 성능 보증은 아닙니다.");
        yield return new("free-memory", "PC 사양", "현재 메모리 여유", h.FreeMemoryGB < 2 ? CheckState.Warning : CheckState.Pass, false,
            $"조회 시점 여유 {h.FreeMemoryGB:0.0} GB. 총 메모리와 별개인 순간값입니다.", "2 GB 미만이면 다른 프로그램의 사용량을 확인하세요. 이 경고만으로 설치 불가로 판정하지 않습니다.");
        yield return new("cpu", "PC 사양", "CPU 코어", h.Cores >= p.MinimumCores ? CheckState.Pass : h.Cores <= 0 ? CheckState.Unknown : CheckState.Unsupported, true,
            $"{h.CpuName} / 물리 코어 {h.Cores}개. 초기 제품 정책 최소 {p.MinimumCores}개.", "실제 처리 여유는 설비·카메라 부하 시험이 필요합니다.");
        yield return new("virtualization", "가상화", "BIOS/UEFI 가상화", h.Hypervisor || h.Virtualization == true ? CheckState.Pass : h.Virtualization == false ? CheckState.NeedsAction : CheckState.Unknown, true,
            h.Hypervisor ? "Windows 하이퍼바이저 동작 확인" : h.Virtualization == true ? "펌웨어 가상화 활성화 확인" : "가상화 활성화를 확인하지 못했습니다.", "필요하면 BIOS/UEFI 가상화 또는 VM 중첩 가상화 설정을 확인하세요.", p.DockerGuide);
        yield return new("slat", "가상화", "SLAT", h.Slat == true || h.Hypervisor ? CheckState.Pass : h.Slat == false ? CheckState.Unsupported : CheckState.Unknown, true,
            h.Hypervisor ? "실행 중인 하이퍼바이저로 필수 가상화 기능 확인" : $"SLAT 지원: {h.Slat?.ToString() ?? "확인 불가"}", "가상 PC에서는 호스트의 중첩 가상화 설정도 확인하세요.");
        foreach (var (id, name, value) in new[] { ("feature-wsl", "WSL Windows 기능", h.WslFeature), ("feature-vm", "Virtual Machine Platform", h.VmFeature) })
            yield return new(id, "WSL", name, value == "Enabled" ? CheckState.Pass : value is "Disabled" or "EnablePending" or "DisablePending" ? CheckState.NeedsAction : CheckState.Unknown, true,
                value == "Unknown" || value == "" ? "조회 권한이 없거나 확인하지 못했습니다." : value,
                h.Elevated ? "기능 상태와 재부팅 대기 여부를 확인하세요." : "이 항목을 확인하려면 도구를 관리자 권한으로 다시 실행하세요.", p.WslGuide);
        yield return new("lanman", "Docker", "Windows Server 서비스", h.LanmanState == "Running" && h.LanmanStart == "Auto" ? CheckState.Pass : CheckState.NeedsAction, true,
            $"LanmanServer: {h.LanmanState} / 시작 방식 {h.LanmanStart}", "Docker 요구 조건에 맞춰 서비스 실행·자동 시작을 확인하세요.", p.DockerGuide);
        yield return new("desktop", "Docker", "Docker Desktop 설치", string.IsNullOrWhiteSpace(h.DesktopVersion) ? CheckState.Unknown : CheckState.Pass, true,
            string.IsNullOrWhiteSpace(h.DesktopVersion) ? "표준 설치 경로에서 확인하지 못했습니다. 사용자 지정 설치일 수 있습니다." : "버전 " + h.DesktopVersion,
            "Docker Desktop 자체 설치·버전을 확인하세요. 엔진 버전과는 별개입니다.", p.DockerGuide);
    }
    private async Task CheckWsl(CancellationToken ct)
    {
        var version = await runner.RunAsync("wsl.exe", ["--version"], TimeSpan.FromSeconds(12), ct);
        var state = EvaluateWsl(version, policy.MinimumWsl, out var detail);
        Add(new("wsl-version", "WSL", "WSL 버전·응답", state, true, detail, "WSL 설치·업데이트·재부팅 상태를 확인하세요. 도구는 WSL을 재시작하지 않습니다.", policy.WslGuide));
        var list = await runner.RunAsync("wsl.exe", ["--list", "--verbose"], TimeSpan.FromSeconds(12), ct);
        Add(new("wsl-response", "WSL", "배포판 목록 응답", list.ExitCode == 0 && !list.TimedOut ? CheckState.Pass : CheckState.Unknown, true,
            list.ExitCode == 0 ? "목록 조회 정상. 배포판을 시작하거나 종료하지 않았습니다." : "목록 조회 실패 또는 시간 초과. Docker 엔진 검사와 별도로 확인하세요.", "WSL 무응답이 반복되면 공식 문제 해결 안내를 확인하세요.", policy.WslGuide));
    }
    public static CheckState EvaluateWsl(CommandResult result, string minimum, out string detail)
    {
        detail = "WSL 버전을 확인하지 못했습니다. 기존 inbox WSL은 --version을 지원하지 않을 수 있습니다.";
        if (result.Missing) { detail = "WSL 실행 파일을 찾거나 실행할 수 없습니다."; return CheckState.NeedsAction; }
        if (result.TimedOut || result.ExitCode != 0) return CheckState.Unknown;
        var match = Regex.Match(result.Output.Replace("\0", ""), @"(?im)^\s*WSL[^\r\n\d]*?(\d+\.\d+\.\d+(?:\.\d+)?)\b");
        if (!match.Success || !Version.TryParse(match.Groups[1].Value, out var actual)) return CheckState.Unknown;
        detail = $"WSL {actual}, 기준 {minimum} 이상";
        return actual >= Version.Parse(minimum) ? CheckState.Pass : CheckState.NeedsAction;
    }
    private async Task CheckDocker(HostSnapshot? host, CancellationToken ct)
    {
        var exe = string.IsNullOrWhiteSpace(host?.DockerPath) ? "docker.exe" : host.DockerPath;
        var cli = await runner.RunAsync(exe, ["--version"], TimeSpan.FromSeconds(8), ct);
        Add(new("docker-cli", "Docker", "Docker 명령 도구", cli.ExitCode == 0 ? CheckState.Pass : cli.Missing ? CheckState.NeedsAction : CheckState.Unknown, true,
            cli.ExitCode == 0 ? "Docker CLI 실행 확인" : "Docker 명령 도구 실행 실패", "Docker Desktop 설치 및 실행 경로를 확인하세요.", policy.DockerGuide));
        if (cli.ExitCode != 0) return;
        // Respect the current context only if it is local; never contact a remote Docker host.
        var context = await runner.RunAsync(exe, ["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"], TimeSpan.FromSeconds(8), ct);
        string? endpoint = null;
        try { if (context.ExitCode == 0) endpoint = JsonSerializer.Deserialize<string>(context.Output.Trim()); } catch (JsonException) { }
        if (!IsLocalDockerEndpoint(endpoint))
        {
            Add(new("docker-engine", "Docker", "로컬 Linux 엔진", CheckState.Unknown, true, "현재 컨텍스트의 로컬 named pipe를 확인하지 못했습니다. 원격 엔진에는 접속하지 않습니다.", "Docker Desktop의 로컬 Linux 컨텍스트를 선택한 후 다시 검사하세요."));
            return;
        }
        var engine = await runner.RunAsync(exe, ["--host", endpoint!, "info", "--format", "{{json .}}"], TimeSpan.FromSeconds(12), ct);
        var state = EvaluateDocker(engine, out var detail);
        Add(new("docker-engine", "Docker", "로컬 Linux 엔진", state, true, detail, state == CheckState.Pass ? "" : "Docker Desktop을 열고 Linux 엔진 상태를 확인하세요.", policy.DockerGuide));
        var compose = await runner.RunAsync(exe, ["compose", "version", "--short"], TimeSpan.FromSeconds(8), ct);
        Add(new("compose", "Docker", "Docker Compose", compose.ExitCode == 0 ? CheckState.Pass : CheckState.NeedsAction, true,
            compose.ExitCode == 0 ? "Compose 실행 확인" : "Compose를 실행하지 못했습니다.", "Docker Desktop 설치 구성과 업데이트 상태를 확인하세요.", policy.DockerGuide));
    }
    public static bool IsLocalDockerEndpoint(string? value) => value is not null && Regex.IsMatch(value, @"^npipe:/{2,4}\.(/|\\)pipe(/|\\)[a-zA-Z0-9_.-]+$");
    public static CheckState EvaluateDocker(CommandResult result, out string detail)
    {
        detail = "엔진 응답 실패 또는 시간 초과. 서비스 기동 성공으로 판단하지 않습니다.";
        if (result.ExitCode != 0 || result.TimedOut) return CheckState.Unknown;
        try
        {
            using var json = JsonDocument.Parse(result.Output);
            var root = json.RootElement;
            if (!root.TryGetProperty("OSType", out var os)) return CheckState.Unknown;
            if (os.GetString() != "linux") { detail = "Linux 컨테이너 모드가 아닙니다."; return CheckState.NeedsAction; }
            var version = root.TryGetProperty("ServerVersion", out var v) ? v.GetString() : "미확인";
            detail = $"Linux 엔진 응답 정상 / 서버 {version}. 컨테이너 생성·이미지 다운로드는 하지 않았습니다.";
            return CheckState.Pass;
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException) { return CheckState.Unknown; }
    }
    private async Task CheckInstallation(CheckOptions options, HostSnapshot? host, CancellationToken ct)
    {
        var directory = Path.GetFullPath(options.DataDirectory);
        var root = Path.GetPathRoot(directory);
        if (directory.StartsWith(@"\\") || root is null) throw new ArgumentException("로컬 데이터 폴더를 선택하세요.");
        try
        {
            var drive = new DriveInfo(root);
            var gb = drive.AvailableFreeSpace / 1073741824d;
            Add(new("disk", "저장 공간", "데이터 폴더 드라이브", gb < policy.MinimumDiskGB ? CheckState.NeedsAction : gb < policy.RecommendedDiskGB ? CheckState.Warning : CheckState.Pass, true,
                $"{root} 여유 {gb:0.0} GB / 초기 최소 {policy.MinimumDiskGB}, 권장 {policy.RecommendedDiskGB} GB", "영상 저장·이력 보관량과 Docker 이미지 저장 드라이브의 여유 공간은 추가 확인하세요."));
        }
        catch (IOException) { Add(new("disk", "저장 공간", "드라이브", CheckState.Unknown, true, "드라이브 정보를 읽지 못했습니다.")); }
        Add(new("permissions", "설치 환경", "폴더 쓰기 권한", CheckState.Unknown, false,
            Directory.Exists(directory) ? "선택 폴더가 존재합니다. 쓰기 테스트는 수행하지 않았습니다." : "선택 폴더가 아직 없습니다. 폴더를 생성하지 않았습니다.", "실제 설치 시 관리자 권한과 생성·쓰기 권한을 검증해야 합니다."));
        var ports = policy.DefaultPorts.ToArray();
        var marker = Path.Combine(directory, "installation.json");
        var installed = File.Exists(marker);
        if (installed)
        {
            try
            {
                if (new FileInfo(marker).Length > 1048576) throw new JsonException();
                using var json = JsonDocument.Parse(await File.ReadAllTextAsync(marker, ct));
                var obj = json.RootElement;
                if (!obj.TryGetProperty("product", out var name) || name.GetString() != "SmartThinkingPro") throw new JsonException();
                var portObject = obj.GetProperty("ports");
                var saved = portObject.EnumerateObject().Select(p => p.Value.GetInt32()).ToArray();
                if (saved.Length == 0 || saved.Any(p => p < 1 || p > 65535)) throw new JsonException();
                ports = saved;
                var webPort = portObject.GetProperty("web").GetInt32();
                var version = string.IsNullOrWhiteSpace(host?.InstalledVersion) ? "미확인" : host.InstalledVersion;
                Add(new("existing", "기존 설치", "설치 데이터", CheckState.Pass, false, $"제품 식별 확인 / 등록 버전 {version}. 계정·키·비밀번호는 수집하지 않습니다."));
                var health = await ProbeHttp($"http://127.0.0.1:{webPort}/health", ct);
                Add(new("health", "기존 설치", "서버 Health Check", health, false,
                    health == CheckState.Pass ? "선택 데이터 폴더의 로컬 포트에서 HTTP 성공 응답 확인. 제품 식별·로그인·DB/Agent 연결 검증은 별도입니다." : "로컬 Health Check 성공 응답을 확인하지 못했습니다.", "서버 로그와 실행 상태를 확인하세요. 도구는 서버를 시작하지 않습니다."));
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or KeyNotFoundException or InvalidOperationException or FormatException or OverflowException)
            { Add(new("existing", "기존 설치", "설치 데이터", CheckState.Unknown, true, "설치 식별 파일을 읽거나 검증하지 못했습니다. 내용·비밀 값은 출력하지 않습니다.")); }
        }
        else Add(new("existing", "기존 설치", "설치 데이터", CheckState.Pass, false, "선택 경로에서 기존 설치 식별 파일이 확인되지 않았습니다. 사용자 지정 경로는 직접 선택하세요."));
        try
        {
            var listeners = IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Select(e => e.Port).ToHashSet();
            var occupied = ports.Where(listeners.Contains).Distinct().ToArray();
            Add(new("ports", "설치 환경", "TCP 포트 사용 현황", occupied.Length == 0 ? CheckState.Pass : CheckState.Warning, false,
                occupied.Length == 0 ? "검사 시점 TCP 수신 포트 중복 없음" : $"사용 중: {string.Join(", ", occupied)}. 기존 제품이 사용 중일 수 있어 충돌로 단정하지 않습니다.", "설치 프로그램은 빈 포트를 선택합니다. 프로세스 소유권·UDP·실제 bind 가능 여부는 설치 단계에서 추가 확인합니다."));
        }
        catch (Exception ex) when (ex is NetworkInformationException or UnauthorizedAccessException or System.Security.SecurityException)
        { Add(new("ports", "설치 환경", "TCP 포트 사용 현황", CheckState.Unknown, false, "접근 제한으로 포트 목록을 확인하지 못했습니다.", "권한을 확인한 후 다시 검사하세요. 포트 조회 실패를 빈 포트로 판단하지 않습니다.")); }
    }
    private static async Task<CheckState> ProbeHttp(string url, CancellationToken ct, bool registry = false)
    {
        using var handler = new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false, UseProxy = registry };
        using var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(6) };
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
            return response.IsSuccessStatusCode || registry && response.StatusCode == HttpStatusCode.Unauthorized ? CheckState.Pass : CheckState.Warning;
        }
        catch (OperationCanceledException) { ct.ThrowIfCancellationRequested(); return CheckState.Unknown; }
        catch (HttpRequestException) { return CheckState.Unknown; }
    }
}
