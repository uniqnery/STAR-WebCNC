using System.Diagnostics;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging;
using StarWebCNC.Agent.Mqtt;
using StarWebCNC.Agent.Template;

namespace StarWebCNC.Agent.Focas;

/// <summary>
/// FOCAS2 데이터 읽기 서비스
/// </summary>
public class FocasDataReader
{
    private readonly ILogger<FocasDataReader> _logger;
    private readonly FocasConnection _connection;
    private bool _fsdiagDone = false;
    private readonly Dictionary<(int PathNo, int ProgramNo), ProgramCommentCacheEntry> _programCommentCache = new();
    // 코멘트는 업로드·삭제 시 캐시를 비우므로 길게 보관한다. 읽기 실패는 짧게 보관해 매 조회마다 재시도하지 않는다.
    private static readonly TimeSpan ProgramCommentCacheLifetime = TimeSpan.FromMinutes(30);
    private static readonly TimeSpan ProgramCommentFailureLifetime = TimeSpan.FromMinutes(5);
    // 목록 1회당 코멘트 보강 시간 상한. 남은 코멘트는 다음 목록 조회에서 이어서 채운다.
    private static readonly TimeSpan ProgramCommentEnrichmentBudget = TimeSpan.FromMilliseconds(1500);
    private const int ProgramCommentReadTimeoutMs = 1000;

    public FocasDataReader(
        ILogger<FocasDataReader> logger,
        FocasConnection connection)
    {
        _logger = logger;
        _connection = connection;
    }

    /// <summary>
    /// CNC 상태 정보 읽기
    /// </summary>
    public CncStatus? ReadStatus()
    {
        if (!_connection.IsConnected)
            return null;

        try
        {
            var statInfo = new Focas1.ODBST();
            short ret = Focas1.cnc_statinfo(_connection.Handle, statInfo);
            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_statinfo failed: {ErrorCode}", ret);
                _connection.NotifyFocasError(ret);
                return null;
            }

            // ODBST 필드명은 fwlib64.cs (비-ONO8D 기준):
            //   dummy[], aut, manual, run, edit, motion, mstb, emergency, alarm
            // tmmode / hdck 는 ONO8D 버전 전용 — 여기서는 0 처리
            return new CncStatus
            {
                Hdck     = 0,                  // non-ONO8D에는 없음
                Tmmode   = 0,                  // non-ONO8D에는 없음
                Aut      = statInfo.aut,
                Run      = statInfo.run,
                Motion   = statInfo.motion,
                Mstb     = statInfo.mstb,
                Emergency = statInfo.emergency,
                Alarm    = statInfo.alarm,
                Edit     = statInfo.edit,
            };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading CNC status");
            return null;
        }
    }

    /// <summary>
    /// 현재 프로그램 번호 읽기
    /// </summary>
    public ProgramInfo? ReadProgramInfo()
    {
        if (!_connection.IsConnected)
            return null;

        try
        {
            // 현재 프로그램 번호
            var prgNum = new Focas1.ODBPRO();
            short ret = Focas1.cnc_rdprgnum(_connection.Handle, prgNum);
            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_rdprgnum failed: {ErrorCode}", ret);
                return null;
            }

            // 현재 시퀀스 번호
            var seqNum = new Focas1.ODBSEQ();
            Focas1.cnc_rdseqnum(_connection.Handle, seqNum);

            return new ProgramInfo
            {
                MainProgram = prgNum.mdata,
                CurrentProgram = prgNum.data,
                SequenceNumber = seqNum.data
            };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading program info");
            return null;
        }
    }

    /// <summary>
    /// 이송 속도 읽기
    /// </summary>
    public int? ReadFeedrate()
    {
        if (!_connection.IsConnected)
            return null;

        try
        {
            var actf = new Focas1.ODBACT();
            short ret = Focas1.cnc_actf(_connection.Handle, actf);
            if (ret != Focas1.EW_OK)
                return null;

            return actf.data;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading feedrate");
            return null;
        }
    }

    /// <summary>
    /// 스핀들 속도 읽기
    /// </summary>
    public int? ReadSpindleSpeed()
    {
        if (!_connection.IsConnected)
            return null;

        try
        {
            var acts = new Focas1.ODBACT();
            short ret = Focas1.cnc_acts(_connection.Handle, acts);
            if (ret != Focas1.EW_OK)
                return null;

            return acts.data;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading spindle speed");
            return null;
        }
    }

    private const int DEFAULT_AXIS_COUNT = 4;

    /// <summary>
    /// 절대 좌표 읽기 — axis별 단건 읽기 (axis=-1 all-at-once는 DLL MAX_AXIS 불일치 시 EW_LENGTH)
    /// </summary>
    public AxisPosition? ReadAbsolutePosition()
    {
        if (!_connection.IsConnected)
            return null;

        try
        {
            const short LEN = 8; // 4 header + 4 for one int
            var values = new int[DEFAULT_AXIS_COUNT];
            bool anyOk = false;
            for (int i = 0; i < DEFAULT_AXIS_COUNT; i++)
            {
                var pos = new Focas1.ODBAXIS();
                if (Focas1.cnc_absolute(_connection.Handle, (short)(i + 1), LEN, pos) == Focas1.EW_OK
                    && pos.data != null && pos.data.Length > 0)
                {
                    values[i] = pos.data[0];
                    anyOk = true;
                }
            }
            return anyOk ? new AxisPosition { Values = values } : null;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading absolute position");
            return null;
        }
    }

    /// <summary>
    /// 기계 좌표 읽기 — axis별 단건 읽기
    /// </summary>
    public AxisPosition? ReadMachinePosition()
    {
        if (!_connection.IsConnected)
            return null;

        try
        {
            const short LEN = 8;
            var values = new int[DEFAULT_AXIS_COUNT];
            bool anyOk = false;
            for (int i = 0; i < DEFAULT_AXIS_COUNT; i++)
            {
                var pos = new Focas1.ODBAXIS();
                if (Focas1.cnc_machine(_connection.Handle, (short)(i + 1), LEN, pos) == Focas1.EW_OK
                    && pos.data != null && pos.data.Length > 0)
                {
                    values[i] = pos.data[0];
                    anyOk = true;
                }
            }
            return anyOk ? new AxisPosition { Values = values } : null;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading machine position");
            return null;
        }
    }

    // ── cnc_rdprogline 커스텀 P/Invoke (raw IntPtr) ─────────────────────────
    // cnc_upstart3/upload3가 I/O 채널(Parameter 20) 미설정으로 EW_DATA를 반환할 때
    // 폴백으로 사용. 이 함수는 DNC 채널에 무관하게 CNC 메모리를 직접 읽는다.
    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdprogline")]
    private static extern short CncRdProgLine(
        ushort handle,
        int    prog_no,    // O번호
        uint   line_no,    // 시작 라인 번호 (0=첫 줄)
        IntPtr buff,       // OUT: NC 코드 텍스트 (ASCII, LF 구분)
        ref uint num_line, // IN: 읽을 라인 수, OUT: 실제 읽은 라인 수
        ref uint line_len  // IN: 버퍼 크기(bytes), OUT: 실제 읽은 바이트 수
    );

    // ── cnc_rdexecprog 커스텀 P/Invoke ──────────────────────────────────────
    // UnmanagedType.AsAny는 .NET 8 미지원 → byte[] 직접 마샬링
    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdexecprog")]
    private static extern short CncRdExecProg(
        ushort handle,
        ref ushort length,    // in: 버퍼 크기, out: 실제 읽은 바이트 수
        out short blkNum,     // out: 블록 번호
        [Out] byte[] buffer   // out: 실행 블록 문자열 (ASCII)
    );

    // ── cnc_rdprogdir V1 커스텀 P/Invoke (raw IntPtr) ─────────────────────────
    // V2(cnc_rdprogdir2)는 일부 CNC 모델에서 TCP 응답 없이 무한 블로킹 발생.
    // V1은 ASCII 텍스트를 반환하며, IntPtr 버퍼로 직접 수신한다.
    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdprogdir")]
    private static extern short CncRdProgDirV1Raw(
        ushort handle,
        short  type,    // 0=O번호 순, 1=등록 순
        short  no_s,    // 시작 O번호 (0=처음부터)
        short  no_e,    // 종료 O번호 or 읽을 개수
        ushort length,  // 버퍼 크기(bytes)
        IntPtr buf      // OUT: ASCII text (O번호 목록)
    );

    // ── cnc_rdprogdir3 V3 커스텀 P/Invoke (raw IntPtr) ─────────────────────────
    // PRGDIR3_data (Pack=4) C 구조체 레이아웃:
    //   offset  0: int    number  (4B)
    //   offset  4: int    length  (4B) ← 프로그램 크기(bytes)
    //   offset  8: int    page    (4B)
    //   offset 12: char[52] comment (52B, ANSI null-terminated) ← 코멘트
    //   offset 64: DIR3_MDATE (6×short = 12B)
    //   offset 76: DIR3_CDATE (6×short = 12B)
    //   total: 88B/entry × 10 entries = 880B
    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdprogdir3")]
    private static extern short CncRdProgDir3Raw(
        ushort handle,
        short  type,      // 0=처음부터, 2=이어서
        ref short num,    // IN: 읽을 개수(최대 10), OUT: 실제 읽은 수
        ref short length, // IN: 버퍼 크기(bytes), OUT: 사용 안 함
        IntPtr data       // OUT: PRGDIR3 raw buffer
    );

    /// <summary>
    /// CNC 파라미터 No.1013 bit1(ISC)을 읽어 좌표 소수점 자릿수 반환
    /// ISC=0 → IS-B (0.001mm) → 3, ISC=1 → IS-C (0.0001mm) → 4
    /// </summary>
    public int ReadCoordinateDecimalPlaces()
    {
        if (!_connection.IsConnected) return 3;
        try
        {
            var param = new Focas1.IODBPSD();
            // No.1013은 축별(axis) 비트 파라미터 → axis=1(첫 번째 축)으로 읽어야 함
            // axis=0은 비축(non-axis) 전용이라 축별 파라미터엔 EW_ATTRIB 반환
            short ret = Focas1.cnc_rdparam(_connection.Handle, 1013, 1, 8, param);
            if (ret == Focas1.EW_OK)
            {
                // bit 1 = ISC: 0→IS-B(3자리), 1→IS-C(4자리)
                int isc = (param.u.cdata >> 1) & 1;
                _logger.LogInformation("Param 1013 raw byte=0x{Raw:X2}, ISC bit={Isc}", param.u.cdata, isc);
                return isc == 1 ? 4 : 3;
            }
            _logger.LogWarning("cnc_rdparam(1013) failed: ret={Ret} — defaulting to IS-B (3dp)", ret);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading coordinate decimal places (param 1013)");
        }
        return 3;
    }

    /// <summary>
    /// CNC 파라미터 No.3202 bit4(NE9)를 읽어 O9000~O9999 보호 상태를 반환한다.
    /// NE9=1이면 9000번대 프로그램 표시/편집 보호가 활성화된 상태다.
    /// </summary>
    public Program9000ProtectionState ReadProgram9000Protection()
    {
        if (!_connection.IsConnected)
            return Program9000ProtectionState.Unknown;

        try
        {
            var param = new Focas1.IODBPSD();
            short ret = Focas1.cnc_rdparam(_connection.Handle, 3202, 0, 8, param);
            if (ret == Focas1.EW_OK)
            {
                bool protected9000 = ((param.u.cdata >> 4) & 1) == 1;
                _logger.LogInformation("Param 3202 raw byte=0x{Raw:X2}, NE9={Ne9}", param.u.cdata, protected9000 ? 1 : 0);
                return protected9000 ? Program9000ProtectionState.Protected : Program9000ProtectionState.Unprotected;
            }

            _logger.LogWarning("cnc_rdparam(3202) failed: ret={Ret}", ret);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading O9000 program protection (param 3202#4)");
        }

        return Program9000ProtectionState.Unknown;
    }

    private sealed class PathGCodeScan
    {
        public int Program { get; init; }
        public short NextGroup { get; set; } = 1;
        public List<string> Pending { get; } = new();
        public string[][] Grid { get; set; } = CreateGCodeGrid();
    }

    private readonly Dictionary<short, PathGCodeScan> _pathGCodeScans = new();
    private readonly HashSet<short> _unsupportedToolPositionPaths = new();
    private readonly Dictionary<short, PathTelemetryDetails> _pathTelemetryDetails = new();

    private sealed record PathAxes(short ReportedCount, string[] Names)
    {
        public int Count => Names.Length > 0 ? Names.Length : ReportedCount > 0 ? ReportedCount : DEFAULT_AXIS_COUNT;
    }

    private sealed class PathTelemetryDetails
    {
        public int? Program { get; set; }
        public PathAxes? Axes { get; set; }
        public string[][] GCodeGrid { get; set; } = CreateGCodeGrid();
        public int Feed { get; set; }
        public int Spindle { get; set; }
    }

    public void ResetPathTelemetry()
    {
        _pathGCodeScans.Clear();
        _unsupportedToolPositionPaths.Clear();
        _pathTelemetryDetails.Clear();
    }

    private static string[][] CreateGCodeGrid() =>
        Enumerable.Range(0, 5).Select(_ => new[] { "", "", "", "" }).ToArray();

    private string[][] ReadPathGCodes(short pathNo, int program)
    {
        if (!_pathGCodeScans.TryGetValue(pathNo, out var scan) || scan.Program != program)
        {
            scan = new PathGCodeScan { Program = program };
            _pathGCodeScans[pathNo] = scan;
        }

        // Spread the legacy 20-group scan across telemetry passes so PMC and
        // the next position read can run between groups. Publish complete scans.
        for (int reads = 0; reads < 2 && scan.NextGroup <= 20; reads++)
        {
            short group = scan.NextGroup++;
            short count = 1;
            var result = new Focas1.ODBGCD();
            if (Focas1.cnc_rdgcode(_connection.Handle, group, group, ref count, result) != Focas1.EW_OK
                || count == 0 || result.gcd0.flag != 0)
                continue;

            string code = result.gcd0.code?.Trim().Trim('\0').Trim() ?? "";
            if (code.Length > 0)
                scan.Pending.Add(code);
        }

        if (scan.NextGroup > 20)
        {
            var grid = CreateGCodeGrid();
            for (int i = 0; i < scan.Pending.Count; i++)
                grid[i / 4][i % 4] = scan.Pending[i];
            scan.Grid = grid;
            scan.Pending.Clear();
            scan.NextGroup = 1;
        }

        return scan.Grid;
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct ToolPositionValue
    {
        public int Data;
        public short Decimals;
        public short Unit;
        public short Display;
        public byte Name;
        public byte Suffix;
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct ToolPosition
    {
        public ToolPositionValue Absolute;
        public ToolPositionValue Machine;
        public ToolPositionValue Relative;
        public ToolPositionValue Distance;
    }

    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdposition")]
    private static extern short CncReadToolPositions(ushort handle, short type, ref short count,
        [Out] ToolPosition[] positions);

    internal sealed record PathPositions(int[] Absolute, int[] Machine, int[] Distance);

    private PathPositions? ReadToolPositions(short pathNo, short expectedAxes, int decimals)
    {
        if (expectedAxes <= 0 || expectedAxes > Focas1.MAX_AXIS || _unsupportedToolPositionPaths.Contains(pathNo))
            return null;

        short count = Focas1.MAX_AXIS;
        var positions = new ToolPosition[count];
        short status;
        try { status = CncReadToolPositions(_connection.Handle, -1, ref count, positions); }
        catch (EntryPointNotFoundException)
        {
            _unsupportedToolPositionPaths.Add(pathNo);
            return null;
        }

        if (status != Focas1.EW_OK || count < expectedAxes || count > positions.Length)
        {
            if ((Focas1.focas_ret)status is Focas1.focas_ret.EW_FUNC or Focas1.focas_ret.EW_LENGTH
                or Focas1.focas_ret.EW_ATTRIB or Focas1.focas_ret.EW_NOOPT)
                _unsupportedToolPositionPaths.Add(pathNo);
            return null;
        }

        var absolute = new int[count];
        var machine = new int[count];
        var distance = new int[count];
        for (int i = 0; i < count; i++)
        {
            if (!TryScalePosition(positions[i].Absolute, decimals, out absolute[i])
                || !TryScalePosition(positions[i].Machine, decimals, out machine[i])
                || !TryScalePosition(positions[i].Distance, decimals, out distance[i]))
                return null;
        }
        return new PathPositions(absolute, machine, distance);
    }

    private static bool TryScalePosition(ToolPositionValue position, int decimals, out int result)
    {
        result = 0;
        if (position.Decimals is < 0 or > 9 || decimals is < 0 or > 9) return false;
        long value = position.Data;
        for (int i = position.Decimals; i < decimals; i++) value *= 10;
        for (int i = decimals; i < position.Decimals; i++)
        {
            if (value % 10 != 0) return false;
            value /= 10;
        }
        if (value is < int.MinValue or > int.MaxValue) return false;
        result = (int)value;
        return true;
    }

    public PathData? ReadPathData(short pathNo, int coordinateDecimalPlaces = 3, int maxAxes = 0) =>
        ReadPathData(pathNo, coordinateDecimalPlaces, maxAxes, out _);

    /// <summary>
    /// 경로별 상세 데이터 읽기 (프로그램 번호, 시퀀스, 절대좌표, F/S, 실행 블록 내용)
    /// 멀티-패스 CNC용: pathNo=1 → Path1(주축), pathNo=2 → Path2(부축)
    /// </summary>
    internal PathData? ReadPathData(short pathNo, int coordinateDecimalPlaces, int maxAxes, out PathPositions? pathPositions,
        bool cacheDetails = false, bool refreshDetails = true, CncStatus? knownStatus = null)
    {
        pathPositions = null;
        if (!_connection.IsConnected) return null;

        var totalStarted = Stopwatch.GetTimestamp();
        try
        {
            // 경로 전환 (Path2 이상일 때만)
            if (pathNo > 1 && Focas1.cnc_setpath(_connection.Handle, pathNo) != Focas1.EW_OK)
                return null;

            // 프로그램 번호
            var prgNum = new Focas1.ODBPRO();
            if (Focas1.cnc_rdprgnum(_connection.Handle, prgNum) != Focas1.EW_OK)
                return null;

            // 시퀀스 번호
            var seqNum = new Focas1.ODBSEQ();
            Focas1.cnc_rdseqnum(_connection.Handle, seqNum);

            if (!_pathTelemetryDetails.TryGetValue(pathNo, out var details))
            {
                details = new PathTelemetryDetails();
                _pathTelemetryDetails[pathNo] = details;
            }
            if (details.Program != prgNum.data)
            {
                details.Program = prgNum.data;
                details.GCodeGrid = CreateGCodeGrid();
                _pathGCodeScans.Remove(pathNo);
            }

            if (!cacheDetails || refreshDetails || details.Axes == null)
                details.Axes = ReadPathAxes() ?? (cacheDetails ? details.Axes : null);
            var axes = details.Axes ?? new PathAxes(0, Array.Empty<string>());
            int actualAxisCount = maxAxes > 0 ? Math.Min(maxAxes, axes.Count) : axes.Count;
            var axisNames = axes.Names.Length > actualAxisCount ? axes.Names[..actualAxisCount] : axes.Names;

            // ── 좌표 읽기 (실제 축수만큼) ────────────────────────────────────
            var coordinatesStarted = Stopwatch.GetTimestamp();
            const short SINGLE_AXIS_LEN = 8;
            var absolute = new int[actualAxisCount];
            var dtg      = new int[actualAxisCount];
            var decimalPlaces = Enumerable.Repeat(coordinateDecimalPlaces, actualAxisCount).ToArray();

            var positions = ReadToolPositions(pathNo, axes.ReportedCount, coordinateDecimalPlaces);
            if (positions != null)
            {
                Array.Copy(positions.Absolute, absolute, actualAxisCount);
                Array.Copy(positions.Distance, dtg, actualAxisCount);
            }

            for (int i = 0; positions == null && i < actualAxisCount; i++)
            {
                var axPos = new Focas1.ODBAXIS();
                if (Focas1.cnc_absolute(_connection.Handle, (short)(i + 1), SINGLE_AXIS_LEN, axPos) == Focas1.EW_OK
                    && axPos.data != null && axPos.data.Length > 0)
                    absolute[i] = axPos.data[0];

                var axDtg = new Focas1.ODBAXIS();
                if (Focas1.cnc_distance(_connection.Handle, (short)(i + 1), SINGLE_AXIS_LEN, axDtg) == Focas1.EW_OK
                    && axDtg.data != null && axDtg.data.Length > 0)
                    dtg[i] = axDtg.data[0];
            }
            var coordinatesElapsed = Stopwatch.GetElapsedTime(coordinatesStarted);

            var programTextStarted = Stopwatch.GetTimestamp();
            var programContent = ReadExecutingProgramText();
            var programTextElapsed = Stopwatch.GetElapsedTime(programTextStarted);

            var detailsStarted = Stopwatch.GetTimestamp();
            if (refreshDetails)
            {
                details.Feed = ReadFeedrate() ?? 0;
                details.Spindle = ReadSpindleSpeed() ?? 0;
                try { details.GCodeGrid = ReadPathGCodes(pathNo, prgNum.data); }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "cnc_rdgcode read failed path={Path}", pathNo);
                    details.GCodeGrid = CreateGCodeGrid();
                }
            }
            var detailsElapsed = Stopwatch.GetElapsedTime(detailsStarted);

            string pathStatus;
            if (knownStatus != null)
                pathStatus = BuildPathStatus(knownStatus.Aut, knownStatus.Run);
            else
            {
                var stat = new Focas1.ODBST();
                pathStatus = Focas1.cnc_statinfo(_connection.Handle, stat) == Focas1.EW_OK
                    ? BuildPathStatus(stat.aut, stat.run) : "---- ---- ---- ---";
            }

            _logger.LogDebug(
                "Path telemetry {Path}: total={Total:F1}ms coordinates={Coordinates:F1}ms positionBatch={PositionBatch} programText={Text:F1}ms details={Details:F1}ms",
                pathNo, Stopwatch.GetElapsedTime(totalStarted).TotalMilliseconds,
                coordinatesElapsed.TotalMilliseconds, positions != null, programTextElapsed.TotalMilliseconds, detailsElapsed.TotalMilliseconds);

            pathPositions = positions;
            return new PathData
            {
                ProgramNo = $"O{prgNum.data:D4}",
                MainProgramNo = prgNum.mdata > 0 ? $"O{prgNum.mdata:D4}" : null,
                BlockNo   = $"N{seqNum.data:D5}",
                ProgramContent = programContent,
                CurrentLine = 0,
                AxisNames = axisNames,
                Coordinates = new PathCoordinates
                {
                    Absolute      = absolute,
                    DistanceToGo  = dtg,
                    DecimalPlaces = decimalPlaces,
                },
                Modal = new PathModal
                {
                    GCodeGrid     = details.GCodeGrid,
                    FeedActual    = details.Feed,
                    SpindleActual = details.Spindle,
                },
                PathStatus = pathStatus,
            };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading path {PathNo} data", pathNo);
            return null;
        }
        finally
        {
            if (pathNo > 1 && Focas1.cnc_setpath(_connection.Handle, 1) != Focas1.EW_OK)
                _logger.LogWarning("Unable to restore Path 1 after reading telemetry for Path {Path}", pathNo);
        }
    }

    private PathAxes? ReadPathAxes()
    {
        try
        {
            short count = Focas1.MAX_AXIS;
            var data = new Focas1.ODBAXISNAME();
            if (Focas1.cnc_rdaxisname(_connection.Handle, ref count, data) != Focas1.EW_OK
                || count <= 0 || count > Focas1.MAX_AXIS)
                return null;

            var names = new[] { data.data1, data.data2, data.data3, data.data4,
                data.data5, data.data6, data.data7, data.data8 }
                .Take(count)
                .Where(axis => axis.name != 0 && !char.IsWhiteSpace((char)axis.name))
                .Select(axis => axis.suff is 0 or (byte)' ' ? $"{(char)axis.name}" : $"{(char)axis.name}{(char)axis.suff}")
                .ToArray();
            return new PathAxes(count, names);
        }
        catch { return null; }
    }

    private string[] ReadExecutingProgramText()
    {
        try
        {
            ushort length = 256;
            var buffer = new byte[length];
            if (CncRdExecProg(_connection.Handle, ref length, out _, buffer) != Focas1.EW_OK
                || length == 0 || length > buffer.Length)
                return Array.Empty<string>();

            var lines = Encoding.ASCII.GetString(buffer, 0, length).Trim('\0')
                .Split(new[] { '\n', '\r', ';' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(line => line.Trim())
                .Where(line => line.Length != 0 && line != "%" && !Regex.IsMatch(line, @"^O\d+%?$"))
                .Take(11)
                .ToArray();
            if (lines.Length > 0) lines[0] = ">" + lines[0];
            return lines;
        }
        catch { return Array.Empty<string>(); }
    }

    private static string BuildPathStatus(short autoMode, short runState)
    {
        var mode = autoMode switch
        {
            0 => "MDI ", 1 => "MEM ", 3 => "EDIT", 4 => "HND ", 5 => "JOG ", _ => "----"
        };
        var run = runState switch
        {
            3 => "STRT", 4 => "HOLD", _ => "****"
        };
        return $"{mode} {run} ---- ---";
    }

    /// <summary>
    /// 알람 읽기
    /// </summary>
    public List<AlarmInfo> ReadAlarms()
    {
        TryReadAlarms(out var alarms);
        return alarms;
    }

    // CNC 계통 수 (cnc_getpath의 최대 계통). 연결 핸들마다 한 번 읽는다. 실패하면 1.
    private ushort _pathCountHandle;
    private int _pathCount = 1;
    private const int MaxSupportedPaths = 10; // FOCAS 계통 번호 상한

    /// <summary>CNC가 가진 계통 수(1~10). 템플릿 설정과 상관없이 CNC에서 직접 읽는다.</summary>
    public int PathCount
    {
        get
        {
            if (!_connection.IsConnected) return 1;
            var handle = _connection.Handle;
            if (_pathCountHandle == handle) return _pathCount;
            int count = 1;
            try
            {
                if (Focas1.cnc_getpath(handle, out short _, out short max) == Focas1.EW_OK)
                    count = Math.Clamp((int)max, 1, MaxSupportedPaths);
            }
            catch (Exception ex) { _logger.LogWarning(ex, "cnc_getpath failed; reading PATH1 only"); }
            _pathCountHandle = handle;
            _pathCount = count;
            _logger.LogInformation("[PATHS] CNC path count={Count}", count);
            return count;
        }
    }

    /// <summary>
    /// 모든 계통의 알람을 읽어 합친다. 알람은 계통마다 따로 있다
    /// (실측 2026-12-23: SR-20J2B PATH2 Z2 소프트 OT501/503은 PATH1에서 보이지 않음, EX1002는 PATH1에만).
    /// 같은 번호가 여러 계통에 있으면 한 건으로 합치고 계통 목록을 남긴다. 한 계통이라도 읽기에 실패하면 false.
    /// 끝나면 항상 PATH1로 되돌린다.
    /// </summary>
    public bool TryReadAlarms(out List<AlarmInfo> alarms)
    {
        alarms = new List<AlarmInfo>();
        if (!_connection.IsConnected)
            return false;

        int paths = PathCount;
        var merged = new List<AlarmInfo>();
        try
        {
            for (int path = 1; path <= paths; path++)
            {
                if (paths > 1)
                {
                    short sp = Focas1.cnc_setpath(_connection.Handle, (short)path);
                    if (sp != Focas1.EW_OK)
                    {
                        _logger.LogWarning("cnc_setpath({Path}) for alarms failed: {ErrorCode}", path, sp);
                        return false;
                    }
                }
                if (!TryReadAlarmsOnCurrentPath(out var found)) return false;
                foreach (var alarm in found)
                {
                    var same = merged.FirstOrDefault(a => a.AlarmNo == alarm.AlarmNo);
                    if (same == null) { alarm.Paths.Add(path); merged.Add(alarm); }
                    else if (!same.Paths.Contains(path)) same.Paths.Add(path);
                }
            }
        }
        finally
        {
            if (paths > 1)
                try { Focas1.cnc_setpath(_connection.Handle, 1); } catch { }
        }
        foreach (var alarm in merged) alarm.MultiPathCnc = paths > 1;
        alarms = merged;
        return true;
    }

    private bool TryReadAlarmsOnCurrentPath(out List<AlarmInfo> alarms)
    {
        alarms = new List<AlarmInfo>();
        try
        {
            // cnc_rdalmmsg2 는 ODBALMMSG2 단일 구조체 (내부에 msg1..msg10)를 받음
            // 배열이 아님에 주의
            short num    = 10;
            var alarmMsg = new Focas1.ODBALMMSG2();

            short ret = Focas1.cnc_rdalmmsg2(_connection.Handle, -1, ref num, alarmMsg);
            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_rdalmmsg2 failed: {ErrorCode}", ret);
                return false;
            }

            // ODBALMMSG2는 msg1..msg10 으로 접근
            var msgs = new Focas1.ODBALMMSG2_data[]
            {
                alarmMsg.msg1, alarmMsg.msg2, alarmMsg.msg3, alarmMsg.msg4, alarmMsg.msg5,
                alarmMsg.msg6, alarmMsg.msg7, alarmMsg.msg8, alarmMsg.msg9, alarmMsg.msg10,
            };

            for (int i = 0; i < num && i < msgs.Length; i++)
            {
                var m = msgs[i];
                if (m.alm_no != 0)
                {
                    var msgLen = Math.Clamp((int)m.msg_len, 0, 64);
                    var raw    = m.alm_msg ?? "";
                    alarms.Add(new AlarmInfo
                    {
                        AlarmNo = m.alm_no,
                        Type    = m.type,
                        Axis    = m.axis,
                        Message = raw[..Math.Min(msgLen, raw.Length)].Trim(),
                    });
                }
            }

            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading alarms");
            return false;
        }
    }

    /// <summary>
    /// MDI 버퍼에 프로그램 기록 (cnc_wrmdiprog)
    /// program: "G0 X40.0 ; G0 X20.0" 형식 — ';' → '\n' 변환 후 CNC에 전송
    /// </summary>
    public bool WriteMdiProgram(string program, int pathNo = 1)
    {
        if (!_connection.IsConnected) return false;
        pathNo = Math.Clamp(pathNo, 1, 3);
        try
        {
            short sp = Focas1.cnc_setpath(_connection.Handle, (short)pathNo);
            if (sp != Focas1.EW_OK)
            {
                _logger.LogWarning("WriteMdiProgram cnc_setpath({Path}) failed: EW={Ret}", pathNo, sp);
                return false;
            }

            var lines = program
                .Replace(";", "\n")
                .Split('\n')
                .Select(l => l.Trim())
                .Where(l => !string.IsNullOrEmpty(l))
                .ToList();

            if (lines.Count == 0) return false;

            var mdiText = string.Join("\n", lines) + "\n";
            byte[] data = Encoding.ASCII.GetBytes(mdiText);

            short ret = Focas1.cnc_wrmdiprog(_connection.Handle, (short)data.Length, data);
            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_wrmdiprog failed path={Path}: EW={Ret}", pathNo, ret);
                return false;
            }
            _logger.LogInformation("WriteMdiProgram OK path={Path}: [{Lines}]", pathNo, string.Join(" ; ", lines));
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "WriteMdiProgram error path={Path}", pathNo);
            return false;
        }
        finally
        {
            try { if (pathNo > 1) Focas1.cnc_setpath(_connection.Handle, 1); } catch { }
        }
    }

    /// <summary>
    /// PMC 데이터 읽기 (R 영역)
    /// </summary>
    public byte[]? ReadPmcR(int startAddress, int length)
    {
        if (!_connection.IsConnected)
            return null;

        try
        {
            var pmcData = new Focas1.IODBPMC0();
            short ret = Focas1.pmc_rdpmcrng(
                _connection.Handle,
                5, // R 타입
                0, // 데이터 타입 (바이트)
                (ushort)startAddress,
                (ushort)(startAddress + length - 1),
                (ushort)(8 + length),
                pmcData);

            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("pmc_rdpmcrng failed: {ErrorCode}", ret);
                return null;
            }

            return pmcData.cdata?.Take(length).ToArray();
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading PMC R data");
            return null;
        }
    }

    // FANUC FOCAS2 pmc_rdpmcrng type_no 코드
    // 0=G, 1=F, 2=Y, 3=X, 4=A, 5=R, 6=T, 7=K, 8=C, 9=D, 10=M, 11=N, 12=E, 13=Z
    private static readonly Dictionary<string, short> PmcTypeCode = new(StringComparer.OrdinalIgnoreCase)
    {
        { "G", 0 }, { "F", 1 }, { "Y", 2 }, { "X", 3 },
        { "A", 4 }, { "R", 5 }, { "T", 6 }, { "K", 7 },
        { "C", 8 }, { "D", 9 },
    };

    public Dictionary<string, int> ReadPmcBits(IEnumerable<string> addresses)
    {
        var result = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        if (!_connection.IsConnected) return result;

        var areas = addresses.Select(key => (Key: key, Address: PmcAddress.ParseString(key)))
            .Where(x => x.Address is { Address: >= 0 and <= ushort.MaxValue, Bit: >= 0 and <= 7 })
            .Select(x => (x.Key, Address: x.Address!))
            .GroupBy(x => x.Address.Type, StringComparer.OrdinalIgnoreCase);

        foreach (var area in areas)
        {
            if (!PmcTypeCode.TryGetValue(area.Key, out short typeNo)) continue;
            var signals = area.OrderBy(x => x.Address.Address).ToArray();
            for (int first = 0; first < signals.Length;)
            {
                int start = signals[first].Address.Address;
                int end = first + 1;
                // IODBPMC0.cdata holds up to five bytes, including any gaps.
                while (end < signals.Length && signals[end].Address.Address - start < 5)
                    end++;
                if (end - first == 1)
                {
                    var (key, address) = signals[first];
                    if (ReadPmcBit(address) is int bit) result[key] = bit;
                    first = end;
                    continue;
                }
                int last = signals[end - 1].Address.Address;
                var data = new Focas1.IODBPMC0();
                bool success = Focas1.pmc_rdpmcrng(_connection.Handle, typeNo, 0,
                    (ushort)start, (ushort)last, (ushort)(8 + last - start + 1), data) == Focas1.EW_OK
                    && data.cdata?.Length > last - start;

                for (int i = first; i < end; i++)
                {
                    var (key, address) = signals[i];
                    int? bit = success
                        ? (data.cdata![address.Address - start] >> address.Bit) & 1
                        : ReadPmcBit(address);
                    if (bit.HasValue) result[key] = bit.Value;
                }
                first = end;
            }
        }
        return result;
    }

    /// <summary>
    /// PMC 단일 비트 읽기 (TopBar 인터락 pills용)
    /// PmcAddress.Type에 따라 해당 영역 1바이트 읽고 비트 추출
    /// </summary>
    /// <returns>0 또는 1, 연결 없거나 오류 시 null</returns>
    public int? ReadPmcBit(PmcAddress addr)
    {
        if (!_connection.IsConnected)
            return null;

        if (!PmcTypeCode.TryGetValue(addr.Type, out short typeNo))
        {
            _logger.LogWarning("Unsupported PMC type: {Type}", addr.Type);
            return null;
        }

        try
        {
            var pmcData = new Focas1.IODBPMC0();
            short ret = Focas1.pmc_rdpmcrng(
                _connection.Handle,
                typeNo,
                0, // 데이터 타입 (바이트)
                (ushort)addr.Address,
                (ushort)addr.Address,
                (ushort)(8 + 1),
                pmcData);

            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("[DIAG] pmc_rdpmcrng({Type}{Addr}) failed: {ErrorCode}", addr.Type, addr.Address, ret);
                return null;
            }

            var b = pmcData.cdata?[0] ?? 0;
            return (b >> addr.Bit) & 1;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading PMC bit {Type}{Addr}.{Bit}", addr.Type, addr.Address, addr.Bit);
            return null;
        }
    }

    /// <summary>
    /// PMC 영역 byte/word/dword 읽기 (pcode/ddata 공구수명 변수용)
    /// areaType: "D", "R", "G", "F", "Y", "X", "A", "T", "K", "C"
    /// dataType: "byte"(1B), "word"(2B), "dword"(4B)
    /// </summary>
    public long? ReadPmcAreaValue(string areaType, int address, string dataType)
    {
        if (!_connection.IsConnected) return null;
        if (!PmcTypeCode.TryGetValue(areaType, out short typeNo)) return null;

        int byteLen = dataType switch { "word" => 2, "dword" => 4, _ => 1 };
        try
        {
            var pmcData = new Focas1.IODBPMC0();
            short ret = Focas1.pmc_rdpmcrng(
                _connection.Handle,
                typeNo,
                0, // byte 단위 읽기
                (ushort)address,
                (ushort)(address + byteLen - 1),
                (ushort)(8 + byteLen),
                pmcData);
            if (ret != Focas1.EW_OK) return null;

            var bytes = pmcData.cdata?.Take(byteLen).ToArray();
            if (bytes == null || bytes.Length < byteLen) return null;

            return byteLen switch
            {
                4 => BitConverter.ToUInt32(bytes, 0),
                2 => BitConverter.ToUInt16(bytes, 0),
                _ => bytes[0],
            };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "ReadPmcAreaValue {Type}{Addr} failed", areaType, address);
            return null;
        }
    }

    /// <summary>
    /// PMC 영역 byte/word/dword 쓰기 (pcode/ddata 공구수명 변수용)
    /// </summary>
    public bool WritePmcAreaValue(string areaType, int address, string dataType, long value)
    {
        if (!_connection.IsConnected) return false;
        if (!PmcTypeCode.TryGetValue(areaType, out short typeNo)) return false;

        int byteLen = dataType switch { "word" => 2, "dword" => 4, _ => 1 };
        byte[] bytes = byteLen switch
        {
            4 => BitConverter.GetBytes((uint)value),
            2 => BitConverter.GetBytes((ushort)value),
            _ => new byte[] { (byte)value },
        };

        try
        {
            var pmcData = new Focas1.IODBPMC0();
            pmcData.type_a   = typeNo;
            pmcData.type_d   = 0;
            pmcData.datano_s = (short)address;
            pmcData.datano_e = (short)(address + byteLen - 1);
            pmcData.cdata    = new byte[5];
            Array.Copy(bytes, pmcData.cdata, byteLen);

            short ret = Focas1.pmc_wrpmcrng(_connection.Handle, (ushort)(8 + byteLen), pmcData);
            return ret == Focas1.EW_OK;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "WritePmcAreaValue {Type}{Addr} failed", areaType, address);
            return false;
        }
    }

    /// <summary>
    /// PMC 단일 비트 쓰기
    /// pmc_rdpmcrng(읽기)가 EW_HANDLE(-8)을 반환하는 문제 회피 —
    /// 읽기 단계 없이 pmc_wrpmcrng(쓰기) 전용으로 처리.
    /// 해당 바이트의 목표 비트만 1로 세팅하여 쓰기 (나머지 비트는 0).
    /// 조작반 출력 영역(R6100-R6109)은 각 버튼 신호가 독립적이므로 안전.
    /// </summary>
    public bool WritePmcBit(PmcAddress addr, int bitValue)
    {
        // pmc_wrpmcrng 경로(WritePmcAreaValue)만 사용 — pmc_rdpmcrng 없이 직접 쓰기
        byte byteToWrite = bitValue != 0
            ? (byte)(1 << addr.Bit)
            : (byte)0;

        bool ok = WritePmcAreaValue(addr.Type, addr.Address, "byte", byteToWrite);
        if (!ok)
            _logger.LogWarning("WritePmcBit write failed: {Type}{Addr}.{Bit}={Val}", addr.Type, addr.Address, addr.Bit, bitValue);
        return ok;
    }

    /// <summary>
    /// 매크로 변수 읽기
    /// </summary>
    public double? ReadMacroVariable(int variableNo)
    {
        if (!_connection.IsConnected)
            return null;

        try
        {
            var macro = new Focas1.ODBM();
            short ret = Focas1.cnc_rdmacro(_connection.Handle, (short)variableNo, 10, macro);
            if (ret != Focas1.EW_OK)
                return null;

            // FOCAS 매크로 변수: mcr_val * 10^(-dec_val)
            // ODBM 필드: mcr_val (int), dec_val (short)
            return macro.mcr_val * Math.Pow(10, -macro.dec_val);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading macro variable {VariableNo}", variableNo);
            return null;
        }
    }

    /// <summary>
    /// 매크로 변수 쓰기
    /// </summary>
    public bool WriteMacroVariable(int variableNo, double value)
    {
        if (!_connection.IsConnected)
            return false;

        try
        {
            // 소수점 자릿수 계산
            int decimalPlaces = 0;
            double temp = value;
            while (temp != Math.Floor(temp) && decimalPlaces < 9)
            {
                temp *= 10;
                decimalPlaces++;
            }

            int intValue = (int)(value * Math.Pow(10, decimalPlaces));

            short ret = Focas1.cnc_wrmacro(
                _connection.Handle,
                (short)variableNo,
                10,
                intValue,
                (short)decimalPlaces);

            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_wrmacro failed: {ErrorCode}", ret);
                return false;
            }

            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error writing macro variable {VariableNo}", variableNo);
            return false;
        }
    }

    /// <summary>
    /// P-code 매크로 변수 쓰기 (cnc_wrpmacro — int varNo, #10000+ 지원)
    /// </summary>
    public bool WritePcodeMacroVariable(int variableNo, double value)
    {
        if (!_connection.IsConnected)
            return false;

        try
        {
            int decimalPlaces = 0;
            double temp = value;
            while (temp != Math.Floor(temp) && decimalPlaces < 9)
            {
                temp *= 10;
                decimalPlaces++;
            }

            int intValue = (int)(value * Math.Pow(10, decimalPlaces));

            short ret = Focas1.cnc_wrpmacro(
                _connection.Handle,
                variableNo,
                intValue,
                (short)decimalPlaces);

            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_wrpmacro failed: varNo={VarNo} error={ErrorCode}", variableNo, ret);
                return false;
            }

            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error writing P-code macro variable {VariableNo}", variableNo);
            return false;
        }
    }

    /// <summary>
    /// 파츠 카운터 읽기 (varType에 따라 macro/pcode 선택)
    /// </summary>
    public int? ReadPartsCount(int macroVariableNo, string varType = "macro")
    {
        double? value = string.Equals(varType, "pcode", StringComparison.OrdinalIgnoreCase)
            ? ReadPcodeMacroVariable(macroVariableNo)
            : ReadMacroVariable(macroVariableNo);
        return value.HasValue ? (int)value.Value : null;
    }

    /// <summary>
    /// P코드 매크로 변수 읽기 (cnc_rdpmacro) — P코드 전용 변수 영역
    /// </summary>
    public double? ReadPcodeMacroVariable(int variableNo)
    {
        if (!_connection.IsConnected) return null;
        try
        {
            var macro = new Focas1.ODBPM();
            short ret = Focas1.cnc_rdpmacro(_connection.Handle, variableNo, macro);
            if (ret != Focas1.EW_OK) return null;
            return macro.mcr_val * Math.Pow(10, -macro.dec_val);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading P-code macro variable {VariableNo}", variableNo);
            return null;
        }
    }

    /// <summary>
    /// 사이클타임 읽기 (PMC D 어드레스 — 래더 실행 주기 횟수)
    /// addrStr: "D96" 형식, multiplier: 파라미터 No.11930 설정값 (4 또는 8ms)
    /// 반환값: 밀리초 (ms). 오류 시 null.
    /// </summary>
    public double? ReadCycleTimeMs(string addrStr, int multiplier, bool hmsBytes = false)
    {
        if (string.IsNullOrWhiteSpace(addrStr)) return null;
        // "D96" → type="D", address=96
        var upper = addrStr.Trim().ToUpper();
        if (upper.Length < 2) return null;
        string areaType = upper[0].ToString();
        if (!int.TryParse(upper[1..], out int address)) return null;

        if (hmsBytes)
        {
            if (!_connection.IsConnected || address < 0 || address > ushort.MaxValue - 2 ||
                !PmcTypeCode.TryGetValue(areaType, out short typeNo))
                return null;
            var data = new Focas1.IODBPMC0();
            short ret = Focas1.pmc_rdpmcrng(_connection.Handle, typeNo, 0,
                (ushort)address, (ushort)(address + 2), 11, data);
            if (ret != Focas1.EW_OK || data.cdata is not { Length: >= 3 } bytes ||
                bytes[0] >= 60 || bytes[1] >= 60)
                return null;
            return (bytes[2] * 3600 + bytes[1] * 60 + bytes[0]) * 1000.0;
        }

        var raw = ReadPmcAreaValue(areaType, address, "word");
        if (raw == null) return null;
        return (double)raw.Value * multiplier;
    }

    // ── NC 데이터 (Offset / Counter / Tool-Life) ───────────────

    /// <summary>
    /// 마모 오프셋 읽기 (FANUC 표준 매크로 변수 범위)
    /// X: #2001~#2064, Y: #2401~#2464, Z: #2101~#2164, R: #2201~#2264
    /// pathNo: 1=Path1, 2=Path2 (멀티-패스 시 cnc_setpath로 경로 전환)
    /// </summary>
    public List<WearOffsetEntry>? ReadWearOffsets(int pathNo, int toolCount = 64)
    {
        if (!_connection.IsConnected)
            return null;

        try
        {
            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, (short)pathNo);

            // FANUC 표준: 축별 독립 범위
            const int BaseX = 2001;
            const int BaseY = 2401;
            const int BaseZ = 2101;
            const int BaseR = 2201;

            // 배치 읽기: 축당 cnc_rdmacror2 1회 (256회 → 4회 호출)
            // 실패 시 null 반환 → 개별 ReadMacroVariableSafe 폴백
            var xVals = ReadMacroBlock(BaseX, toolCount);
            var zVals = ReadMacroBlock(BaseZ, toolCount);
            var rVals = ReadMacroBlock(BaseR, toolCount);
            var yVals = ReadMacroBlock(BaseY, toolCount);

            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, 1);

            var result = new List<WearOffsetEntry>(toolCount);
            for (int t = 0; t < toolCount; t++)
            {
                result.Add(new WearOffsetEntry
                {
                    No = t + 1,
                    X  = xVals != null ? NormalizeMacro(xVals[t]) : ReadMacroVariableSafe(BaseX + t),
                    Y  = yVals != null ? NormalizeMacro(yVals[t]) : ReadMacroVariableSafe(BaseY + t),
                    Z  = zVals != null ? NormalizeMacro(zVals[t]) : ReadMacroVariableSafe(BaseZ + t),
                    R  = rVals != null ? NormalizeMacro(rVals[t]) : ReadMacroVariableSafe(BaseR + t),
                });
            }

            return result;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error reading wear offsets path={PathNo}", pathNo);
            return null;
        }
    }

    // cnc_rdmacror2: 연속 매크로 변수 배치 읽기 (IEEE double 포맷)
    // 실패 또는 예외 시 null 반환 — 호출자가 개별 읽기로 폴백
    private double[]? ReadMacroBlock(int startNo, int count)
    {
        try
        {
            var buf = new double[count];
            int cnt = count;
            short ret = Focas1.cnc_rdmacror2(_connection.Handle, startNo, ref cnt, buf);
            return ret == Focas1.EW_OK ? buf : null;
        }
        catch
        {
            return null;
        }
    }

    // FANUC 미정의 매크로 변수 sentinel 처리
    // 미설정 변수는 -1.0E+38 등 극소 음수 → 0.0 으로 정규화
    private static double NormalizeMacro(double val)
        => double.IsNaN(val) || double.IsInfinity(val) || val < -1e30 ? 0.0 : val;

    /// <summary>
    /// 마모 오프셋 쓰기 (단일 항목)
    /// axis: "X"=>#2001+t, "Y"=>#2401+t, "Z"=>#2101+t, "R"=>#2201+t
    /// </summary>
    public double? ReadWearOffsetValue(int pathNo, int toolNo, int axisIdx)
    {
        if (!_connection.IsConnected || pathNo < 1 || pathNo > 2 || toolNo < 1 || toolNo > 64 || axisIdx < 0 || axisIdx > 3) return null;
        try
        {
            if (Focas1.cnc_setpath(_connection.Handle, (short)pathNo) != Focas1.EW_OK) return null;
            var value = ReadMacroVariable(new[] { 2001, 2401, 2101, 2201 }[axisIdx] + toolNo - 1);
            return value.HasValue ? NormalizeMacro(value.Value) : null;
        }
        finally { Focas1.cnc_setpath(_connection.Handle, 1); }
    }

    public bool WriteWearOffset(int pathNo, int toolNo, int axisIdx, double value)
    {
        if (!_connection.IsConnected)
            return false;

        try
        {
            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, (short)pathNo);

            // FANUC 표준 마모 오프셋 매크로 변수 번호
            // axisIdx: 0=X, 1=Y, 2=Z, 3=R
            int varNo = axisIdx switch
            {
                0 => 2001 + (toolNo - 1), // X
                1 => 2401 + (toolNo - 1), // Y
                2 => 2101 + (toolNo - 1), // Z
                3 => 2201 + (toolNo - 1), // R
                _ => throw new ArgumentOutOfRangeException(nameof(axisIdx)),
            };
            bool ok = WriteMacroVariable(varNo, value);

            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, 1);

            return ok;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error writing wear offset T{ToolNo} axis={Axis} path={Path}",
                toolNo, axisIdx, pathNo);
            return false;
        }
    }

    /// <summary>
    /// 매크로 변수 안전 읽기 (실패 시 0.0 반환)
    /// </summary>
    public double ReadMacroVariableSafe(int varNo)
        => ReadMacroVariable(varNo) ?? 0.0;

    /// <summary>
    /// 카운터/기타 변수 배치 읽기 (CounterConfig.fields 기반)
    /// </summary>
    public List<CounterVarResult> ReadCounterVars(IEnumerable<CounterFieldParam> fields)
    {
        var result = new List<CounterVarResult>();
        foreach (var f in fields)
        {
            double? val = f.VarType.ToLowerInvariant() switch
            {
                "macro" => ReadMacroVariable(f.VarNo),
                "pcode" => ReadPcodeMacroVariable(f.VarNo),
                _ => null,
            };
            result.Add(new CounterVarResult { Key = f.Key, VarNo = f.VarNo, Value = val });
        }
        return result;
    }

    // ── 프로그램 선택 / 선두 복귀 ────────────────────────────────

    /// <summary>
    /// 프로그램 번호로 활성 프로그램 변경 (cnc_search)
    /// memory 모드 스케줄러 행 시작 시 호출
    /// </summary>
    public bool SearchProgram(int programNo, int pathNo = 1)
    {
        if (!_connection.IsConnected) return false;
        try
        {
            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, (short)pathNo);

            short ret = Focas1.cnc_search(_connection.Handle, (short)programNo);

            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, 1);

            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_search O{No:D4} (path={Path}) failed: EW={Ret}", programNo, pathNo, ret);
                return false;
            }
            _logger.LogInformation("cnc_search O{No:D4} (path={Path}) OK", programNo, pathNo);
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "cnc_search O{No:D4} exception", programNo);
            return false;
        }
    }

    /// <summary>
    /// 프로그램 선두 복귀 (cnc_rewind) + 시퀀스 번호 0 확인
    /// pathNo: 1=Path1(기본), 2=Path2
    /// </summary>
    public bool RewindProgram(int pathNo = 1)
    {
        if (!_connection.IsConnected) return false;
        try
        {
            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, (short)pathNo);

            short ret = Focas1.cnc_rewind(_connection.Handle);

            // Path2인 경우: cnc_statinfo는 반드시 setpath(1) 복귀 전에 읽어야 Path2 상태를 얻음
            int runVal = -1;
            int seqAfter = -1;

            var runState = new Focas1.ODBST();
            if (Focas1.cnc_statinfo(_connection.Handle, runState) == Focas1.EW_OK)
                runVal = runState.run;

            var seqNum = new Focas1.ODBSEQ();
            if (Focas1.cnc_rdseqnum(_connection.Handle, seqNum) == Focas1.EW_OK)
                seqAfter = seqNum.data;

            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, 1);

            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_rewind path={Path} failed: EW={Ret}", pathNo, ret);
                return false;
            }

            // run 상태별 해석:
            //   run=0(STOP)  → 정지 상태: cnc_rewind가 즉시 선두 복귀. seqNo는 마지막 실행 N번호 보존(무시)
            //   run=1(HOLD)  → Feed Hold(일시정지): cnc_rewind EW_OK = 선두 복귀 예약됨.
            //                   다음 사이클 스타트 시 선두부터 실행 → 성공으로 처리
            //   run=2(START) → 실행 중: rewind 예약. seqNo=0이면 이미 선두, 아니면 미완료
            if (runVal == 0)
            {
                // STOP 상태: 즉시 선두 복귀됨 (seqNo는 마지막 실행 위치이므로 무시)
                _logger.LogInformation(
                    "cnc_rewind path={Path} OK — run=STOP, seqNo={Seq} (선두 복귀 완료)",
                    pathNo, seqAfter);
            }
            else if (runVal == 1)
            {
                // HOLD(Feed Hold) 상태: EW_OK = 선두 복귀 예약 완료. 사이클 스타트 시 선두부터 실행됨
                _logger.LogInformation(
                    "cnc_rewind path={Path} OK — run=HOLD, seqNo={Seq} (HOLD=사이클스타트 시 선두부터 실행됨)",
                    pathNo, seqAfter);
            }
            else if (seqAfter == 0)
            {
                // 실행 중이지만 seqNo=0 → 이미 선두
                _logger.LogInformation(
                    "cnc_rewind path={Path} OK — run={Run}, seqNo=0 (선두 확인됨)",
                    pathNo, runVal);
            }
            else
            {
                // 실행 중(run=2)이고 seqNo!=0 → 아직 이전 사이클 실행 중, 선두 복귀 불가
                _logger.LogWarning(
                    "cnc_rewind path={Path} EW_OK but run={Run}, seqNo={Seq} → 실행 중 선두 복귀 미완료",
                    pathNo, runVal, seqAfter);
                return false;
            }

            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "cnc_rewind path={Path} exception", pathNo);
            try { if (pathNo > 1) Focas1.cnc_setpath(_connection.Handle, 1); } catch { }
            return false;
        }
    }

    // ── 프로그램 파일 관리 ──────────────────────────────────────

    /// <summary>
    /// CNC 메모리 내 프로그램 목록 조회 (cnc_rdprogdir V1)
    /// V2(cnc_rdprogdir2)는 일부 CNC 모델에서 응답 없이 무한 블로킹되므로
    /// V1을 사용한다. V1은 ASCII 텍스트("O0001 O0002 ...") 형식으로 반환.
    /// pathNo: 1=PATH1(기본), 2=PATH2, 3=PATH3
    /// protection: 호출부가 이미 읽은 O9000 보호 상태. null이면 O9000 코멘트가 필요할 때만 읽는다.
    /// </summary>
    public List<ProgramDirectoryEntry>? ListPrograms(int pathNo = 1, Program9000ProtectionState? protection = null)
    {
        if (!_connection.IsConnected)
            return null;

        var listStarted = System.Diagnostics.Stopwatch.StartNew();

        const int BufSize = 8192; // V1 최대 반환 크기 (여유있게)
        IntPtr buf = IntPtr.Zero;
        bool pathSwitched = false;
        try
        {
            // 멀티-패스: PATH2/3 조회 시 cnc_setpath로 경로 전환 후 복원
            if (pathNo > 1)
            {
                short sp = Focas1.cnc_setpath(_connection.Handle, (short)pathNo);
                if (sp == Focas1.EW_OK)
                    pathSwitched = true;
                else
                    _logger.LogWarning("cnc_setpath({Path}) failed: EW={Ret} — PATH1로 조회", pathNo, sp);
            }

            buf = Marshal.AllocHGlobal(BufSize);
            // 버퍼 클리어
            for (int z = 0; z < BufSize; z++)
                Marshal.WriteByte(buf, z, 0);

            _logger.LogInformation("cnc_rdprogdir V1 calling... (path={Path})", pathNo);

            // type=0(O번호 순), no_s=0(처음부터), no_e=9999(O9999까지)
            short ret = CncRdProgDirV1Raw(
                _connection.Handle,
                0,        // type: 0=O번호 순
                0,        // no_s: 처음부터
                9999,     // no_e: O9999까지
                (ushort)BufSize,
                buf);

            _logger.LogInformation("cnc_rdprogdir V1 returned: EW={Ret}", ret);

            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_rdprogdir V1 failed: EW={ErrorCode}", ret);
                return null;
            }

            // ASCII 텍스트 파싱 — "O0001 O0002 ..." or "O0001\nO0002\n..."
            var rawBytes = new byte[BufSize];
            Marshal.Copy(buf, rawBytes, 0, BufSize);
            // null 종단 위치 찾기
            int termAt = Array.IndexOf(rawBytes, (byte)0);
            int textLen = termAt >= 0 ? termAt : BufSize;
            string text = Encoding.ASCII.GetString(rawBytes, 0, textLen);
            _logger.LogInformation("cnc_rdprogdir V1 raw text (first 200): [{Text}]",
                text.Length > 200 ? text[..200] : text);

            var result = new List<ProgramDirectoryEntry>();
            // O번호 + 선택적 코멘트 패턴: O뒤에 숫자, 그 뒤 공백·탭 후 괄호 코멘트 (있으면)
            // 예: "O0001(MAIN PROG)" 또는 "O0001 (MAIN PROG)" 또는 "O0001"
            var matches = System.Text.RegularExpressions.Regex.Matches(
                text, @"O(\d{1,8})[\s\t]*(?:\(([^)]*)\))?");
            foreach (System.Text.RegularExpressions.Match m in matches)
            {
                if (!int.TryParse(m.Groups[1].Value, out int number) || number == 0)
                    continue;
                string comment = m.Groups[2].Success ? m.Groups[2].Value.Trim() : string.Empty;
                result.Add(new ProgramDirectoryEntry
                {
                    ProgramNo = $"O{number:D4}",
                    Number    = (short)number,
                    Size      = 0,
                    Comment   = comment,
                });
            }

            _logger.LogInformation("ListPrograms: found {Count} programs", result.Count);
            // cnc_rdprogdir3(V3) / cnc_rdprogdir2(V2) 모두 이 CNC에서 TCP 블로킹 발생.
            // V1에 없는 코멘트는 사용자 프로그램만 upload3 헤더에서 제한적으로 보강한다.
            var directoryMs = listStarted.Elapsed.TotalMilliseconds;
            ApplyFileDirectory(result, pathNo);
            EnrichProgramComments(result, pathNo, protection);
            _logger.LogInformation("ListPrograms timing: path={Path} directory={Directory:F0}ms total={Total:F0}ms",
                pathNo, directoryMs, listStarted.Elapsed.TotalMilliseconds);
            return result;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error listing programs");
            return null;
        }
        finally
        {
            if (buf != IntPtr.Zero)
                Marshal.FreeHGlobal(buf);
            // PATH 전환 복원 (pathSwitched가 true일 때만)
            if (pathSwitched)
                Focas1.cnc_setpath(_connection.Handle, 1);
        }
    }

    // ── File-based directory (size / modified time) ──
    // cnc_rdpdf_alldir reads //CNC_MEM/USER/PATHn/ ten entries per call (~30-70 ms on MC-001/MC-003, 2026-12-18 probe).
    // Unlike cnc_rdprogdir2/3 it did not block. Failure only leaves size/date unknown.
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi, Pack = 4)]
    private struct IDBPDFADIR
    {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 212)] public string path;
        public short req_num, size_kind, type, dummy;
    }
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct ODBPDFADIR
    {
        public short data_kind, year, mon, day, hour, min, sec, dummy;
        public int dummy2, size;
        public uint attr;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 36)] public byte[] d_f;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 52)] public byte[] comment;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 12)] public byte[] o_time;
    }
    [DllImport("Fwlib64.dll", EntryPoint = "cnc_rdpdf_alldir")]
    private static extern short CncRdPdfAllDir(ushort handle, ref short num, ref IDBPDFADIR input, [Out] ODBPDFADIR[] output);
    private static readonly TimeSpan FileDirectoryBudget = TimeSpan.FromMilliseconds(2000);

    private void ApplyFileDirectory(List<ProgramDirectoryEntry> programs, int pathNo)
    {
        if (programs.Count == 0 || pathNo < 1 || pathNo > 3) return;
        var byNumber = programs.GroupBy(p => p.Number).ToDictionary(g => g.Key, g => g.First());
        var started = System.Diagnostics.Stopwatch.StartNew();
        int matched = 0, calls = 0;
        short lastRet = Focas1.EW_OK;
        try
        {
            for (short start = 0; start < 2000 && started.Elapsed < FileDirectoryBudget; start += 10)
            {
                var input = new IDBPDFADIR { path = $"//CNC_MEM/USER/PATH{pathNo}/", req_num = start, size_kind = 1, type = 1 };
                var output = new ODBPDFADIR[10];
                short num = 10;
                calls++;
                lastRet = CncRdPdfAllDir(_connection.Handle, ref num, ref input, output);
                if (lastRet != Focas1.EW_OK || num <= 0) break;
                for (int i = 0; i < num && i < output.Length; i++)
                {
                    var entry = output[i];
                    if (entry.data_kind != 1 || entry.d_f == null) continue;   // 1 = file, 0 = folder
                    int end = Array.IndexOf(entry.d_f, (byte)0);
                    string name = Encoding.ASCII.GetString(entry.d_f, 0, end < 0 ? entry.d_f.Length : end).Trim();
                    var digits = System.Text.RegularExpressions.Regex.Match(name, @"^O(\d{1,8})$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    if (!digits.Success || !int.TryParse(digits.Groups[1].Value, out int number) || !byNumber.TryGetValue(number, out var program)) continue;
                    program.Size = Math.Max(0, entry.size);
                    try { program.ModifiedAt = new DateTime(entry.year, entry.mon, entry.day, entry.hour, entry.min, entry.sec, DateTimeKind.Unspecified); }
                    catch (ArgumentOutOfRangeException) { program.ModifiedAt = null; }
                    matched++;
                }
                if (num < 10) break;
            }
        }
        catch (Exception ex) when (ex is DllNotFoundException or EntryPointNotFoundException or SEHException)
        {
            _logger.LogWarning("File directory unavailable: {Type}", ex.GetType().Name);
        }
        _logger.LogInformation("File directory: path={Path} matched={Matched}/{Total} calls={Calls} ret={Ret} elapsed={Elapsed:F0}ms",
            pathNo, matched, programs.Count, calls, lastRet, started.Elapsed.TotalMilliseconds);
    }

    private void EnrichProgramComments(List<ProgramDirectoryEntry> programs, int pathNo, Program9000ProtectionState? protection)
    {
        DateTime now = DateTime.UtcNow;
        var startedAt = System.Diagnostics.Stopwatch.StartNew();
        int cacheHits = 0, reads = 0, failures = 0, deferred = 0, protectedSkips = 0;

        // O8000~O8999(매크로/시스템 영역)는 제외한다. O9000~O9999는 NE9 보호가 해제된 것이
        // 확인된 경우에만 읽는다. 보호 상태이거나 확인 불가이면 업로드 자체가 차단 대상이므로 읽지 않는다.
        foreach (ProgramDirectoryEntry program in programs.Where(program => program.Number < 8000 || program.Number >= 9000))
        {
            var cacheKey = (pathNo, program.Number);
            if (TryGetCachedComment(cacheKey, now, out string? cachedComment))
            {
                program.Comment = cachedComment ?? "";
                cacheHits++;
                continue;
            }

            if (program.Number >= 9000)
            {
                protection ??= ReadProgram9000Protection();
                if (protection != Program9000ProtectionState.Unprotected)
                {
                    protectedSkips++;
                    continue;
                }
            }

            // 예산을 넘기면 새 읽기만 미루고, 이미 캐시된 코멘트는 계속 채운다.
            if (startedAt.Elapsed >= ProgramCommentEnrichmentBudget)
            {
                deferred++;
                continue;
            }

            reads++;
            string? comment = ReadProgramCommentViaUpload3(program.Number, pathNo, ProgramCommentReadTimeoutMs);
            if (comment == null) failures++;
            else program.Comment = comment;
            _programCommentCache[cacheKey] = new ProgramCommentCacheEntry(comment ?? "", DateTime.UtcNow, comment == null);
        }

        _logger.LogInformation(
            "Program comments: path={Path} cached={Cached} read={Read} failed={Failed} deferred={Deferred} protectedSkipped={Protected} elapsed={Elapsed:F0}ms",
            pathNo, cacheHits, reads, failures, deferred, protectedSkips, startedAt.Elapsed.TotalMilliseconds);
    }

    private bool TryGetCachedComment((int PathNo, int ProgramNo) key, DateTime now, out string? comment)
    {
        comment = null;
        if (!_programCommentCache.TryGetValue(key, out ProgramCommentCacheEntry? cached)) return false;
        var lifetime = cached.Failed ? ProgramCommentFailureLifetime : ProgramCommentCacheLifetime;
        if (now - cached.ReadAt >= lifetime) return false;
        comment = cached.Comment;
        return true;
    }

    public string? ReadProductionProgramComment(int programNo)
    {
        if (programNo <= 0 || programNo >= 9000) return null;
        if (TryGetCachedComment((1, programNo), DateTime.UtcNow, out var cached)) return cached;
        var comment = ReadProgramCommentViaUpload3(programNo, 1, 200);
        _programCommentCache[(1, programNo)] = new ProgramCommentCacheEntry(comment ?? "", DateTime.UtcNow, comment == null);
        return comment;
    }

    // Dashboard product name: comment of the path's main program. Cached 30 min (5 min after a failure);
    // a miss costs one bounded upload3 header read. O8000+ is never read (system/protected area).
    public string? ReadMainProgramComment(int pathNo, string? programNo)
    {
        if (programNo == null || !int.TryParse(programNo.TrimStart('O', 'o'), out int number) || number <= 0 || number >= 8000) return null;
        if (TryGetCachedComment((pathNo, number), DateTime.UtcNow, out var cached)) return string.IsNullOrEmpty(cached) ? null : cached;
        var comment = ReadProgramCommentViaUpload3(number, pathNo, 200);
        _programCommentCache[(pathNo, number)] = new ProgramCommentCacheEntry(comment ?? "", DateTime.UtcNow, comment == null);
        return string.IsNullOrEmpty(comment) ? null : comment;
    }

    internal static string? ParseProgramTitleComment(string header, int programNo, bool complete = false)
    {
        var title = Regex.Match(header,
            $@"(?:^|[\r\n])[ \t]*O0*{programNo}(?=[ \t(%\r\n]|$)[^\r\n]*",
            RegexOptions.IgnoreCase);
        if (!title.Success) return null;

        var inline = Regex.Match(title.Value, $@"^[\r\n \t]*O0*{programNo}[ \t]*\(([^)]*)\)", RegexOptions.IgnoreCase);
        var comment = inline.Groups[1].Value.Trim();
        if (comment.Length > 0) return comment;

        int end = title.Index + title.Length;
        var nextLine = Regex.Match(header[end..], @"^(?:\r\n|\n|\r)([^\r\n]*)([\r\n])?");
        if (!nextLine.Success || (!complete && !nextLine.Groups[2].Success))
            return complete ? string.Empty : null;

        return Regex.Match(nextLine.Groups[1].Value, @"^[ \t]*\(([^)]*)\)[ \t]*$").Groups[1].Value.Trim();
    }

    private string? ReadProgramCommentViaUpload3(int programNo, int pathNo, int timeoutMs = 2000)
    {
        ushort handle = _connection.Handle;
        bool pathSwitched = false;

        if (pathNo > 1)
        {
            short setPathResult = Focas1.cnc_setpath(handle, (short)pathNo);
            if (setPathResult != Focas1.EW_OK)
            {
                _logger.LogWarning("Program comment: cnc_setpath({Path}) failed EW={Ret}", pathNo, setPathResult);
                return null;
            }
            pathSwitched = true;
        }

        try
        {
            foreach (short type in new short[] { 17, 0 })
            {
                short ret = Focas1.cnc_upstart3(handle, type, programNo, programNo);
                if (ret != Focas1.EW_OK)
                    continue;

                var header = new StringBuilder();
                byte[] buffer = new byte[512];
                DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);

                try
                {
                    while (DateTime.UtcNow < deadline && header.Length < 4096)
                    {
                        int size = buffer.Length;
                        ret = FocasUpload3.Read(handle, ref size, buffer);
                        if (ret == Focas1.EW_OK && size > 0)
                        {
                            header.Append(Encoding.ASCII.GetString(buffer, 0, size));
                            string? comment = ParseProgramTitleComment(header.ToString(), programNo);
                            if (comment != null) return comment;
                        }
                        else if (ret == (short)Focas1.focas_ret.EW_BUFFER ||
                                 (ret == Focas1.EW_OK && size == 0))
                        {
                            Thread.Sleep(25);
                        }
                        else
                        {
                            string? lastComment = ParseProgramTitleComment(header.ToString(), programNo, complete: true);
                            if (lastComment != null) return lastComment;
                            break;
                        }
                    }
                }
                finally
                {
                    // cnc_upstart3로 시작한 업로드는 반드시 cnc_upend3로 종료한다.
                    // 헤더만 읽고 중단하는 경우에도 세션이 CNC에 남지 않도록 짝을 맞춘다.
                    short endRet = Focas1.cnc_upend3(handle);
                    if (endRet != Focas1.EW_OK)
                        _logger.LogWarning("Program comment: cnc_upend3 O{ProgramNo:D4} EW={Ret}", programNo, endRet);
                }
            }

            return null;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Program comment read failed: path={Path}, O{ProgramNo:D4}", pathNo, programNo);
            return null;
        }
        finally
        {
            if (pathSwitched)
                Focas1.cnc_setpath(handle, 1);
        }
    }

    private sealed record ProgramCommentCacheEntry(string Comment, DateTime ReadAt, bool Failed = false);

    /// <summary>
    /// V3 API로 프로그램 목록의 사이즈 + 코멘트를 보강한다.
    /// cnc_rdprogdir3가 EW_OK를 반환하면 result를 업데이트하고, 실패하면 무시.
    /// PRGDIR3_data (Pack=4) 레이아웃:
    ///   offset  0: int    number  (4B)
    ///   offset  4: int    length  (4B) = 프로그램 크기(bytes)
    ///   offset  8: int    page    (4B)
    ///   offset 12: char[52] comment (52B, ANSI)
    ///   offset 64: DIR3_MDATE 12B + DIR3_CDATE 12B
    ///   total: 88B/entry
    /// </summary>
    private void TryEnrichWithV3(List<ProgramDirectoryEntry> result)
    {
        const int EntrySize  = 88;
        const int MaxPerPage = 10;
        const int BufSize    = EntrySize * MaxPerPage + 64; // 여유 포함
        IntPtr buf = IntPtr.Zero;
        try
        {
            buf = Marshal.AllocHGlobal(BufSize);
            // number → index 맵
            var byNumber = new Dictionary<int, int>();
            for (int i = 0; i < result.Count; i++)
                byNumber[result[i].Number] = i;

            short type = 0;
            while (true)
            {
                short readNum = MaxPerPage;
                short readLen = BufSize;
                Marshal.Copy(new byte[BufSize], 0, buf, BufSize);

                short ret = CncRdProgDir3Raw(_connection.Handle, type, ref readNum, ref readLen, buf);

                if (ret != Focas1.EW_OK)
                {
                    if (type == 0) // 첫 호출 실패 = V3 미지원 또는 블로킹 후 오류
                        _logger.LogWarning("cnc_rdprogdir3 failed (type={Type}): EW={Ret} — 코멘트 없이 계속", type, ret);
                    break;
                }
                if (readNum == 0) break;

                for (int i = 0; i < readNum && i < MaxPerPage; i++)
                {
                    int    number  = Marshal.ReadInt32(buf, i * EntrySize + 0);
                    int    length  = Marshal.ReadInt32(buf, i * EntrySize + 4);
                    var    cb      = new byte[52];
                    Marshal.Copy(buf + i * EntrySize + 12, cb, 0, 52);
                    string comment = Encoding.ASCII.GetString(cb).TrimEnd('\0', ' ');

                    if (number != 0 && byNumber.TryGetValue((short)number, out int idx))
                    {
                        result[idx].Size    = length;
                        result[idx].Comment = comment;
                    }
                }

                if (readNum < MaxPerPage) break;
                type = 2;
            }
            _logger.LogInformation("V3 enrich complete");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "TryEnrichWithV3 failed — 코멘트 없이 계속");
        }
        finally
        {
            if (buf != IntPtr.Zero) Marshal.FreeHGlobal(buf);
        }
    }

    /// <summary>
    /// NC 프로그램 전송 (PC → CNC, FOCAS "download")
    /// content: % ~ % 형식의 NC 텍스트
    /// </summary>
    public Task<bool> UploadProgramAsync(string content, int pathNo = 1) => Task.FromResult(UploadProgramSync(content, pathNo));

    private bool UploadProgramSync(string content, int pathNo)
    {
        if (!_connection.IsConnected)
            return false;

        try
        {
            if (pathNo > 1 && Focas1.cnc_setpath(_connection.Handle, (short)pathNo) != Focas1.EW_OK)
                return false;

            string nc = PrepareNcContent(content);

            // 다운로드 시작 (type=0: CNC 메모리)
            short ret = Focas1.cnc_dwnstart3(_connection.Handle, 0);
            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_dwnstart3 failed: {ErrorCode}", ret);
                return false;
            }

            // 256바이트 청크 단위 전송
            const int ChunkSize = 256;
            int offset  = 0;
            int retries = 0;
            const int MaxRetries = 200;

            while (offset < nc.Length)
            {
                int chunkLen = Math.Min(ChunkSize, nc.Length - offset);
                string chunk = nc.Substring(offset, chunkLen);
                int length   = chunkLen;

                ret = Focas1.cnc_download3(_connection.Handle, ref length, chunk);

                if (ret == Focas1.EW_OK)
                {
                    offset += length > 0 ? length : chunkLen;
                    retries = 0;
                }
                else if (ret == 10) // EW_BUFFER: CNC 버퍼 꽉 참
                {
                    if (++retries >= MaxRetries)
                    {
                        _logger.LogWarning("cnc_download3: buffer full timeout");
                        Focas1.cnc_dwnend3(_connection.Handle);
                        return false;
                    }
                    Thread.Sleep(20); // FOCAS 스레드 유지
                }
                else
                {
                    _logger.LogWarning("cnc_download3 failed: {ErrorCode}", ret);
                    Focas1.cnc_dwnend3(_connection.Handle);
                    return false;
                }
            }

            // 다운로드 종료
            ret = Focas1.cnc_dwnend3(_connection.Handle);
            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_dwnend3 failed: {ErrorCode}", ret);
                return false;
            }

            _programCommentCache.Clear();
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error uploading program to CNC");
            return false;
        }
        finally
        {
            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, 1);
        }
    }

    /// <summary>
    /// NC 프로그램 삭제 (cnc_delete) — forceOverwrite 시 업로드 전 호출
    /// EDIT 모드 필요
    /// </summary>
    public Task<bool> DeleteProgramAsync(int programNo, int pathNo = 1) => Task.FromResult(DeleteProgramSync(programNo, pathNo));

    private bool DeleteProgramSync(int programNo, int pathNo)
    {
        if (!_connection.IsConnected)
            return false;

        if (programNo <= 0 || programNo > short.MaxValue)
        {
            _logger.LogWarning("cnc_delete rejected invalid program number: {ProgramNo}", programNo);
            return false;
        }

        try
        {
            if (pathNo > 1 && Focas1.cnc_setpath(_connection.Handle, (short)pathNo) != Focas1.EW_OK)
                return false;

            short ret = Focas1.cnc_delete(_connection.Handle, (short)programNo);
            if (ret != Focas1.EW_OK)
            {
                _logger.LogWarning("cnc_delete O{ProgramNo:D4} failed: {ErrorCode}", programNo, ret);
                return false;
            }
            _logger.LogInformation("cnc_delete O{ProgramNo:D4} success", programNo);
            _programCommentCache.Clear();
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error deleting program O{ProgramNo:D4}", programNo);
            return false;
        }
        finally
        {
            if (pathNo > 1)
                Focas1.cnc_setpath(_connection.Handle, 1);
        }
    }

    /// <summary>
    /// NC 프로그램 수신 (CNC → PC, FOCAS "upload")
    /// </summary>
    public Task<string?> DownloadProgramAsync(int programNo, int pathNo = 1) => Task.FromResult(DownloadProgramSync(programNo, pathNo));

    /// <summary>
    /// 백업용: 예외 없이 프로그램 내용을 반환
    /// </summary>
    public string? TryDownloadProgram(int programNo, int pathNo = 1)
    {
        try { return pathNo == 1 ? DownloadProgramSync(programNo, 1) : ReadProgramViaUpload3(programNo, pathNo); }
        catch { return null; }
    }

    private string? DownloadProgramSync(int programNo, int pathNo = 1)
    {
        if (!_connection.IsConnected)
            return null;

        // 1순위: cnc_upstart3 → cnc_upload3 → cnc_upend (DNC 업로드 시퀀스)
        string? upContent = ReadProgramViaUpload3(programNo, pathNo);
        if (upContent != null)
            return upContent;

        // 2순위: cnc_rdpdf_line (30/32i NC 파일시스템 직접 읽기)
        string? pdfContent = ReadProgramViaPdfLine(programNo);
        if (pdfContent != null)
            return pdfContent;

        throw new InvalidOperationException("EW_DATA");
    }

    /// <summary>
    /// CNC 파일시스템 구조 진단 — 드라이브 목록과 PATH1/PATH2 파일 목록을 로깅
    /// cnc_rdpdf_line의 올바른 경로를 파악하기 위한 1회성 진단 호출
    /// </summary>
    private void DiagnoseCncFileSystem()
    {
        ushort h = _connection.Handle;

        // 1. 드라이브 목록
        try
        {
            var drv = new Focas1.ODBPDFDRV();
            short ret = Focas1.cnc_rdpdf_drive(h, drv);
            if (ret == Focas1.EW_OK)
            {
                var drives = new[] { drv.drive1, drv.drive2, drv.drive3, drv.drive4,
                                     drv.drive5, drv.drive6, drv.drive7, drv.drive8 }
                    .Where(d => !string.IsNullOrWhiteSpace(d?.Trim()))
                    .Select(d => d.Trim());
                _logger.LogInformation("CNC 드라이브 목록 (max={Max}): [{Drives}]", drv.max_num, string.Join(", ", drives));
            }
            else _logger.LogWarning("cnc_rdpdf_drive ret={Ret}", ret);
        }
        catch (Exception ex) { _logger.LogWarning("cnc_rdpdf_drive 예외: {Msg}", ex.Message); }

        // 2. PATH1 / PATH2 파일 목록
        foreach (var dir in new[] { "//CNC_MEM/USER/PATH1/", "//CNC_MEM/USER/PATH2/", "//CNC_MEM/" })
        {
            try
            {
                var sb = new System.Text.StringBuilder();
                for (short i = 0; i < 50; i++)
                {
                    var inp = new Focas1.IDBPDFADIR { path = dir, req_num = i, size_kind = 0, type = 0 };
                    var out_ = new Focas1.ODBPDFADIR();
                    short num = i;
                    short ret = Focas1.cnc_rdpdf_alldir(h, ref num, inp, out_);
                    if (ret != Focas1.EW_OK) break;
                    string name = (out_.d_f ?? "").Trim();
                    if (!string.IsNullOrEmpty(name)) sb.Append($"[{name}]");
                }
                _logger.LogInformation("cnc_rdpdf_alldir({Dir}) 파일 목록: {Files}", dir, sb.Length > 0 ? sb.ToString() : "(없음 또는 오류)");
            }
            catch (Exception ex) { _logger.LogWarning("cnc_rdpdf_alldir({Dir}) 예외: {Msg}", dir, ex.Message); }
        }
    }

    /// <summary>
    /// cnc_upstart3 → cnc_upload3(반복) → cnc_upend 시퀀스로 CNC 메모리에서 프로그램을 읽는다.
    /// type=-1: CNC 파라미터 No.20 설정값 사용 (Ethernet DNC 채널)
    /// </summary>
    private string? ReadProgramViaUpload3(int programNo, int pathNo = 1)
    {
        ushort h = _connection.Handle;
        bool pathSwitched = false;

        // 멀티-패스: PATH2/3 조회 시 cnc_setpath로 경로 전환
        if (pathNo > 1)
        {
            short sp = Focas1.cnc_setpath(h, (short)pathNo);
            if (sp == Focas1.EW_OK)
                pathSwitched = true;
            else
                _logger.LogWarning("ReadProgramViaUpload3: cnc_setpath({Path}) failed EW={Ret}", pathNo, sp);
        }

        try
        {

        // type=17: 32i-B Ethernet DNC (Embedded Ethernet)
        // type=0:  RS-232 채널 1 (폴백)
        // type=-1: 유효하지 않음 (ret=4 EW_ATTRIB 확인됨)
        foreach (short type in new short[] { 17, 0 })
        {
            short ret = Focas1.cnc_upstart3(h, type, programNo, programNo);
            _logger.LogInformation("cnc_upstart3(type={Type}, O{Prog:D4}) ret={Ret}", type, programNo, ret);

            if (ret != Focas1.EW_OK)
                continue;

            var    sb       = new System.Text.StringBuilder();
            byte[] buf      = new byte[512];
            int    size;
            var    deadline = DateTime.UtcNow.AddSeconds(20);

            try
            {
                while (DateTime.UtcNow < deadline)
                {
                    size = buf.Length;
                    ret  = FocasUpload3.Read(h, ref size, buf);

                    if (ret == Focas1.EW_OK && size > 0)
                    {
                        sb.Append(Encoding.ASCII.GetString(buf, 0, size));
                        // NC 프로그램 종료 마커(%) 수신 시 완료
                        if (sb.ToString().TrimEnd().EndsWith("%"))
                            break;
                    }
                    else if (ret == (short)Focas1.focas_ret.EW_BUFFER ||
                             (ret == Focas1.EW_OK && size == 0))
                    {
                        // EW_BUFFER(10): 버퍼 비어있음 — 데이터 아직 미준비, 재시도
                        System.Threading.Thread.Sleep(50);
                    }
                    else
                    {
                        _logger.LogInformation("cnc_upload3 ret={Ret} size={Size} (완료 또는 오류)", ret, size);
                        break;
                    }
                }
            }
            finally
            {
                // cnc_upstart3와 짝이 되는 종료 함수
                short endRet = Focas1.cnc_upend3(h);
                if (endRet != Focas1.EW_OK)
                    _logger.LogWarning("ReadProgramViaUpload3: cnc_upend3 O{Prog:D4} EW={Ret}", programNo, endRet);
            }

            string content = sb.ToString();
            if (!string.IsNullOrWhiteSpace(content))
            {
                _logger.LogInformation("cnc_upload3 읽기 성공(type={Type}): O{Prog:D4} ({Len}chars)", type, programNo, content.Length);
                return content;
            }
        }

        _logger.LogWarning("cnc_upload3 실패: O{Prog:D4}", programNo);
        return null;

        } // end try
        finally
        {
            if (pathSwitched)
                Focas1.cnc_setpath(h, 1);
        }
    }

    /// <summary>
    /// cnc_rdpdf_line으로 NC 메모리 파일을 직접 읽는다 (30/31/32i 전용)
    /// ret=5(EW_DATA) = 함수 지원됨, 경로/파일명 형식 틀림
    /// </summary>
    private string? ReadProgramViaPdfLine(int programNo)
    {
        // FANUC 파일명 규칙: 프로그램 목록에는 "O336" 형태로 표시됨 (zero-pad 없음)
        // 하지만 파일시스템 실제 이름은 기종마다 다를 수 있으므로 다양한 형식 시도
        string[] names = {
            $"O{programNo}",        // O336  (zero-pad 없음, 실제 목록 표시 형식)
            $"O{programNo:D4}",     // O0336 (4자리 zero-pad)
            $"{programNo}",         // 336   (O 접두사 없음)
            $"{programNo:D4}",      // 0336
        };

        string[] dirs = {
            "//CNC_MEM/USER/PATH1/",
            "//CNC_MEM/USER/PATH2/",
        };

        const uint BufSize = 65535;
        byte[] buf = new byte[BufSize];

        foreach (var dir in dirs)
        {
            foreach (var name in names)
            {
                string path = dir + name;
                try
                {
                    Array.Clear(buf, 0, buf.Length);
                    uint bytesRead = 0;
                    uint endFlag   = 0;

                    short ret = FocasPdfLine.Read(_connection.Handle, path, BufSize, buf, ref bytesRead, ref endFlag);
                    _logger.LogInformation("cnc_rdpdf_line({Path}) ret={Ret} bytes={Bytes} end={End}", path, ret, bytesRead, endFlag);

                    if (ret != Focas1.EW_OK)
                        continue;

                    var sb = new System.Text.StringBuilder();
                    if (bytesRead > 0)
                        sb.Append(Encoding.ASCII.GetString(buf, 0, (int)bytesRead));

                    while (endFlag == 0)
                    {
                        bytesRead = 0;
                        endFlag   = 0;
                        ret = FocasPdfLine.Read(_connection.Handle, path, BufSize, buf, ref bytesRead, ref endFlag);
                        if (ret != Focas1.EW_OK) break;
                        if (bytesRead > 0)
                            sb.Append(Encoding.ASCII.GetString(buf, 0, (int)bytesRead));
                    }

                    string content = sb.ToString();
                    if (!string.IsNullOrWhiteSpace(content))
                    {
                        _logger.LogInformation("cnc_rdpdf_line 읽기 성공: {Path} ({Len}chars)", path, content.Length);
                        return content;
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning("cnc_rdpdf_line 예외: {Path} — {Msg}", path, ex.Message);
                }
            }
        }

        _logger.LogWarning("cnc_rdpdf_line 실패: O{Num:D4} — 모든 경로 시도 완료", programNo);
        return null;
    }

    /// <summary>
    /// FANUC CNC 내장 FTP 서버에서 프로그램을 직접 읽어온다.
    /// 표준 경로(PATH1/PATH2)와 루트 경로를 순서대로 시도한다.
    /// </summary>
    private string? ReadProgramViaFtp(int programNo)
    {
        string ip   = _connection.IpAddress;
        string oNum = $"O{programNo:D4}";

        string[] candidates = {
            $"/CNC_MEM/USER/PATH1/{oNum}",
            $"/CNC_MEM/USER/PATH1/{oNum}.NC",
            $"/CNC_MEM/USER/PATH2/{oNum}",
            $"/CNC_MEM/USER/PATH2/{oNum}.NC",
            $"/{oNum}",
            $"/{oNum}.NC",
        };

        // FANUC 기본 자격증명 → 익명 순서로 시도
        (string user, string pass)[] creds = [
            ("FANUC", "FANUC"),
            ("",      ""),
        ];

        foreach (var (user, pass) in creds)
        {
            foreach (var path in candidates)
            {
                try
                {
#pragma warning disable SYSLIB0014
                    var req = (FtpWebRequest)WebRequest.Create(new Uri($"ftp://{ip}{path}"));
#pragma warning restore SYSLIB0014
                    req.Method          = WebRequestMethods.Ftp.DownloadFile;
                    req.Credentials     = new NetworkCredential(user, pass);
                    req.UsePassive      = true;
                    req.UseBinary       = false;
                    req.Timeout         = 8_000;
                    req.ReadWriteTimeout = 8_000;

                    using var resp   = (FtpWebResponse)req.GetResponse();
                    using var stream = resp.GetResponseStream();
                    using var reader = new StreamReader(stream, Encoding.ASCII);
                    string content = reader.ReadToEnd();

                    if (!string.IsNullOrWhiteSpace(content))
                    {
                        _logger.LogInformation("FTP 읽기 성공: {Path} ({Bytes}bytes)", path, content.Length);
                        return content;
                    }
                }
                catch (WebException wex)
                {
                    var code = (wex.Response as FtpWebResponse)?.StatusCode;
                    if (code == FtpStatusCode.ActionNotTakenFileUnavailable ||
                        code == FtpStatusCode.ActionNotTakenFilenameNotAllowed)
                    {
                        _logger.LogWarning("FTP 경로 없음 (550): {Path}", path);
                        continue;
                    }
                    // 접속 자체 실패(로그인 오류, 연결 거부 등) → 다음 자격증명 시도
                    _logger.LogWarning("FTP WebException (code={Code}): user={User} path={Path} — {Msg}", code, user, path, wex.Message);
                    break;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning("FTP 예외: user={User} path={Path} — {Msg}", user, path, ex.Message);
                }
            }
        }

        _logger.LogWarning("FTP 읽기 실패: O{ProgramNo:D4} — 모든 경로/자격증명 시도 완료", programNo);
        return null;
    }

    /// <summary>
    /// cnc_rdprogline을 사용한 프로그램 직접 읽기 (I/O 채널 파라미터 무관)
    /// cnc_upstart3가 EW_DATA를 반환할 때 폴백으로 사용
    /// </summary>
    private string? ReadProgramByLine(int programNo)
    {
        const int  BufSize  = 65536; // 64KB
        const uint MaxLines = 500;   // 1회 최대 요청 라인 수

        IntPtr buf = System.Runtime.InteropServices.Marshal.AllocHGlobal(BufSize);
        try
        {
            var sb     = new System.Text.StringBuilder(BufSize);
            uint lineNo = 0;
            int  loops  = 0;
            const int MaxLoops = 200; // 무한루프 방지

            while (loops++ < MaxLoops)
            {
                uint numLine = MaxLines;
                uint lineLen = (uint)BufSize - 1;

                short ret = CncRdProgLine(_connection.Handle, programNo, lineNo, buf, ref numLine, ref lineLen);

                if (ret != Focas1.EW_OK)
                {
                    _logger.LogWarning("cnc_rdprogline EW={Ret} for O{ProgNo:D4} lineNo={L}", ret, programNo, lineNo);
                    break;
                }

                if (lineLen == 0 || numLine == 0)
                    break;

                string chunk = System.Runtime.InteropServices.Marshal.PtrToStringAnsi(buf, (int)lineLen)!;
                sb.Append(chunk);

                lineNo += numLine;

                // % ... % で終端を確認
                string text    = sb.ToString();
                int firstPct   = text.IndexOf('%');
                int secondPct  = firstPct >= 0 ? text.IndexOf('%', firstPct + 1) : -1;
                if (secondPct >= 0)
                    break;
            }

            if (sb.Length == 0)
            {
                _logger.LogWarning("cnc_rdprogline: O{ProgNo:D4} 내용 없음", programNo);
                return null;
            }

            _logger.LogInformation("cnc_rdprogline 성공: O{ProgNo:D4} ({Bytes}bytes)", programNo, sb.Length);
            return sb.ToString();
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "ReadProgramByLine 예외: O{ProgNo:D4}", programNo);
            return null;
        }
        finally
        {
            System.Runtime.InteropServices.Marshal.FreeHGlobal(buf);
        }
    }

    private string? TryUploadProgram(int programNo, short path)
    {
        short ret = Focas1.cnc_upstart3(_connection.Handle, 0, programNo, 0);
        if (ret != Focas1.EW_OK)
        {
            string desc = ret switch
            {
                1  => "EW_FUNC (기능 미지원)",
                5  => "EW_DATA (경로에 프로그램 없음)",
                11 => "EW_PATH (경로 오류)",
                12 => "EW_MODE (EDIT 모드 필요)",
                13 => "EW_REJECT (자동운전 중 또는 백그라운드 편집 중)",
                _  => $"EW={ret}",
            };
            _logger.LogWarning("cnc_upstart3 failed: {Desc} for O{ProgramNo:D4} path={Path}",
                desc, programNo, path);

            throw new InvalidOperationException(ret switch
            {
                5  => "EW_DATA",
                12 => "EW_MODE",
                13 => "EW_REJECT",
                _  => $"EW={ret}",
            });
        }

        var sb      = new System.Text.StringBuilder(4096);
        var buf     = new char[256];
        int retries = 0;
        const int MaxRetries = 500;

        while (true)
        {
            int length = buf.Length;
            ret = Focas1.cnc_upload3(_connection.Handle, ref length, buf);

            if (ret == Focas1.EW_OK)
            {
                if (length > 0)
                    sb.Append(buf, 0, length);

                retries = 0;

                string text    = sb.ToString();
                int firstPct   = text.IndexOf('%');
                int secondPct  = firstPct >= 0 ? text.IndexOf('%', firstPct + 1) : -1;
                if (secondPct >= 0)
                    break;
            }
            else if (ret == 10) // EW_BUFFER: CNC 데이터 준비 중
            {
                if (++retries >= MaxRetries)
                {
                    _logger.LogWarning("cnc_upload3: timeout for O{ProgramNo:D4}", programNo);
                    break;
                }
                Thread.Sleep(10); // FOCAS 스레드 유지 (Task.Delay 쓰면 ThreadPool로 이탈)
            }
            else
            {
                _logger.LogWarning("cnc_upload3 ended with: {ErrorCode}", ret);
                break;
            }
        }

        Focas1.cnc_upend3(_connection.Handle);

        return sb.Length > 0 ? sb.ToString() : null;
    }

    /// <summary>
    /// NC 프로그램 포맷 보정
    /// FANUC 포맷: % LF O번호 ... M30 LF % LF
    /// </summary>
    private static string PrepareNcContent(string content)
    {
        string nc = content.Trim();
        if (!nc.StartsWith("%"))
            nc = "%" + "\n" + nc;
        if (!nc.TrimEnd().EndsWith("%"))
            nc = nc.TrimEnd() + "\n%\n";
        return nc;
    }
}

#region Data Models

public class CncStatus
{
    /// <summary>
    /// 수동 핸들 상태
    /// </summary>
    public short Hdck { get; set; }

    /// <summary>
    /// T/M 모드 선택
    /// </summary>
    public short Tmmode { get; set; }

    /// <summary>
    /// 자동 모드 (0:MDI, 1:MEM, 3:EDIT, 4:HANDLE, 5:JOG, 6:JOG HANDLE, etc.)
    /// </summary>
    public short Aut { get; set; }

    /// <summary>
    /// 실행 상태 (0:STOP, 1:HOLD, 2:STaRT, 3:MSTR, 4:ReSTaRT)
    /// </summary>
    public short Run { get; set; }

    /// <summary>
    /// 축 이동 상태 (0:Not motion, 1:Motion, 2:Dwell)
    /// </summary>
    public short Motion { get; set; }

    /// <summary>
    /// M/S/T/B 상태
    /// </summary>
    public short Mstb { get; set; }

    /// <summary>
    /// 비상 정지 상태 (0:No EMG, 1:EMG, 2:RESET)
    /// </summary>
    public short Emergency { get; set; }

    /// <summary>
    /// 알람 상태 (0:No alarm, 1:Alarm)
    /// </summary>
    public short Alarm { get; set; }

    /// <summary>
    /// 편집 상태
    /// </summary>
    public short Edit { get; set; }

    /// <summary>
    /// 가동 중 여부
    /// </summary>
    public bool IsRunning => Run == 2 || Run == 3;

    /// <summary>
    /// 비상 정지 여부
    /// </summary>
    public bool IsEmergency => Emergency == 1;

    /// <summary>
    /// 알람 활성 여부
    /// </summary>
    public bool HasAlarm => Alarm == 1;

    /// <summary>
    /// 모드 문자열
    /// </summary>
    public string ModeString => Aut switch
    {
        0 => "MDI",
        1 => "MEM",
        3 => "EDIT",
        4 => "HANDLE",
        5 => "JOG",
        6 => "JOG_HANDLE",
        7 => "REF",
        9 => "REF",
        10 => "DNC",
        _ => $"UNKNOWN({Aut})"
    };

    /// <summary>
    /// 실행 상태 문자열
    /// </summary>
    public string RunStateString => Run switch
    {
        0 => "STOP",
        1 => "HOLD",
        2 => "START",
        3 => "MSTR",
        4 => "RESTART",
        _ => $"UNKNOWN({Run})"
    };
}

public class ProgramInfo
{
    public int MainProgram { get; set; }
    public int CurrentProgram { get; set; }
    public int SequenceNumber { get; set; }
}

public class AxisPosition
{
    public int[] Values { get; set; } = Array.Empty<int>();
}

public class AlarmInfo
{
    public int AlarmNo { get; set; }
    public short Type { get; set; }
    public short Axis { get; set; }
    public string Message { get; set; } = "";
    /// <summary>알람이 떠 있는 계통 번호 (1부터).</summary>
    public List<int> Paths { get; } = new();
    /// <summary>CNC가 2계통 이상인지. 1계통 CNC는 계통 표시를 붙이지 않는다.</summary>
    public bool MultiPathCnc { get; set; }

    /// <summary>
    /// 서버·화면으로 보내는 문구. 다계통 CNC에서 PATH1이 아닌 계통의 알람이면 끝에 계통을 붙인다
    /// (예: "(Z)- OVERTRAVEL ( SOFT 1 ) [PATH2]", 두 계통 모두면 "[PATH1,2]").
    /// </summary>
    public string DisplayMessage =>
        !MultiPathCnc || Paths.Count == 0 || (Paths.Count == 1 && Paths[0] == 1)
            ? Message
            : $"{Message} [PATH{string.Join(",", Paths.OrderBy(p => p))}]";

    public string Category => Type switch
    {
        0 => "SW",      // Software
        1 => "PW",      // Power
        2 => "IO",      // I/O
        3 => "PS",      // P/S (Programmable controller)
        4 => "OT",      // Overheat
        5 => "OH",      // Overtravel
        6 => "SV",      // Servo
        7 => "SR",      // Spindle
        8 => "MC",      // Other
        9 => "SP",      // Spindle
        10 => "DS",     // Data server
        11 => "IE",     // I/O link error
        12 => "BG",     // Background
        13 => "SN",     // SN
        _ => "UNKNOWN"
    };
}

public class ProgramDirectoryEntry
{
    public string ProgramNo { get; set; } = "";  // "O0001"
    public int    Number    { get; set; }         // 1
    public int    Size      { get; set; }         // bytes (CNC storage size; 0 = unknown)
    public string Comment   { get; set; } = "";
    public DateTime? ModifiedAt { get; set; }      // CNC local time; null = unknown
}

public enum Program9000ProtectionState
{
    Unknown,
    Unprotected,
    Protected,
}

public class WearOffsetEntry
{
    public int    No { get; set; }   // 공구 번호 (1-based)
    public double X  { get; set; }
    public double Z  { get; set; }
    public double Y  { get; set; }
    public double R  { get; set; }   // 인선 R
}

public class CounterFieldParam
{
    public string Key     { get; set; } = "";
    public string VarType { get; set; } = "macro";
    public int    VarNo   { get; set; }
}

public class CounterVarResult
{
    public string Key   { get; set; } = "";
    public int    VarNo { get; set; }
    public double? Value { get; set; }
}

#endregion
