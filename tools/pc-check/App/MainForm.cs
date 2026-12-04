using System.Diagnostics;
using System.Text;
using System.Text.Json;
using PCCheck;
using CheckState = PCCheck.CheckState;

namespace PCCheckApp;

public sealed class MainForm : Form
{
    private readonly Policy policy;
    private readonly ICommandRunner runner;
    private readonly TextBox directory = new() { Dock = DockStyle.Fill };
    private readonly CheckBox internet = new() { Text = "인터넷 연결 검사 (외부 HTTPS 요청)", Checked = true, AutoSize = true };
    private readonly Button start = new() { Text = "점검 시작", AutoSize = true };
    private readonly Button cancel = new() { Text = "취소", Enabled = false, AutoSize = true };
    private readonly Button save = new() { Text = "결과 저장", Enabled = false, AutoSize = true };
    private readonly Button guide = new() { Text = "선택 항목 안내", Enabled = false, AutoSize = true };
    private readonly Button browse = new() { Text = "폴더 선택", AutoSize = true };
    private readonly Label status = new() { Text = "점검 전", Dock = DockStyle.Fill, AutoSize = true, Font = new Font("맑은 고딕", 13, FontStyle.Bold) };
    private readonly DataGridView grid = new() { Dock = DockStyle.Fill, ReadOnly = true, AllowUserToAddRows = false, AllowUserToDeleteRows = false, AutoGenerateColumns = false, RowHeadersVisible = false, SelectionMode = DataGridViewSelectionMode.FullRowSelect, MultiSelect = false, BackgroundColor = Color.White, BorderStyle = BorderStyle.None, AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.AllCells };
    private readonly TextBox detail = new() { Dock = DockStyle.Fill, Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, BackColor = Color.FromArgb(243, 247, 252) };
    private CancellationTokenSource? cancellation;
    private DiagnosticReport? report;
    private bool closing;
    public MainForm(Policy policy, ICommandRunner? runner = null)
    {
        this.policy = policy;
        this.runner = runner ?? new CommandRunner();
        Text = "Smart Thinking Pro · PC 사전 점검 (개발 시험용 0.1.0)";
        Size = new Size(1120, 800); MinimumSize = new Size(840, 640); StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("맑은 고딕", 10); BackColor = Color.FromArgb(243, 247, 252);
        AutoScaleMode = AutoScaleMode.Dpi;
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(24), ColumnCount = 1, RowCount = 8 };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        layout.RowStyles.Add(new(SizeType.AutoSize)); layout.RowStyles.Add(new(SizeType.AutoSize)); layout.RowStyles.Add(new(SizeType.AutoSize)); layout.RowStyles.Add(new(SizeType.AutoSize)); layout.RowStyles.Add(new(SizeType.AutoSize)); layout.RowStyles.Add(new(SizeType.Percent, 100)); layout.RowStyles.Add(new(SizeType.Absolute, 120)); layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.Controls.Add(new Label { Text = "설치 전, 이 PC의 준비 상태를 확인하세요", AutoSize = true, Font = new Font(Font.FontFamily, 19, FontStyle.Bold), Margin = new Padding(0, 0, 0, 10) }, 0, 0);
        layout.Controls.Add(new Label { Text = "읽기 전용 점검 · Windows/서비스 설정과 기존 데이터는 변경하지 않습니다.", AutoSize = true, Margin = new Padding(0, 0, 0, 12) }, 0, 1);
        var path = new TableLayoutPanel { Dock = DockStyle.Top, AutoSize = true, ColumnCount = 3 };
        path.ColumnStyles.Add(new(SizeType.AutoSize)); path.ColumnStyles.Add(new(SizeType.Percent, 100)); path.ColumnStyles.Add(new(SizeType.AutoSize));
        path.Controls.Add(new Label { Text = "데이터 폴더", AutoSize = true, Anchor = AnchorStyles.Left }); path.Controls.Add(directory); path.Controls.Add(browse);
        directory.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "SmartThinkingPro");
        layout.Controls.Add(path, 0, 2);
        var actions = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, Margin = new Padding(0, 10, 0, 10) };
        actions.Controls.AddRange([start, cancel, save, guide, internet]); layout.Controls.Add(actions, 0, 3);
        layout.Controls.Add(status, 0, 4);
        foreach (var (name, weight) in new[] { ("분류", 13f), ("점검 항목", 23f), ("결과", 14f), ("확인 내용", 50f) })
            grid.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = name, AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill, FillWeight = weight, SortMode = DataGridViewColumnSortMode.NotSortable });
        grid.DefaultCellStyle.WrapMode = DataGridViewTriState.True;
        grid.DefaultCellStyle.SelectionBackColor = Color.FromArgb(218, 233, 250); grid.DefaultCellStyle.SelectionForeColor = Color.Black;
        grid.CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal;
        layout.Controls.Add(grid, 0, 5); layout.Controls.Add(detail, 0, 6);
        layout.Controls.Add(new Label { Text = $"기준 {policy.Version} · 설치 가능 여부와 실제 설비·카메라 처리 성능은 별개입니다. 필수 항목 미확인은 정상으로 판정하지 않습니다.", AutoSize = true, Margin = new Padding(0, 10, 0, 0) }, 0, 7);
        Controls.Add(layout);
        start.Click += async (_, _) => await Run();
        cancel.Click += (_, _) => cancellation?.Cancel();
        save.Click += (_, _) => Save();
        browse.Click += (_, _) => { using var dialog = new FolderBrowserDialog { SelectedPath = directory.Text, ShowNewFolderButton = false }; if (dialog.ShowDialog(this) == DialogResult.OK) directory.Text = dialog.SelectedPath; };
        grid.SelectionChanged += (_, _) => ShowDetail();
        guide.Click += (_, _) =>
        {
            if (Selected()?.Guide is not string url || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != "https") return;
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch { MessageBox.Show(this, "브라우저를 열지 못했습니다. 보고서의 안내 주소를 직접 확인하세요."); }
        };
        FormClosing += (_, e) => { if (cancellation is not null) { closing = true; e.Cancel = true; cancellation.Cancel(); } };
    }
    private CheckResult? Selected() => grid.SelectedRows.Count > 0 ? grid.SelectedRows[0].Tag as CheckResult : null;
    private void ShowDetail()
    {
        var row = Selected(); guide.Enabled = row?.Guide is not null;
        if (row is not null) detail.Text = $"{row.Name} · {(row.Required ? "필수" : "참고")}\r\n{row.Detail}\r\n{row.Action}";
        else detail.Text = "점검 항목을 선택하면 조치 안내를 확인할 수 있습니다.";
    }
    private async Task Run()
    {
        try
        {
            var full = Path.GetFullPath(directory.Text);
            if (full.StartsWith(@"\\") || !Path.IsPathFullyQualified(directory.Text)) throw new ArgumentException();
        }
        catch { MessageBox.Show(this, "로컬 드라이브의 전체 데이터 폴더 경로를 선택하세요."); return; }
        report = null; grid.Rows.Clear(); detail.Clear(); save.Enabled = false;
        start.Enabled = directory.Enabled = browse.Enabled = internet.Enabled = false; cancel.Enabled = true;
        using var source = new CancellationTokenSource(TimeSpan.FromMinutes(3)); cancellation = source;
        status.Text = "점검 중… (최대 3분)";
        var updates = new Progress<CheckResult>(item =>
        {
            var index = grid.Rows.Add(item.Category, item.Name, StateLabel(item.State), item.Detail);
            grid.Rows[index].Tag = item;
            grid.Rows[index].DefaultCellStyle.ForeColor = item.State == CheckState.Pass ? Color.FromArgb(26, 110, 72) : item.State is CheckState.NeedsAction or CheckState.Unsupported ? Color.FromArgb(170, 50, 45) : Color.FromArgb(130, 96, 24);
        });
        try
        {
            var options = new CheckOptions(directory.Text, internet.Checked);
            report = await Task.Run(() => new DiagnosticEngine(policy, runner).RunAsync(options, updates, source.Token));
            status.Text = report.Verdict; save.Enabled = true;
        }
        catch (OperationCanceledException) { status.Text = "점검 취소 또는 전체 제한 시간 초과 · 완료 판정 없음"; }
        catch { status.Text = "점검 실패 · 완료 판정 없음"; detail.Text = "시스템 정보·경로 접근 중 오류가 발생했습니다. 권한과 선택 폴더를 확인하세요. 기존 설정은 변경하지 않았습니다."; }
        finally { cancellation = null; start.Enabled = directory.Enabled = browse.Enabled = internet.Enabled = true; cancel.Enabled = false; if (closing) Close(); }
    }
    public static string StateLabel(CheckState state) => state switch { CheckState.Pass => "정상", CheckState.Warning => "주의", CheckState.NeedsAction => "준비 필요", CheckState.Unsupported => "기준 미달", _ => "확인 불가" };
    private void Save()
    {
        if (report is null) return;
        using var dialog = new SaveFileDialog { Filter = "점검 보고서 JSON|*.json|점검 보고서 텍스트|*.txt", FileName = $"PC점검-{DateTime.Now:yyyyMMdd-HHmmss}.json" };
        if (dialog.ShowDialog(this) != DialogResult.OK) return;
        var content = dialog.FilterIndex == 1 ? JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }) :
            $"Smart Thinking Pro PC 사전 점검 {report.ToolVersion}\r\n{report.CheckedAt:O}\r\n기준 {report.PolicyVersion}\r\n결과: {report.Verdict}\r\n\r\n" + string.Join("\r\n\r\n", report.Checks.Select(c => $"[{StateLabel(c.State)}] {c.Category} / {c.Name}\r\n{c.Detail}\r\n{c.Action}\r\n{c.Guide}"));
        try { File.WriteAllText(dialog.FileName, content, new UTF8Encoding(false)); }
        catch { MessageBox.Show(this, "보고서를 저장하지 못했습니다. 저장 경로와 권한을 확인하세요."); }
    }
}
