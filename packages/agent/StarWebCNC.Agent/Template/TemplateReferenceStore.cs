using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;
using StarWebCNC.Agent.Configuration;

namespace StarWebCNC.Agent.Template;

// Preserve UUID resolution across restarts for legacy configurations that use a display ID.
public static class TemplateReferenceStore
{
    private sealed record Reference(string ConfiguredId, string TemplateUuid);
    private static string FilePath(AgentSettings settings)
    {
        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(settings.Server.BaseUrl + "|" + settings.MachineId)))[..16];
        return Path.Combine(Environment.GetEnvironmentVariable("SMART_THINKING_AGENT_DATA") ?? AppContext.BaseDirectory, $"template-reference-{key}.json");
    }
    public static string Resolve(AgentSettings settings)
    {
        if (Guid.TryParse(settings.TemplateId, out _)) return settings.TemplateId;
        try {
            var saved = JsonConvert.DeserializeObject<Reference>(File.ReadAllText(FilePath(settings)));
            if (saved?.ConfiguredId == settings.TemplateId && Guid.TryParse(saved.TemplateUuid, out _)) return saved.TemplateUuid;
        } catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { }
        return settings.TemplateId;
    }
    public static bool Pin(AgentSettings settings, string uuid)
    {
        if (!Guid.TryParse(uuid, out _)) return false;
        if (Guid.TryParse(settings.TemplateId, out var configured)) return configured == Guid.Parse(uuid);
        var file = FilePath(settings);
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            File.WriteAllText(file + ".tmp", JsonConvert.SerializeObject(new Reference(settings.TemplateId, uuid)));
            File.Move(file + ".tmp", file, true);
            return true;
        } catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return false; }
    }
}
