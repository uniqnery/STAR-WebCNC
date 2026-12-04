using System.Reflection;
using System.Text.Json;
using PCCheck;
using PCCheckApp;

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        using var rules = Assembly.GetExecutingAssembly().GetManifestResourceStream("rules.json")!;
        var policy = JsonSerializer.Deserialize<Policy>(rules, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        using var form = new MainForm(policy, new FixtureRunner());
        T Field<T>(string name) => (T)typeof(MainForm).GetField(name, BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(form)!;
        void Assert(bool value, string name) { if (!value) throw new Exception(name); Console.WriteLine("PASS " + name); }
        var output = Path.GetFullPath(args.Length > 0 ? args[0] : "output/pc-check/ui-verification");
        Directory.CreateDirectory(output);
        form.Show(); Application.DoEvents();
        // The normal application uses Application.Run; install its UI context in this bounded harness.
        SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
        Assert(Field<Button>("start").Enabled && !Field<Button>("save").Enabled, "initial button state");
        Field<CheckBox>("internet").Checked = false;
        Field<TextBox>("directory").Text = output;
        Field<Button>("start").PerformClick();
        var deadline = DateTime.UtcNow.AddSeconds(20);
        while (!Field<Button>("start").Enabled && DateTime.UtcNow < deadline) { Application.DoEvents(); Thread.Sleep(20); }
        Application.DoEvents();
        Assert(Field<Button>("save").Enabled, "completed result export enabled");
        Assert(!Field<Button>("cancel").Enabled, "completion restores controls");
        Assert(Field<Label>("status").Text == "확인 불가", "required unknown not presented as success");
        Assert(Field<DataGridView>("grid").Rows.Count >= 15, "check results displayed");
        var grid = Field<DataGridView>("grid");
        var row = grid.Rows.Cast<DataGridViewRow>().First(r => (r.Tag as CheckResult)?.Guide != null);
        grid.ClearSelection(); row.Selected = true; Application.DoEvents();
        Assert(Field<Button>("guide").Enabled && Field<TextBox>("detail").Text.Contains("필수"), "selection displays action and guide");
        foreach (var size in new[] { new Size(1120, 800), new Size(840, 640) })
        {
            form.Size = size; form.PerformLayout(); Application.DoEvents();
            Assert(grid.Height > 80 && Field<TextBox>("detail").Height >= 100, "usable table and details " + size);
            var panel = (TableLayoutPanel)form.Controls[0];
            Assert(panel.Controls.Cast<Control>().All(c => c.Right <= panel.ClientSize.Width && c.Bottom <= panel.ClientSize.Height), "content stays inside window " + size);
            using var bitmap = new Bitmap(form.Width, form.Height); form.DrawToBitmap(bitmap, new Rectangle(Point.Empty, form.Size));
            bitmap.Save(Path.Combine(output, $"pc-check-{size.Width}x{size.Height}.png"));
        }
        form.Close();
        using var cancelling = new MainForm(policy, new BlockingRunner());
        cancelling.Show(); Application.DoEvents();
        var cancelStart = (Button)typeof(MainForm).GetField("start", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(cancelling)!;
        var cancelButton = (Button)typeof(MainForm).GetField("cancel", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(cancelling)!;
        var cancelStatus = (Label)typeof(MainForm).GetField("status", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(cancelling)!;
        SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
        cancelStart.PerformClick();
        Assert(cancelButton.Enabled && !cancelStart.Enabled, "running state prevents concurrent start");
        cancelButton.PerformClick();
        deadline = DateTime.UtcNow.AddSeconds(5);
        while (!cancelStart.Enabled && DateTime.UtcNow < deadline) { Application.DoEvents(); Thread.Sleep(20); }
        Assert(cancelStart.Enabled && cancelStatus.Text.Contains("취소"), "cancel restores UI without success verdict");
        cancelling.Close();
        Console.WriteLine("Passed 12 UI checks; rendered two desktop sizes.");
    }
    private sealed class FixtureRunner : ICommandRunner
    {
        public Task<CommandResult> RunAsync(string file, IEnumerable<string> args, TimeSpan timeout, CancellationToken cancellation)
        {
            var command = string.Join(" ", args);
            return Task.FromResult(new CommandResult(0, file == "powershell.exe" ? JsonSerializer.Serialize(new HostSnapshot { Caption = "Windows 11 Pro", Build = 26100, ProductType = 1, MemoryGB = 16, Cores = 4, Hypervisor = true, WslFeature = "Enabled", VmFeature = "Enabled", Elevated = true, LanmanState = "Running", LanmanStart = "Auto", DesktopVersion = "4.1" }) : file == "wsl.exe" ? "WSL 3.0.0.0" : command.Contains("context inspect") ? "\"npipe:////./pipe/dockerDesktopLinuxEngine\"" : command.Contains("info") ? "{\"OSType\":\"linux\"}" : "Docker version 29.0"));
        }
    }
    private sealed class BlockingRunner : ICommandRunner
    {
        public async Task<CommandResult> RunAsync(string file, IEnumerable<string> args, TimeSpan timeout, CancellationToken cancellation)
        { await Task.Delay(Timeout.Infinite, cancellation); return new(0, ""); }
    }
}
