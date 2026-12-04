using System.Text;
using System.Text.Json;
using PCCheck;

namespace PCCheckApp;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        using var stream = typeof(Program).Assembly.GetManifestResourceStream("rules.json")!;
        var policy = JsonSerializer.Deserialize<Policy>(stream, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        // Noninteractive validation uses the same engine as the desktop UI.
        if (args.Length > 0)
        {
            if (args[0] != "--diagnose" || args.Length != 2) return;
            try
            {
                using var limit = new CancellationTokenSource(TimeSpan.FromMinutes(3));
                var report = new DiagnosticEngine(policy, new CommandRunner()).RunAsync(new CheckOptions(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "SmartThinkingPro"), false), null, limit.Token).GetAwaiter().GetResult();
                File.WriteAllText(Path.GetFullPath(args[1]), JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }), new UTF8Encoding(false));
            }
            catch { Environment.ExitCode = 1; }
            return;
        }
        Application.Run(new MainForm(policy));
    }
}
