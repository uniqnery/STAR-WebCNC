using System.Text.Json;
using PCCheck;

var count = 0;
void Assert(bool ok, string name) { if (!ok) throw new Exception("FAIL " + name); Console.WriteLine("PASS " + name); count++; }
using var rules = System.Reflection.Assembly.GetExecutingAssembly().GetManifestResourceStream("rules.json")!;
var policy = JsonSerializer.Deserialize<Policy>(rules, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
CheckResult Item(CheckState state, bool required = true) => new("a", "test", "test", state, required, "");
Assert(Verdict.Evaluate([Item(CheckState.Pass)]) == "설치 가능", "all required checks pass");
Assert(Verdict.Evaluate([Item(CheckState.Pass), Item(CheckState.Warning, false)]).Contains("주의"), "warnings retained");
Assert(Verdict.Evaluate([Item(CheckState.Unknown)]) == "확인 불가", "unknown required check blocks green");
Assert(Verdict.Evaluate([]) == "확인 불가", "empty results never green");
Assert(Verdict.Evaluate([Item(CheckState.Unknown), Item(CheckState.NeedsAction)]) == "준비 필요", "known preparation takes priority");
Assert(Verdict.Evaluate([Item(CheckState.Unsupported), Item(CheckState.NeedsAction)]) == "지원 기준 미달", "unsupported priority");
CheckState Wsl(CommandResult result) => DiagnosticEngine.EvaluateWsl(result, policy.MinimumWsl, out _);
Assert(Wsl(new(0, "WSL 버전: 2.1.5.0\n커널 버전: 6.6.1")) == CheckState.Pass, "localized WSL version");
Assert(Wsl(new(0, "WSL version: 2.0.0.0")) == CheckState.NeedsAction, "old WSL");
Assert(Wsl(new(0, "unrecognized response")) == CheckState.Unknown, "unparseable WSL");
Assert(Wsl(new(0, "Kernel version: 6.6.1")) == CheckState.Unknown, "kernel version is not WSL version");
Assert(Wsl(new(-1, "", TimedOut: true)) == CheckState.Unknown, "WSL timeout");
Assert(Wsl(new(-1, "", Missing: true)) == CheckState.NeedsAction, "WSL missing");
Assert(Wsl(new(0, "W\0S\0L\0: 3.0.0.0")) == CheckState.Pass, "WSL null-byte output");
CheckState Docker(CommandResult result) => DiagnosticEngine.EvaluateDocker(result, out _);
Assert(Docker(new(0, "{\"OSType\":\"linux\",\"ServerVersion\":\"29.0\"}")) == CheckState.Pass, "Linux engine actual response");
Assert(Docker(new(0, "{\"OSType\":\"windows\"}")) == CheckState.NeedsAction, "Windows containers rejected");
Assert(Docker(new(0, "{}")) == CheckState.Unknown, "incomplete engine response");
Assert(Docker(new(-1, "Docker client present")) == CheckState.Unknown, "CLI presence is not engine success");
Assert(DiagnosticEngine.IsLocalDockerEndpoint("npipe:////./pipe/dockerDesktopLinuxEngine"), "local Desktop pipe allowed");
Assert(!DiagnosticEngine.IsLocalDockerEndpoint("tcp://192.168.0.1:2375"), "remote TCP rejected");
Assert(!DiagnosticEngine.IsLocalDockerEndpoint("ssh://user@host"), "remote SSH rejected");
Assert(!DiagnosticEngine.IsLocalDockerEndpoint("npipe:////server/pipe/docker_engine"), "remote named pipe rejected");
var host = new HostSnapshot { Caption = "Windows 11 Pro", Edition = "Professional", Build = 26100, ProductType = 1, MemoryGB = 16, FreeMemoryGB = 8, Cores = 4, Virtualization = true, Slat = true, Elevated = true, WslFeature = "Enabled", VmFeature = "Enabled", LanmanState = "Running", LanmanStart = "Auto", DesktopVersion = "4.1", DockerPath = "docker.exe" };
CheckResult HostItem(string id) => DiagnosticEngine.EvaluateHost(host, policy).Single(c => c.Id == id);
Assert(HostItem("windows-build").State == CheckState.Pass, "supported technical build");
Assert(HostItem("windows-support").State == CheckState.Unknown, "servicing eligibility never inferred from build");
host.ProductType = 3;
Assert(HostItem("windows-build").State == CheckState.Unsupported, "Windows Server rejected");
host.ProductType = 1; host.Build = 19044;
Assert(HostItem("windows-build").State == CheckState.Unsupported, "old Windows build rejected");
host.Build = 26100; host.MemoryGB = 7.9;
Assert(HostItem("memory").State == CheckState.Warning, "8 GB hardware rounding tolerated");
host.MemoryGB = 4;
Assert(HostItem("memory").State == CheckState.Unsupported, "insufficient RAM");
host.MemoryGB = 15.6;
Assert(HostItem("memory").State == CheckState.Pass, "16 GB hardware reserved memory tolerated");
Assert(HostItem("free-memory").State == CheckState.Pass, "available memory independently checked");
host.MemoryGB = 16; host.Virtualization = false; host.Hypervisor = true; host.Slat = false;
Assert(HostItem("virtualization").State == CheckState.Pass && HostItem("slat").State == CheckState.Pass, "active hypervisor handles masked firmware properties");
host.Hypervisor = false; host.WslFeature = "Unknown"; host.Elevated = false;
Assert(HostItem("feature-wsl").State == CheckState.Unknown && HostItem("feature-wsl").Action.Contains("관리자"), "unprivileged feature query unknown");
host.WslFeature = "EnablePending";
Assert(HostItem("feature-wsl").State == CheckState.NeedsAction, "feature pending reboot");

var runner = new CommandRunner();
var timeout = await runner.RunAsync("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep -Seconds 10"], TimeSpan.FromMilliseconds(200), CancellationToken.None);
Assert(timeout.TimedOut, "command timeout terminates diagnostic child");
using (var cancel = new CancellationTokenSource(200))
{
    var cancelled = false;
    try { await runner.RunAsync("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep -Seconds 10"], TimeSpan.FromSeconds(20), cancel.Token); }
    catch (OperationCanceledException) { cancelled = true; }
    Assert(cancelled, "command cancellation propagated");
}
var missing = await runner.RunAsync("PCCheck-Nonexistent-Executable-123.exe", [], TimeSpan.FromSeconds(2), CancellationToken.None);
Assert(missing.Missing, "missing executable handled");
var bounded = await runner.RunAsync("powershell.exe", ["-NoProfile", "-Command", "[Console]::Out.Write(('x'*70000)); [Console]::Error.Write(('secret'*20000))"], TimeSpan.FromSeconds(10), CancellationToken.None);
Assert(bounded.ExitCode == 0 && bounded.Output.Length == 65536 && !bounded.Output.Contains("secret"), "both pipes drained and stderr excluded");

var fixture = Path.Combine(Path.GetTempPath(), "PCCheck-tests-" + Guid.NewGuid());
Directory.CreateDirectory(fixture);
var fake = new FakeRunner(host);
var report = await new DiagnosticEngine(policy, fake).RunAsync(new(fixture, false), null, CancellationToken.None);
Assert(report.Checks.Any(c => c.Id == "docker-engine" && c.State == CheckState.Pass), "full engine local Docker route");
Assert(report.Checks.All(c => !c.Detail.Contains("secret-value")), "raw Docker metadata not exported");
Assert(!fake.Calls.Any(c => c.Contains("start") || c.Contains("stop") || c.Contains("pull") || c.Contains("compose up")), "no service or container mutations");
fake.Remote = true; fake.Calls.Clear();
report = await new DiagnosticEngine(policy, fake).RunAsync(new(fixture, false), null, CancellationToken.None);
Assert(report.Checks.Any(c => c.Id == "docker-engine" && c.State == CheckState.Unknown) && !fake.Calls.Any(c => c.Contains(" info ")), "remote context never queried for engine info");
var marker = Path.Combine(fixture, "installation.json");
await File.WriteAllTextAsync(marker, "{\"product\":\"OtherProduct\",\"accessSecret\":\"DO-NOT-EXPORT\"}");
var before = await File.ReadAllBytesAsync(marker);
report = await new DiagnosticEngine(policy, fake).RunAsync(new(fixture, false), null, CancellationToken.None);
Assert(report.Checks.Any(c => c.Id == "existing" && c.State == CheckState.Unknown), "foreign installation marker rejected");
Assert(before.SequenceEqual(await File.ReadAllBytesAsync(marker)), "installation data unchanged");
Assert(!JsonSerializer.Serialize(report).Contains("DO-NOT-EXPORT"), "installation secrets excluded");
File.Delete(marker); Directory.Delete(fixture);
Console.WriteLine($"Passed {count} checks.");

sealed class FakeRunner(HostSnapshot host) : ICommandRunner
{
    public bool Remote { get; set; }
    public List<string> Calls { get; } = [];
    public Task<CommandResult> RunAsync(string file, IEnumerable<string> args, TimeSpan timeout, CancellationToken cancellation)
    {
        var command = " " + string.Join(" ", args) + " "; Calls.Add(command);
        var result = file == "powershell.exe" ? JsonSerializer.Serialize(host) :
            file == "wsl.exe" ? "WSL version: 3.0.0.0" :
            command.Contains("context inspect") ? JsonSerializer.Serialize(Remote ? "ssh://remote" : "npipe:////./pipe/dockerDesktopLinuxEngine") :
            command.Contains(" info ") ? "{\"OSType\":\"linux\",\"ServerVersion\":\"29.0\",\"secret\":\"secret-value\"}" : "Docker 29.0";
        return Task.FromResult(new CommandResult(0, result));
    }
}
