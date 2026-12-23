using System.Diagnostics;
using System.Linq;
using System.Threading.Channels;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using StarWebCNC.Agent.Commands;
using StarWebCNC.Agent.Configuration;
using StarWebCNC.Agent.Focas;
using StarWebCNC.Agent.Mqtt;
using StarWebCNC.Agent.Template;

namespace StarWebCNC.Agent.Collectors;

/// <summary>
/// 데이터 수집 백그라운드 서비스
/// </summary>
public class DataCollectorService : BackgroundService
{
    private readonly ILogger<DataCollectorService> _logger;
    private readonly AgentSettings _settings;
    private readonly FocasConnection _connection;
    private readonly FocasDataReader _dataReader;
    private readonly MqttService _mqttService;
    private readonly TemplateLoader _templateLoader;
    private Dictionary<string, int>? _lastPmcBits;  // 직전 화면용 PMC 값 (누른 키 램프만 덮어 보낼 때 사용)
    private readonly CommandHandler _commandHandler;
    private readonly SchedulerManager _schedulerManager;

    // FOCAS 스레드에서만 처리하도록 명령 큐
    private readonly Channel<CommandMessage> _commandChannel =
        Channel.CreateBounded<CommandMessage>(new BoundedChannelOptions(32)
        {
            FullMode = BoundedChannelFullMode.DropOldest,
            SingleReader = true,
        });

    private readonly DateTime _startTime = DateTime.UtcNow;
    private readonly M20EdgeDetector _m20Edges = new();
    private readonly ProductionOutbox _productionOutbox;
    private readonly CounterJournal _counterJournal;
    // alarmNo → AlarmInfo: raise 시 전체 정보를 보존, clear 시 category/typeCode 로그에 사용
    private readonly Dictionary<int, AlarmInfo> _activeAlarms = new();
    private bool _alarmStateInitialized;
    // 모든 계통 기준 알람 여부 (마지막 알람 읽기 결과). cnc_statinfo는 PATH1만 보므로 경광등 빨강은 이것과 합친다.
    private volatile bool _alarmOnAnyPath;
    private DateTime _lastAlarmSnapshot = DateTime.MinValue;
    private static readonly TimeSpan AlarmSnapshotInterval = TimeSpan.FromSeconds(10);

    // CNC operator messages (PMC external and macro), read as the CNC's own text on a separate thread and handle.
    private readonly OperatorMessageReader _opMessages;

    private int _coordinateDecimalPlaces = 3; // CNC 파라미터 1013 bit1(ISC)로 자동 감지
    private long _lastMainPathDetails;
    private long _lastSubPathDetails;
    private long _lastTelemetryCounts;
    private (int Parts, int Preset, double CycleTime) _telemetryCounts;
    private MachineTemplate? _telemetryCountsTemplate;

    public DataCollectorService(
        ILogger<DataCollectorService> logger,
        IOptions<AgentSettings> options,
        FocasConnection connection,
        FocasDataReader dataReader,
        MqttService mqttService,
        TemplateLoader templateLoader,
        CommandHandler commandHandler,
        SchedulerManager schedulerManager, ProductionOutbox productionOutbox, CounterJournal counterJournal)
    {
        _logger = logger;
        _settings = options.Value;
        _connection = connection;
        _dataReader = dataReader;
        _mqttService = mqttService;
        _templateLoader = templateLoader;
        _commandHandler = commandHandler;
        _schedulerManager = schedulerManager;
        _productionOutbox = productionOutbox;
        _counterJournal = counterJournal;
        _opMessages = new OperatorMessageReader(logger, _settings.Cnc);

        // MQTT 명령을 FOCAS 스레드 큐로 전달 (스레드 친화성 보장)
        _mqttService.OnCommandReceived += cmd =>
        {
            // Identity is read-only metadata: it must also answer while CNC is off.
            // Do not move reloads or CNC reads/writes out of the FOCAS queue.
            if (string.Equals(cmd.Command, "GET_TEMPLATE_IDENTITY", StringComparison.OrdinalIgnoreCase))
            {
                var identity = _templateLoader.IdentityResult();
                return _mqttService.PublishCommandResultAsync(new CommandResultMessage {
                    MachineId = _settings.MachineId, CorrelationId = cmd.CorrelationId,
                    Status = identity == null ? "failure" : "success", Result = identity,
                    ErrorCode = identity == null ? "TEMPLATE_NOT_READY" : null
                });
            }
            bool written = _commandChannel.Writer.TryWrite(cmd);
            _logger.LogInformation("Command queued to FOCAS thread: {Cmd} (written={Written})", cmd.Command, written);
            return Task.CompletedTask;
        };

        // 스케줄러 명령을 SchedulerManager에 전달
        _mqttService.OnSchedulerCommandReceived += cmd =>
        {
            _schedulerManager.EnqueueCommand(cmd);
            return Task.CompletedTask;
        };
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation("Data collector service starting...");

        // MQTT 연결 — 브로커 미준비(Docker 시작 순서) 등으로 실패해도 재시도
        // .NET 8 BackgroundService는 throw 시 StopHost → 프로세스 종료하므로 반드시 내부 처리
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await _mqttService.ConnectAsync(stoppingToken);
                break;
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "MQTT connection failed. Retrying in 5 seconds...");
                try { await Task.Delay(5_000, stoppingToken); }
                catch (OperationCanceledException) { return; }
            }
        }

        if (stoppingToken.IsCancellationRequested) return;

        // 템플릿 로드 (실패 시 fallback 템플릿 사용, 예외 전파 없음)
        await _templateLoader.LoadTemplateAsync(stoppingToken);

        // ── FOCAS2 전용 스레드 실행 ─────────────────────────────────────
        // FOCAS2 DLL은 스레드 친화적(thread-affine): cnc_allclibhndl3를 호출한
        // 스레드에서만 이후 API가 동작함. LongRunning 전용 스레드를 사용하여
        // async await에 의한 스레드 전환을 완전히 차단.
        // ────────────────────────────────────────────────────────────────
        await Task.Factory.StartNew(
            () => RunFocasWorker(stoppingToken),
            stoppingToken,
            TaskCreationOptions.LongRunning,
            TaskScheduler.Default);
    }

    /// <summary>
    /// FOCAS 전용 스레드 진입점 — 모든 FOCAS API 호출이 이 스레드에서만 실행
    /// CNC 연결 실패 시 30초 간격으로 무한 재시도 (장비 전원 ON 대기)
    /// </summary>
    private void RunFocasWorker(CancellationToken stoppingToken)
    {
        _logger.LogInformation("FOCAS worker thread started.");

        // CNC 연결 — 실패해도 포기하지 않고 재시도
        while (!stoppingToken.IsCancellationRequested)
        {
            bool connected = _connection.ConnectAsync(stoppingToken).GetAwaiter().GetResult();
            if (connected) break;

            _logger.LogWarning("CNC connection failed. Retrying in 30 seconds...");
            stoppingToken.WaitHandle.WaitOne(30_000);
        }

        if (stoppingToken.IsCancellationRequested) return;

        // CNC 파라미터 1013 bit1(ISC)로 소수점 자리수 자동 감지
        _coordinateDecimalPlaces = _dataReader.ReadCoordinateDecimalPlaces();
        _logger.LogInformation("Coordinate decimal places detected: {Dp} (IS-{Is})",
            _coordinateDecimalPlaces, _coordinateDecimalPlaces == 4 ? "C" : "B");

        // After the main handle is up (the library has loaded its model DLL), open the message reader's own handle.
        _opMessages.Start();

        // 초기 상태 발행
        PublishAgentStatus("online").GetAwaiter().GetResult();

        var collector = _settings.Collector;
        var telemetryInterval = TimeSpan.FromMilliseconds(collector.TelemetryIntervalMs);
        var alarmInterval = TimeSpan.FromMilliseconds(collector.AlarmIntervalMs);
        var pmcInterval = TimeSpan.FromMilliseconds(collector.PmcIntervalMs);
        var pmcMonitorInterval = TimeSpan.FromMilliseconds(collector.PmcMonitorIntervalMs ?? collector.PmcIntervalMs);
        // 조작 직후에는 램프 반응을 빨리 보여주도록 화면용 PMC를 잠시 빠르게 읽는다.
        var pmcBoost = new PmcMonitorBoost(pmcMonitorInterval,
            TimeSpan.FromMilliseconds(collector.PmcBoostIntervalMs),
            TimeSpan.FromMilliseconds(collector.PmcBoostDurationMs));

        long lastTelemetry = 0;
        long lastAlarm = 0;
        long lastPmcMonitor = 0;
        long lastPmcControl = 0;

        static TimeSpan Remaining(long last, TimeSpan interval, long now) =>
            last == 0 ? TimeSpan.Zero : interval - Stopwatch.GetElapsedTime(last, now);

        void PollPmcControlIfDue()
        {
            var started = Stopwatch.GetTimestamp();
            if (Remaining(lastPmcControl, pmcInterval, started) > TimeSpan.Zero) return;

            if (lastPmcControl != 0)
                _logger.LogDebug("PMC control gap={Gap:F1}ms", Stopwatch.GetElapsedTime(lastPmcControl, started).TotalMilliseconds);
            lastPmcControl = started;
            try { DetectM20EdgeSync(); }
            catch (Exception ex) { _logger.LogError(ex, "Error in M20 edge detection"); }
            try { _schedulerManager.Tick(stoppingToken); }
            catch (Exception ex) { _logger.LogError(ex, "Error in scheduler tick"); }
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            // 연결 끊김 감지 시 재연결 시도
            if (!_connection.IsConnected)
            {
                _m20Edges.Reset();
                try { _counterJournal.Disconnected(); } catch (Exception ex) { _logger.LogError(ex, "Counter disconnect journal failed"); }
                _logger.LogWarning("CNC connection lost. Attempting reconnect...");
                PublishAgentStatus("reconnecting").GetAwaiter().GetResult();
                bool reconnected = _connection.ConnectAsync(stoppingToken).GetAwaiter().GetResult();
                if (!reconnected)
                {
                    _logger.LogWarning("Reconnect failed. Retrying in 30 seconds...");
                    stoppingToken.WaitHandle.WaitOne(30_000);
                    continue;
                }
                // 재연결 후 소수점 자리수 재감지
                _coordinateDecimalPlaces = _dataReader.ReadCoordinateDecimalPlaces();
                _logger.LogInformation("Coordinate decimal places re-detected: {Dp}", _coordinateDecimalPlaces);
                _dataReader.ResetPathTelemetry();
                _lastMainPathDetails = _lastSubPathDetails = _lastTelemetryCounts = 0;
                _telemetryCounts = default;
                PublishAgentStatus("online").GetAwaiter().GetResult();
            }

            // ── FOCAS 스레드에서 큐 명령 처리 (스레드 친화성 보장) ──
            var pressedLamps = new List<string>();
            while (_commandChannel.Reader.TryRead(out var cmd))
            {
                _logger.LogInformation("Executing command on FOCAS thread: {Cmd}", cmd.Command);
                try { _commandHandler.ExecuteOnFocasThread(cmd).GetAwaiter().GetResult(); }
                catch (Exception ex) { _logger.LogError(ex, "Error executing command: {Cmd}", cmd.Command); }
                pmcBoost.OnCommandExecuted(cmd.Command, Stopwatch.GetTimestamp());
                if (string.Equals(cmd.Command, "PMC_WRITE", StringComparison.OrdinalIgnoreCase))
                    pressedLamps.AddRange(_templateLoader.CurrentTemplate?.LampAddrsForRequest(
                        cmd.Params?.GetValueOrDefault("address")?.ToString()) ?? new List<string>());
                _logger.LogInformation("Command completed on FOCAS thread: {Cmd}", cmd.Command);
            }

            // 조작 직후에는 모니터·알람보다 먼저 램프를 읽어 보낸다.
            // 누른 키의 램프가 있으면 그 주소만 읽어 직전 값에 덮어 보내고, 전체 읽기는 빠른 주기로 이어서 한다.
            if (pmcBoost.ConsumeImmediate())
            {
                var boostStarted = Stopwatch.GetTimestamp();
                bool quick = false;
                try { quick = pressedLamps.Count > 0 && PublishPressedLampsSync(pressedLamps); }
                catch (Exception ex) { _logger.LogError(ex, "Error in pressed lamp read"); }
                if (!quick)
                {
                    lastPmcMonitor = boostStarted;
                    try { CollectAndPublishPmcBitsSync(); }
                    catch (Exception ex) { _logger.LogError(ex, "Error in PMC bits collection"); }
                }
                _logger.LogInformation("PMC lamp read after command={Pmc:F1}ms ({Kind})",
                    Stopwatch.GetElapsedTime(boostStarted).TotalMilliseconds,
                    quick ? "pressed " + string.Join(",", pressedLamps) : "full");
            }

            PollPmcControlIfDue();

            // ── 전체 텔레메트리 발행 (설정 주기) ──
            var now = Stopwatch.GetTimestamp();
            if (Remaining(lastTelemetry, telemetryInterval, now) <= TimeSpan.Zero)
            {
                lastTelemetry = now;
                try { CollectAndPublishTelemetrySync(PollPmcControlIfDue); }
                catch (Exception ex) { _logger.LogError(ex, "Error in telemetry collection"); }
                PollPmcControlIfDue();
            }

            // ── 알람 체크 (1000ms 주기) ──
            now = Stopwatch.GetTimestamp();
            if (Remaining(lastAlarm, alarmInterval, now) <= TimeSpan.Zero)
            {
                lastAlarm = now;
                try { CollectAndPublishAlarmsSync(); }
                catch (Exception ex) { _logger.LogError(ex, "Error in alarm collection"); }
                _logger.LogDebug("Alarm collection={Alarm:F1}ms", Stopwatch.GetElapsedTime(now).TotalMilliseconds);
                PollPmcControlIfDue();
            }

            now = Stopwatch.GetTimestamp();
            if (Remaining(lastPmcMonitor, pmcBoost.Interval(now), now) <= TimeSpan.Zero)
            {
                lastPmcMonitor = now;
                try { CollectAndPublishPmcBitsSync(); }
                catch (Exception ex) { _logger.LogError(ex, "Error in PMC bits collection"); }
                _logger.LogDebug("PMC monitor reads={Pmc:F1}ms", Stopwatch.GetElapsedTime(now).TotalMilliseconds);
            }

            now = Stopwatch.GetTimestamp();
            double remainingMs = Math.Min(
                Math.Min(Remaining(lastPmcControl, pmcInterval, now).TotalMilliseconds,
                    Remaining(lastPmcMonitor, pmcBoost.Interval(now), now).TotalMilliseconds),
                Math.Min(Remaining(lastTelemetry, telemetryInterval, now).TotalMilliseconds,
                    Remaining(lastAlarm, alarmInterval, now).TotalMilliseconds));
            if (remainingMs > 0)
                stoppingToken.WaitHandle.WaitOne((int)Math.Ceiling(remainingMs));
        }

        _logger.LogInformation("FOCAS worker thread exiting.");
    }

    public override void Dispose()
    {
        _opMessages.Dispose();
        base.Dispose();
    }

    // ── 동기 수집 메서드들 ─────────────────────────────────────────────

    /// <summary>
    /// 화면용 PMC 비트 수집 및 발행
    /// 인터락 어드레스 + 패널 램프 어드레스를 읽어 pmc_bits 토픽으로 발행.
    /// </summary>
    private void CollectAndPublishPmcBitsSync()
    {
        if (!_connection.IsConnected) return;

        var tpl = _templateLoader.CurrentTemplate;
        if (tpl == null) return;

        // 인터락 어드레스 + 패널 램프 어드레스 통합 수집
        var interlockAddrs = new[]
        {
            tpl.TopBarInterlock.Remote.Fields,
            tpl.TopBarInterlock.Scheduler.Fields,
            tpl.TopBarInterlock.Transfer.Fields,
            tpl.TopBarInterlock.Backup.Fields,
        }
        .SelectMany(fields => fields)
        .Where(f => f.Enabled && !string.IsNullOrWhiteSpace(f.PmcAddr))
        .Select(f => f.PmcAddr!);


        // G63.0: CNC 현재 표시 계통 (0=PATH1, 1=PATH2) — HEAD SELECT 키 결과
        var standardAddrs = new[] { "G63.0" };

        var uniqueAddrs = interlockAddrs
            .Concat(tpl.PanelLampAddrs)

            .Concat(tpl.ExtraPmcAddrs)
            .Concat(standardAddrs)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (uniqueAddrs.Count == 0) return;

        var pmcBits = _dataReader.ReadPmcBits(uniqueAddrs);

        if (pmcBits.Count == 0) return;
        _lastPmcBits = pmcBits;

        var msg = new PmcBitsMessage
        {
            RemoteInterlockSignature = tpl.TopBarInterlock.Remote.Signature,
            MachineId = _settings.MachineId,
            PmcBits   = pmcBits,
        };
        _mqttService.PublishPmcBitsAsync(msg).GetAwaiter().GetResult();
    }

    /// <summary>
    /// 누른 키의 램프 주소만 읽어 직전 화면용 PMC 값에 덮어 발행한다. 직전 값이 없거나 읽기에 실패하면 false.
    /// </summary>
    private bool PublishPressedLampsSync(IReadOnlyCollection<string> lampAddrs)
    {
        if (!_connection.IsConnected || _lastPmcBits == null) return false;
        var tpl = _templateLoader.CurrentTemplate;
        if (tpl == null) return false;

        var read = _dataReader.ReadPmcBits(lampAddrs.Distinct(StringComparer.OrdinalIgnoreCase));
        if (read.Count == 0) return false;

        var merged = new Dictionary<string, int>(_lastPmcBits, StringComparer.OrdinalIgnoreCase);
        foreach (var (addr, value) in read) merged[addr] = value;
        _lastPmcBits = merged;

        _mqttService.PublishPmcBitsAsync(new PmcBitsMessage
        {
            RemoteInterlockSignature = tpl.TopBarInterlock.Remote.Signature,
            MachineId = _settings.MachineId,
            PmcBits   = merged,
        }).GetAwaiter().GetResult();
        return true;
    }

    private void CollectAndPublishTelemetrySync(Action pollPmcControl)
    {
        if (!_connection.IsConnected) return;

        var started = Stopwatch.GetTimestamp();
        var status = _dataReader.ReadStatus();

        var template = _templateLoader.CurrentTemplate;
        if (!ReferenceEquals(_telemetryCountsTemplate, template))
        {
            _telemetryCountsTemplate = template;
            _lastTelemetryCounts = 0;
            _telemetryCounts = default;
        }
        bool hasSubPath = (template?.SystemInfo?.MaxPaths ?? 1) >= 2;
        var maxAxes = template?.SystemInfo?.MaxAxes ?? 0;
        int detailIntervalMs = _settings.Collector.TelemetryDetailIntervalMs.GetValueOrDefault();
        bool cacheDetails = detailIntervalMs > 0;
        // When throttled, refresh only the oldest detail group in each frame.
        long oldest = Math.Min(_lastMainPathDetails,
            Math.Min(hasSubPath ? _lastSubPathDetails : long.MaxValue,
                template != null ? _lastTelemetryCounts : long.MaxValue));
        bool detailsDue = oldest == 0 || Stopwatch.GetElapsedTime(oldest, started).TotalMilliseconds >= detailIntervalMs;
        bool refreshMain = !cacheDetails || (detailsDue && oldest == _lastMainPathDetails);
        bool refreshSub = !cacheDetails || (detailsDue && !refreshMain && oldest == _lastSubPathDetails);
        bool refreshCounts = !cacheDetails || (detailsDue && !refreshMain && !refreshSub);

        var pathsStarted = Stopwatch.GetTimestamp();
        var path1 = _dataReader.ReadPathData(1, _coordinateDecimalPlaces, maxAxes, out var mainPositions,
            cacheDetails, refreshMain, status);
        if (refreshMain) _lastMainPathDetails = pathsStarted;
        PathData? path2 = null;
        if (hasSubPath)
        {
            if (cacheDetails) pollPmcControl();
            var subStarted = Stopwatch.GetTimestamp();
            path2 = _dataReader.ReadPathData(2, _coordinateDecimalPlaces, maxAxes, out _, cacheDetails, refreshSub);
            if (refreshSub) _lastSubPathDetails = subStarted;
        }
        if (path1 != null) path1.MainProgramComment = _dataReader.ReadMainProgramComment(1, path1.MainProgramNo);
        if (path2 != null) path2.MainProgramComment = _dataReader.ReadMainProgramComment(2, path2.MainProgramNo);
        var pathsFinished = Stopwatch.GetTimestamp();

        if (refreshCounts && template != null)
        {
            _lastTelemetryCounts = pathsFinished;
            var cd = template.SchedulerConfig.CountDisplay;
            int? parts = _dataReader.ReadPartsCount(cd.CountMacroNo, cd.CountVarType);
            double? preset = string.Equals(cd.PresetVarType, "pcode", StringComparison.OrdinalIgnoreCase)
                ? _dataReader.ReadPcodeMacroVariable(cd.PresetMacroNo)
                : _dataReader.ReadMacroVariable(cd.PresetMacroNo);
            bool useHms = !string.IsNullOrWhiteSpace(cd.CycleTimeHmsStartAddr);
            double cycleMs = _dataReader.ReadCycleTimeMs(
                useHms ? cd.CycleTimeHmsStartAddr! : cd.CycleTimeAddr, cd.CycleTimeMultiplier, useHms) ?? 0.0;
            _telemetryCounts = (parts ?? 0, (int)(preset ?? 0), cycleMs / 1000.0);
            var context = _schedulerManager.ProductionContext;
            var info = _dataReader.ReadProgramInfo();
            int? original = info?.MainProgram > 0 ? info.MainProgram : info?.CurrentProgram;
            bool? green = status == null ? null : status.Run == 2 || status.Run == 3;
            bool? red = status == null ? null : status.HasAlarm || _alarmOnAnyPath;
            try { _counterJournal.Observe(new CounterSample {
                ProgramNo = context?.ProgramNo ?? (original.HasValue ? $"O{original:D4}" : null),
                ExecutingProgramNo = info != null ? $"O{info.CurrentProgram:D4}" : null,
                ProgramComment = context?.ProgramComment ?? (original.HasValue ? _dataReader.ReadProductionProgramComment(original.Value) : null),
                SchedulerRowId = context?.SchedulerRowId, SchedulerComment = context?.SchedulerComment, ProgramSha256 = context?.ProgramSha256,
                CounterSource = $"{template.EffectiveCounterSourceKey}:path1:{cd.CountVarType}:{cd.CountMacroNo}:preset:{cd.PresetVarType}:{cd.PresetMacroNo}",
                Count = parts, Preset = preset.HasValue && double.IsFinite(preset.Value) && preset >= 0 && preset <= int.MaxValue ? (int)preset.Value : null,
                Green = green, Red = red, State = CounterJournal.MachineState(green, red),
                OperatorMessages = _opMessages.Messages is { } shown ? string.Join("\n", shown.Select(m => $"[{m.MsgType}/{m.Number}] {m.Message}")) : null,
            }); } catch (Exception ex) { _logger.LogError(ex, "Counter observation not journaled; baseline retained for retry"); }
        }

        string? programNo = path1?.ProgramNo;
        if (programNo == null && _dataReader.ReadProgramInfo() is { } program)
            programNo = $"O{program.CurrentProgram:D4}";
        var feedrate = path1?.Modal.FeedActual ?? _dataReader.ReadFeedrate();
        var spindleSpeed = path1?.Modal.SpindleActual ?? _dataReader.ReadSpindleSpeed();
        var absolutePos = mainPositions == null
            ? _dataReader.ReadAbsolutePosition()?.Values
            : mainPositions.Absolute.Take(4).Concat(new int[4]).Take(4).ToArray();
        var machinePos = mainPositions == null
            ? _dataReader.ReadMachinePosition()?.Values
            : mainPositions.Machine.Take(4).Concat(new int[4]).Take(4).ToArray();

        var telemetry = new TelemetryMessage
        {
            MachineId = _settings.MachineId,
            Data = new TelemetryData
            {
                RunState = status?.Run ?? 0,
                Mode = status?.ModeString ?? "UNKNOWN",
                ProgramNo = programNo,
                Feedrate = feedrate ?? 0,
                SpindleSpeed = spindleSpeed ?? 0,
                PartsCount = _telemetryCounts.Parts,
                PresetCount = _telemetryCounts.Preset,
                CycleTime = _telemetryCounts.CycleTime,
                AlarmActive = (status?.HasAlarm ?? false) || _alarmOnAnyPath,
                AbsolutePosition = absolutePos,
                MachinePosition = machinePos,
                Path1 = path1,
                Path2 = path2,
                // pmcBits는 pmc_bits 토픽(100ms)으로 별도 발행 — 텔레메트리에서 제외
                // Empty list = no message on the CNC; null = unknown (reader not connected or stalled).
                OperatorMessages = _opMessages.Messages?.ToList(),
            }
        };

        // MQTT 발행: 전용 스레드에서 블로킹으로 호출 (스레드 전환 방지)
        var publishStarted = Stopwatch.GetTimestamp();
        _mqttService.PublishTelemetryAsync(telemetry).GetAwaiter().GetResult();
        _logger.LogDebug("Telemetry cycle: base={Base:F1}ms paths={Paths:F1}ms mqtt={Mqtt:F1}ms total={Total:F1}ms",
            (Stopwatch.GetElapsedTime(started, pathsStarted) + Stopwatch.GetElapsedTime(pathsFinished, publishStarted)).TotalMilliseconds,
            Stopwatch.GetElapsedTime(pathsStarted, pathsFinished).TotalMilliseconds,
            Stopwatch.GetElapsedTime(publishStarted).TotalMilliseconds,
            Stopwatch.GetElapsedTime(started).TotalMilliseconds);
    }

    private void CollectAndPublishAlarmsSync()
    {
        if (!_connection.IsConnected) return;

        if (!_dataReader.TryReadAlarms(out var currentAlarms)) return;
        _alarmOnAnyPath = currentAlarms.Count > 0;

        var currentAlarmNos = currentAlarms.Select(a => a.AlarmNo).ToHashSet();
        var stateChanged = false;

        if (!_alarmStateInitialized)
        {
            _activeAlarms.Clear();
            foreach (var alarm in currentAlarms)
                _activeAlarms[alarm.AlarmNo] = alarm;

            PublishAlarmSnapshot(currentAlarms);
            _alarmStateInitialized = true;
            _lastAlarmSnapshot = DateTime.UtcNow;
            _logger.LogInformation("[ALARM-SNAPSHOT] initialized count={Count}", currentAlarms.Count);
        }

        // ── RAISE: 새로 발생한 알람 ──────────────────────────────────────
        foreach (var alarm in currentAlarms)
        {
            if (_activeAlarms.ContainsKey(alarm.AlarmNo)) continue;

            _activeAlarms[alarm.AlarmNo] = alarm; // 전체 AlarmInfo 보존 (clear 시 로그용)
            stateChanged = true;

            var alarmEvent = new AlarmEventMessage
            {
                MachineId     = _settings.MachineId,
                EventId       = Guid.NewGuid().ToString(),
                Type          = "occurred",
                AlarmNo       = alarm.AlarmNo,
                AlarmMsg      = alarm.DisplayMessage,
                Category      = alarm.Category,
                AlarmTypeCode = alarm.Type,
            };
            _mqttService.PublishAlarmAsync(alarmEvent).GetAwaiter().GetResult();

            _logger.LogWarning(
                "[ALARM-RAISED] no={No} cat={Cat}(typeCode={TypeCode}) axis={Ax} paths={Paths} msg={Msg}",
                alarm.AlarmNo, alarm.Category, alarm.Type, alarm.Axis, string.Join(",", alarm.Paths), alarm.Message);

            // PS 타입(typeCode=3) 추가 관찰 로그 — #3006 매크로 오퍼레이터 메시지 후보
            if (alarm.Type == 3)
            {
                _logger.LogWarning(
                    "[ALARM-PS-CANDIDATE] no={No} cat={Cat}(typeCode={TypeCode}) msg={Msg} ts={Ts} " +
                    "→ #3006 매크로 오퍼레이터 메시지 후보 (실기기 확인 필요)",
                    alarm.AlarmNo, alarm.Category, alarm.Type, alarm.Message,
                    DateTime.UtcNow.ToString("HH:mm:ss.fff"));

                // 현재 활성 알람 전체 덤프 (PS 후보 발생 시 1회)
                var snapshot = _activeAlarms.Values.Select(a =>
                    $"no={a.AlarmNo} cat={a.Category}(typeCode={a.Type}) msg={a.Message}");
                _logger.LogWarning("[ALARM-ACTIVE-DUMP] count={Count} | {List}",
                    _activeAlarms.Count, string.Join(" / ", snapshot));
            }
        }

        // ── CLEAR: 사라진 알람 ───────────────────────────────────────────
        var clearedAlarmNos = _activeAlarms.Keys.Except(currentAlarmNos).ToList();
        foreach (var alarmNo in clearedAlarmNos)
        {
            _activeAlarms.TryGetValue(alarmNo, out var savedAlarm);
            _activeAlarms.Remove(alarmNo);
            stateChanged = true;

            var alarmEvent = new AlarmEventMessage
            {
                MachineId     = _settings.MachineId,
                EventId       = Guid.NewGuid().ToString(),
                Type          = "cleared",
                AlarmNo       = alarmNo,
                AlarmMsg      = "",
                Category      = savedAlarm?.Category,
                AlarmTypeCode = savedAlarm?.Type ?? 0,
            };
            _mqttService.PublishAlarmAsync(alarmEvent).GetAwaiter().GetResult();

            _logger.LogInformation(
                "[ALARM-CLEARED] no={No} cat={Cat}(typeCode={TypeCode})",
                alarmNo, savedAlarm?.Category ?? "?", savedAlarm?.Type ?? -1);
        }

        if (!stateChanged && DateTime.UtcNow - _lastAlarmSnapshot >= AlarmSnapshotInterval)
        {
            PublishAlarmSnapshot(currentAlarms);
            _lastAlarmSnapshot = DateTime.UtcNow;
        }
    }

    private void PublishAlarmSnapshot(IEnumerable<AlarmInfo> alarms)
    {
        var snapshot = new AlarmSnapshotMessage
        {
            MachineId = _settings.MachineId,
            Alarms = alarms.Select(alarm => new AlarmSnapshotItem
            {
                AlarmNo = alarm.AlarmNo,
                AlarmMsg = alarm.DisplayMessage,
                Category = alarm.Category,
                AlarmTypeCode = alarm.Type,
            }).ToList(),
        };

        _mqttService.PublishAlarmSnapshotAsync(snapshot).GetAwaiter().GetResult();
    }

    private void DetectM20EdgeSync()
    {
        if (!_connection.IsConnected) return;

        var schedulerCfg = _templateLoader.CurrentTemplate?.SchedulerConfig;

        // ── 메인 M20 엣지 검출 ──
        // M20 주소는 SchedulerConfig.M20Addr에서 읽음 (하드코딩 금지)
        var m20AddrStr = schedulerCfg?.M20Addr;
        var m20Address = PmcAddress.ParseString(m20AddrStr);

        if (m20Address != null)
        {
            // ReadPmcR는 R영역만 읽으므로 M20Addr가 R타입이 아니면 항상 틀린 값을 읽는다.
            // 타입별 영역을 구분하는 ReadPmcBit를 사용한다.
            var m20Bit = _dataReader.ReadPmcBit(m20Address);
            if (m20Bit != null)
            {
                bool currentM20State = m20Bit == 1;
                if (_m20Edges.Observe(currentM20State))
                {
                    _logger.LogInformation("M20 edge detected");

                    var program = _dataReader.ReadProgramInfo();
                    string? programNo = program != null ? $"O{program.CurrentProgram:D4}" : null;

                    // 스케줄러 실행 중이면 SchedulerManager에서 처리 (count authority = Agent)
                    bool schedulerConsumed = _schedulerManager.OnM20Edge(programNo);

                    if (!schedulerConsumed)
                    {
                        var originalNo = program?.MainProgram > 0 ? program.MainProgram : program?.CurrentProgram;
                        // POP uses counter observations. Keep the legacy M20 monitoring
                        // event and scheduler handling, but never create a second POP count.
                        // 스케줄러 미실행 시 — 원시 M20_COMPLETE 이벤트 발행 (레거시 모니터링용)
                        int count = schedulerCfg != null
                            ? (_dataReader.ReadPartsCount(schedulerCfg.CountDisplay.CountMacroNo, schedulerCfg.CountDisplay.CountVarType) ?? 0)
                            : 0;

                        var eventMsg = new EventMessage
                        {
                            MachineId = _settings.MachineId,
                            EventType = "M20_COMPLETE",
                            ProgramNo = programNo,
                            Count     = count,
                        };
                        _mqttService.PublishEventAsync(eventMsg).GetAwaiter().GetResult();
                    }
                }

            }
        }
    }

    private async Task PublishAgentStatus(string status)
    {
        var uptime = (long)(DateTime.UtcNow - _startTime).TotalSeconds;

        var statusMsg = new AgentStatusMessage
        {
            MachineId = _settings.MachineId,
            Status = status,
            Version = "1.0.0",
            Uptime = uptime,
            CncConnected = _connection.IsConnected
        };

        await _mqttService.PublishStatusAsync(statusMsg);
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        _logger.LogInformation("Data collector service stopping...");

        await PublishAgentStatus("offline");
        _connection.Disconnect();
        await _mqttService.DisconnectAsync();

        await base.StopAsync(cancellationToken);
    }
}
