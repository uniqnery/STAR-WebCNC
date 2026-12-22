using StarWebCNC.Agent.Commands;
using StarWebCNC.Agent.Template;
using StarWebCNC.Agent.Collectors;
using StarWebCNC.Agent.Mqtt;
using StarWebCNC.Agent.Configuration;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Logging.Abstractions;
int checks = 0;
void Check(bool condition) { if (!condition) throw new Exception($"Check {checks + 1} failed"); checks++; }
double current = .1;
var delta = VerifiedDataWrite.Execute(() => current, v => { current = v; return true; }, 999, .02);
Check(delta.ErrorCode == null && Math.Abs(delta.Value!.Value - .12) < .000001 && delta.BeforeValue == .1);
var next = VerifiedDataWrite.Execute(() => current, v => { current = v; return true; }, 0, .02);
Check(Math.Abs(next.Value!.Value - .14) < .000001);
bool called = false;
Check(VerifiedDataWrite.Execute(() => null, v => { called = true; return true; }, 1).ErrorCode == "READ_BEFORE_FAILED" && !called);
Check(VerifiedDataWrite.Execute(() => .1, _ => true, 1).ErrorCode == "WRITE_UNCONFIRMED");
Check(VerifiedDataWrite.Execute(() => .1, _ => false, 1).ErrorCode == "WRITE_UNCONFIRMED");
Check(VerifiedDataWrite.Execute(() => .1, _ => true, double.NaN).ErrorCode == "INVALID_PARAMS");
Check(VerifiedDataWrite.Execute(() => .1, _ => true, 0, double.PositiveInfinity).ErrorCode == "INVALID_PARAMS");
var page = new TopBarInterlockPageConfig { Fields = new() { new() { PmcAddr = "X0.1", Contact = "A" } } };
Check(page.Signature == "1|X0.1:A");
Check(!page.Evaluate(_ => false));
Check(!page.Evaluate(_ => null));
Check(page.Evaluate(_ => true));
page.Fields[0].Contact = "B";
Check(page.Evaluate(_ => false));
Check(!page.Evaluate(_ => null));
page.Fields.Add(new() { PmcAddr = "G8.4", Contact = "A" });
Check(!page.Evaluate(a => a.Type == "G" ? false : false));
page.InterlockEnabled = false;
Check(page.Evaluate(_ => null));
var handler = System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(typeof(CommandHandler));
var control = typeof(CommandHandler).GetMethod("IsControlCommand", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;
Check((bool)control.Invoke(handler, new object[] { "PMC_WRITE" })!);
var data = typeof(CommandHandler).GetMethod("IsNcDataWriteCommand", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;
Check(!(bool)data.Invoke(handler, new object[] { "PMC_WRITE" })!);
Check((bool)data.Invoke(handler, new object[] { "WRITE_OFFSET" })!);
var edges = new M20EdgeDetector();
Check(M20CompletionRules.Classify(true, false) == M20CompletionKind.SkipFirst);
Check(M20CompletionRules.Classify(true, true) == M20CompletionKind.SkipFirst);
Check(M20CompletionRules.Classify(false, true) == M20CompletionKind.Path2Only);
Check(M20CompletionRules.Classify(false, false) == M20CompletionKind.Production);
Check(!edges.Observe(true)); Check(!edges.Observe(true)); Check(!edges.Observe(false)); Check(edges.Observe(true)); Check(!edges.Observe(true));
edges.Reset(); Check(!edges.Observe(true)); Check(!edges.Observe(false)); Check(edges.Observe(true));
var settings = Options.Create(new AgentSettings { MachineId = "MC-99999" });
var mqtt = new MqttService(NullLogger<MqttService>.Instance, settings);
var journal = new ProductionOutbox(mqtt, settings, NullLogger<ProductionOutbox>.Instance);
var completion = new ProductionCompletion { ProgramNo = "O1001", ProgramComment = "PART-A" };
journal.Record(completion);
var journalPath = Path.Combine(AppContext.BaseDirectory, "production-outbox", "MC-99999", completion.EventId + ".json");
Check(File.Exists(journalPath));
var saved = Newtonsoft.Json.JsonConvert.DeserializeObject<ProductionCompletion>(File.ReadAllText(journalPath))!;
Check(saved.EventId == completion.EventId && saved.ProgramComment == "PART-A" && saved.MachineId == "MC-99999" && saved.RunId != null);
journal.Acknowledge("../../anything"); Check(File.Exists(journalPath));
var reopened = new ProductionOutbox(mqtt, settings, NullLogger<ProductionOutbox>.Instance);
Check(File.Exists(journalPath)); reopened.Acknowledge(completion.EventId); Check(!File.Exists(journalPath));
Check(CounterJournal.MachineState(true, true) == "running");
Check(CounterJournal.MachineState(false, true) == "alarm_stop");
Check(CounterJournal.MachineState(false, false) == "idle");
Check(CounterJournal.MachineState(null, null) == "unknown");
var counterSettings = Options.Create(new AgentSettings { MachineId = "MC-" + Random.Shared.Next(100000, 999999) });
var counterMqtt = new MqttService(NullLogger<MqttService>.Instance, counterSettings);
var counters = new CounterJournal(counterMqtt, counterSettings, NullLogger<CounterJournal>.Instance);
var counterPath = Path.Combine(AppContext.BaseDirectory, "counter-journal", counterSettings.Value.MachineId, "state.json");
CounterJournalState ReadJournal() => Newtonsoft.Json.JsonConvert.DeserializeObject<CounterJournalState>(File.ReadAllText(counterPath))!;
var sample = new CounterSample { ProgramNo="O1001",ProgramComment="A",CounterSource="macro:900",Count=100,Preset=200,State="running",Green=true,Red=false };
counters.Observe(sample);
Check(ReadJournal().Pending.Count == 1 && ReadJournal().LastCounter!.Count == 100);
counters.Observe(sample with { At=DateTime.UtcNow,ExecutingProgramNo="O2000" });
Check(ReadJournal().Pending.Count == 1); // subprogram transitions are not production changes
counters.Observe(sample with { At=DateTime.UtcNow,Count=101 });
Check(ReadJournal().Pending.Last().CounterBefore!.Count == 100 && ReadJournal().LastCounter!.Count == 101);
var countBeforeRestart = ReadJournal().Pending.Count;
var recoveredCounters = new CounterJournal(counterMqtt,counterSettings,NullLogger<CounterJournal>.Instance);
recoveredCounters.Observe(sample with { At=DateTime.UtcNow,Count=105 });
Check(ReadJournal().Pending.Count == countBeforeRestart + 1 && ReadJournal().Pending.Last().Gap);
recoveredCounters.BeginAdjustment("count",106,"manual-test");
Check(ReadJournal().LastCounter!.Count == 106 && ReadJournal().AdjustmentId == "manual-test");
var interruptedWrite = new CounterJournal(counterMqtt,counterSettings,NullLogger<CounterJournal>.Instance);
interruptedWrite.Observe(sample with { At=DateTime.UtcNow,Count=500 });
Check(ReadJournal().Pending.Last().AdjustmentId == "manual-test" && ReadJournal().AdjustmentId == null);
interruptedWrite.Disconnected();
Check(ReadJournal().Last!.State == "unknown" && ReadJournal().LastCounter!.Count == 500);
interruptedWrite.Observe(sample with {At=DateTime.UtcNow,Count=null});
Check(ReadJournal().LastCounter!.Count == 500);
interruptedWrite.Observe(sample with {At=DateTime.UtcNow,Count=501});
Check(ReadJournal().Pending.Last().Gap && ReadJournal().Pending.Last().CounterBefore!.Count == 500);
interruptedWrite.Observe(sample with {At=DateTime.UtcNow,Count=999,CounterSource="FALLBACK_TEMPLATE:macro:900"});
Check(ReadJournal().Last!.Count == null && ReadJournal().LastCounter!.Count == 501);
interruptedWrite.Observe(sample with {At=DateTime.UtcNow,Count=502});
Check(ReadJournal().Pending.Last().Gap && ReadJournal().Pending.Last().CounterBefore!.Count == 501);
foreach(var queued in ReadJournal().Pending.ToArray()) interruptedWrite.Acknowledge(queued.EventId);
Check(ReadJournal().Pending.Count == 0 && ReadJournal().LastCounter!.Count == 502);
File.Delete(counterPath); // only this test's randomly named journal file
int counterWrites = 0;
bool CounterWrite(double _) { counterWrites++; return true; }
Check(CounterWriteRules.WritePreset(101, () => 100, CounterWrite).ErrorCode == "PRESET_BELOW_COUNT_PLUS_TWO" && counterWrites == 0);
Check(CounterWriteRules.WritePreset(100, () => 100, CounterWrite).ErrorCode == "PRESET_BELOW_COUNT_PLUS_TWO" && counterWrites == 0);
Check(CounterWriteRules.WritePreset(102, () => 100, CounterWrite).Written && counterWrites == 1);
Check(CounterWriteRules.WritePreset(102, () => 101, CounterWrite).ErrorCode == "PRESET_BELOW_COUNT_PLUS_TWO" && counterWrites == 1);
Check(CounterWriteRules.WritePreset(102, () => null, CounterWrite).ErrorCode == "COUNT_READ_FAILED" && counterWrites == 1);
Check(CounterWriteRules.WritePreset(102, () => double.NaN, CounterWrite).ErrorCode == "COUNT_READ_FAILED" && counterWrites == 1);
Check(CounterWriteRules.WritePreset(102, () => 100.00000000000001, CounterWrite).Written && counterWrites == 2);
Check(CounterWriteRules.WritePreset(102.5, () => 100, CounterWrite).ErrorCode == "INVALID_COUNTER_VALUE" && counterWrites == 2);
Check(!CounterWriteRules.IsQuantity(-1) && !CounterWriteRules.IsQuantity(double.PositiveInfinity) && CounterWriteRules.IsQuantity(0));
Check(!CounterWriteRules.WritePreset(102, () => 100, _ => false).Written);
foreach (var kind in new[] { "macro", "pcode", "ddata" })
{
    string? used = null;
    double value = 12;
    double? Read(string selected) { used = selected; return value; }
    bool Write(string selected) { used = selected; value = 34; return true; }
    Check(ToolLifeVariables.Read(kind, () => Read("macro"), () => Read("pcode"), () => Read("ddata")) == 12 && used == kind);
    Check(ToolLifeVariables.Write(kind, () => Write("macro"), () => Write("pcode"), () => Write("ddata")) && used == kind);
    Check(ToolLifeVariables.Read(kind, () => Read("macro"), () => Read("pcode"), () => Read("ddata")) == 34 && used == kind);
}
Check(ToolLifeVariables.Read("pcode", () => throw new Exception("Wrong macro API"), () => null, () => throw new Exception("Wrong D API")) == null);
Check(ToolLifeVariables.Read("invalid", () => throw new Exception(), () => throw new Exception(), () => throw new Exception()) == null);
Check(!ToolLifeVariables.Write("invalid", () => throw new Exception(), () => throw new Exception(), () => throw new Exception()));
int toolWrites = 0;
Check(!VerifiedDataWrite.Execute(() => ToolLifeVariables.Read("pcode", () => 99, () => null, () => 88), _ => { toolWrites++; return true; }, 1).Written && toolWrites == 0);
var originalTemplate = new StarWebCNC.Agent.Template.MachineTemplate { TemplateId = "OLD", CounterSourceKey = "OLD" };
Check(originalTemplate.EffectiveCounterSourceKey == "OLD");
originalTemplate.TemplateId = "NEW";
Check(originalTemplate.EffectiveCounterSourceKey == "OLD");
Check(new StarWebCNC.Agent.Template.MachineTemplate { TemplateId = "LEGACY" }.EffectiveCounterSourceKey == "LEGACY");
var identityFolder = Path.Combine(Path.GetTempPath(), "stp-identity-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(identityFolder);
var oldDataFolder = Environment.GetEnvironmentVariable("SMART_THINKING_AGENT_DATA");
try {
    Environment.SetEnvironmentVariable("SMART_THINKING_AGENT_DATA", identityFolder);
    var referenceSettings = new AgentSettings { MachineId = "MC-TEST", TemplateId = "OLD" };
    var stableId = Guid.NewGuid().ToString();
    Check(StarWebCNC.Agent.Template.TemplateReferenceStore.Resolve(referenceSettings) == "OLD");
    Check(StarWebCNC.Agent.Template.TemplateReferenceStore.Pin(referenceSettings, stableId));
    Check(StarWebCNC.Agent.Template.TemplateReferenceStore.Resolve(referenceSettings) == stableId);
    referenceSettings.TemplateId = "OTHER";
    Check(StarWebCNC.Agent.Template.TemplateReferenceStore.Resolve(referenceSettings) == "OTHER");
    referenceSettings.TemplateId = stableId;
    Check(StarWebCNC.Agent.Template.TemplateReferenceStore.Pin(referenceSettings, stableId));
    Check(!StarWebCNC.Agent.Template.TemplateReferenceStore.Pin(referenceSettings, Guid.NewGuid().ToString()));
} finally { Environment.SetEnvironmentVariable("SMART_THINKING_AGENT_DATA", oldDataFolder); Directory.Delete(identityFolder, true); }
// 조작 직후 화면용 PMC 빠른 읽기: 조작 명령 뒤 3초 동안만 0.1초, 그 밖에는 평소 1초
{
    long f = System.Diagnostics.Stopwatch.Frequency;
    var boost = new PmcMonitorBoost(TimeSpan.FromMilliseconds(1000), TimeSpan.FromMilliseconds(100), TimeSpan.FromMilliseconds(3000));
    long t0 = 1_000 * f;
    Check(boost.Interval(t0) == TimeSpan.FromMilliseconds(1000) && !boost.ConsumeImmediate());
    boost.OnCommandExecuted("LIST_PROGRAMS", t0);
    boost.OnCommandExecuted("WRITE_OFFSET", t0);
    Check(!boost.IsBoosted(t0) && !boost.ConsumeImmediate());
    boost.OnCommandExecuted("pmc_write", t0);
    Check(boost.ConsumeImmediate() && !boost.ConsumeImmediate());
    Check(boost.Interval(t0 + 2 * f) == TimeSpan.FromMilliseconds(100));
    Check(boost.Interval(t0 + 3 * f + 1) == TimeSpan.FromMilliseconds(1000));
    boost.OnCommandExecuted("WRITE_MDI", t0 + 2 * f);
    Check(boost.Interval(t0 + 4 * f) == TimeSpan.FromMilliseconds(100));
    var off = new PmcMonitorBoost(TimeSpan.FromMilliseconds(1000), TimeSpan.FromMilliseconds(100), TimeSpan.Zero);
    off.OnCommandExecuted("PMC_WRITE", t0);
    Check(!off.IsBoosted(t0) && !off.ConsumeImmediate());
}
// 누른 키(reqAddr)의 램프 주소만 찾는다
{
    var lampTpl = new StarWebCNC.Agent.Template.MachineTemplate();
    lampTpl.PanelLayout.Add(new() { Keys = new() {
        new() { Id = "WORK_LIGHT", ReqAddr = "R6150.0", HasLamp = true, LampAddr = "D1.2" },
        new() { Id = "NO_LAMP", ReqAddr = "R6150.1", HasLamp = false, LampAddr = "D1.3" },
    } });
    lampTpl.PanelLayout.Add(new() { Keys = new() {
        new() { Id = "EDIT", ReqAddr = "R6136.0", HasLamp = true, LampAddr = "Y52.0" },
        new() { Id = "MEMORY", ReqAddr = "R6137.0", HasLamp = true, LampAddr = "Y52.1" },
    } });
    // 같은 그룹 램프만, 다른 그룹은 섞이지 않는다
    Check(lampTpl.LampAddrsForRequest("r6150.0").SequenceEqual(new[] { "D1.2" }));
    Check(lampTpl.LampAddrsForRequest("R6150.1").SequenceEqual(new[] { "D1.2" }));
    Check(lampTpl.LampAddrsForRequest("R6137.0").SequenceEqual(new[] { "Y52.0", "Y52.1" }));
    Check(lampTpl.LampAddrsForRequest("R9999.0").Count == 0 && lampTpl.LampAddrsForRequest(null).Count == 0);
}
Console.WriteLine($"Agent checks passed: {checks}; no CNC loaded or commanded.");
