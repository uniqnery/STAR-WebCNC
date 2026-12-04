using System.Diagnostics;
using System.Text;

namespace PCCheck;

public record CommandResult(int ExitCode, string Output, bool TimedOut = false, bool Missing = false);
public interface ICommandRunner
{
    Task<CommandResult> RunAsync(string file, IEnumerable<string> args, TimeSpan timeout, CancellationToken cancellation);
}
public sealed class CommandRunner : ICommandRunner
{
    public async Task<CommandResult> RunAsync(string file, IEnumerable<string> args, TimeSpan timeout, CancellationToken cancellation)
    {
        var start = new ProcessStartInfo(file) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
        foreach (var arg in args) start.ArgumentList.Add(arg);
        if (start.ArgumentList.Contains("--host"))
            foreach (var name in new[] { "DOCKER_CONTEXT", "DOCKER_HOST", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH" }) start.Environment.Remove(name);
        try
        {
            using var process = new Process { StartInfo = start };
            process.Start();
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            deadline.CancelAfter(timeout);
            // Bound pipe reads as well as process exit; inherited pipes must not hang completion.
            var output = ReadBounded(process.StandardOutput, deadline.Token);
            var error = ReadBounded(process.StandardError, deadline.Token);
            try { await Task.WhenAll(process.WaitForExitAsync(deadline.Token), output, error).WaitAsync(deadline.Token); }
            catch (OperationCanceledException)
            {
                // Only this tool's child commands are terminated. WSL/Docker services are untouched.
                try { process.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
                cancellation.ThrowIfCancellationRequested();
                return new(-1, "검사 명령의 응답 시간이 초과됐습니다.", TimedOut: true);
            }
            var stdout = await output;
            await error; // Do not expose arbitrary stderr, credentials or environment values in reports.
            return new(process.ExitCode, stdout.Replace("\0", ""));
        }
        catch (System.ComponentModel.Win32Exception) { return new(-1, "실행 파일을 찾거나 실행할 수 없습니다.", Missing: true); }
    }
    private static async Task<string> ReadBounded(StreamReader reader, CancellationToken cancellation)
    {
        var result = new StringBuilder();
        var buffer = new char[2048];
        int read;
        while ((read = await reader.ReadAsync(buffer.AsMemory(), cancellation)) > 0)
            if (result.Length < 65536) result.Append(buffer, 0, Math.Min(read, 65536 - result.Length));
        return result.ToString();
    }
}
