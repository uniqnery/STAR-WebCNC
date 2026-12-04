using System.Text.Json.Serialization;

namespace PCCheck;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum CheckState { Pass, Warning, NeedsAction, Unsupported, Unknown }
public record CheckResult(string Id, string Category, string Name, CheckState State, bool Required, string Detail, string Action = "", string? Guide = null);
public record CheckOptions(string DataDirectory, bool CheckInternet = true);
public record DiagnosticReport(DateTimeOffset CheckedAt, string ToolVersion, string PolicyVersion, string Verdict, IReadOnlyList<CheckResult> Checks);
public static class Verdict
{
    public static string Evaluate(IEnumerable<CheckResult> checks)
    {
        var required = checks.Where(c => c.Required).ToArray();
        if (required.Any(c => c.State == CheckState.Unsupported)) return "지원 기준 미달";
        if (required.Any(c => c.State == CheckState.NeedsAction)) return "준비 필요";
        if (required.Length == 0 || required.Any(c => c.State == CheckState.Unknown)) return "확인 불가";
        return checks.Any(c => c.State != CheckState.Pass) ? "설치 가능 · 주의 항목 확인" : "설치 가능";
    }
}
public sealed class Policy
{
    public string Version { get; set; } = "";
    public int Windows10Build { get; set; }
    public int Windows11Build { get; set; }
    public int MinimumMemoryGB { get; set; }
    public int RecommendedMemoryGB { get; set; }
    public int MinimumDiskGB { get; set; }
    public int RecommendedDiskGB { get; set; }
    public int MinimumCores { get; set; }
    public string MinimumWsl { get; set; } = "";
    public string DockerGuide { get; set; } = "";
    public string WslGuide { get; set; } = "";
    public string[] NetworkUrls { get; set; } = [];
    public int[] DefaultPorts { get; set; } = [];
}
