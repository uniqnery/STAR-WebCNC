using System.IO.Pipes;
using System.Text;
using Microsoft.Extensions.Hosting;

namespace StarWebCNC.Agent;

// Optional local lifecycle channel for installed instances. No CNC commands are accepted.
public sealed class LocalShutdownService(IHostApplicationLifetime lifetime) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var name = Environment.GetEnvironmentVariable("SMART_THINKING_SHUTDOWN_PIPE");
        if (string.IsNullOrWhiteSpace(name)) return;
        if (!System.Text.RegularExpressions.Regex.IsMatch(name, "^SmartThinkingPro-[a-f0-9]{16}-[a-f0-9]{16}$")) return;
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await using var pipe = new NamedPipeServerStream(name, PipeDirection.InOut, 1,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync(stoppingToken);
                using var reader = new StreamReader(pipe, Encoding.UTF8, false, 1024, true);
                var request = await reader.ReadLineAsync(stoppingToken);
                if (request != "stop") continue;
                await pipe.WriteAsync(Encoding.UTF8.GetBytes("accepted\n"), stoppingToken);
                await pipe.FlushAsync(stoppingToken);
                lifetime.StopApplication();
                return;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { return; }
            catch (IOException) { await Task.Delay(250, stoppingToken); }
        }
    }
}
