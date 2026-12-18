using System.Diagnostics;
using System.Globalization;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;

namespace StarWebCNC.Agent.Focas;

internal sealed class CncBackupReader(ushort handle, FocasDataReader reader)
{
    private readonly List<(string Scope, string Detail)> omissions = new();
    private readonly List<(string Scope, int Count)> counts = new();
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private bool TimeAvailable => clock.Elapsed < TimeSpan.FromSeconds(90);

    /// <summary>Progress callback: stage label, percent of the CNC read (0-95), done, total. Must not throw or block.</summary>
    public Action<string, int, int?, int?>? Progress { get; init; }

    // Stage weights follow measured read time: program upload dominates, PMC/parameters are short tape reads.
    private readonly List<(string Label, double Weight)> stages = new();
    private int stage = -1;

    private void PlanStages(string type, short maximum)
    {
        if (type == "SRAM") stages.Add(("SRAM", 6));
        if (type is not ("PMC" or "SRAM"))
        {
            for (short path = 1; path <= maximum; path++)
            {
                if (type is "PROGRAM" or "FULL") stages.Add(($"PATH{path} 프로그램", 6));
                if (type is "PCODE" or "FULL") stages.Add(($"PATH{path} P코드", 2));
                if (type is "PARAMETER" or "FULL") stages.Add(($"PATH{path} 파라미터", 1.5));
                if (type is "MACRO" or "FULL") stages.Add(($"PATH{path} 커스텀 변수", 1));
            }
        }
        if (type is "PMC" or "FULL") stages.Add(("PMC 파라미터", 1.5));
    }

    private void Begin(string label)
    {
        int index = stages.FindIndex(s => s.Label == label);
        if (index < 0) return;
        stage = index;
        Report(0);
    }

    private void Report(double fraction, int? done = null, int? total = null)
    {
        if (Progress == null || stage < 0 || stage >= stages.Count) return;
        double all = stages.Sum(s => s.Weight);
        double before = stages.Take(stage).Sum(s => s.Weight);
        double value = (before + Math.Clamp(fraction, 0, 1) * stages[stage].Weight) / all * 95;
        try { Progress(stages[stage].Label, (int)Math.Floor(value), done, total); } catch { /* progress is best-effort */ }
    }

    public (byte[] Bytes, bool Partial) Create(string type, string fileName)
    {
        if (type is not ("PROGRAM" or "PCODE" or "PARAMETER" or "MACRO" or "PMC" or "SRAM" or "FULL"))
            throw new ArgumentException("Unsupported backup type", nameof(type));

        var root = Path.GetFileNameWithoutExtension(fileName);
        if (string.IsNullOrWhiteSpace(root) || root is "." or ".." || root.Contains('/') || root.Contains('\\'))
            throw new ArgumentException("Invalid archive name", nameof(fileName));

        using var stream = new MemoryStream();
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: true))
        {
            if (Focas1.cnc_getpath(handle, out short original, out short maximum) != Focas1.EW_OK || maximum < 1)
                throw new InvalidOperationException("CNC path discovery failed.");
            PlanStages(type, maximum);
            try
            {
                if (type == "SRAM") { Begin("SRAM"); Sram(zip, root); }
                if (type is not ("PMC" or "SRAM"))
                {
                    for (short path = 1; path <= maximum; path++)
                    {
                        if (!Select(path))
                        {
                            omissions.Add(($"PATH{path}", "경로 선택 실패"));
                            continue;
                        }

                        string folder = $"PATH{path}";
                        if (type is "PROGRAM" or "FULL") { Begin($"{folder} 프로그램"); Programs(zip, root, folder, path); }
                        if (type is "PCODE" or "FULL") { Begin($"{folder} P코드"); PCode(zip, root, folder); }
                        if (type is "PARAMETER" or "FULL") { Begin($"{folder} 파라미터"); NativeNc(zip, root, $"CNC_파라미터/{folder}/파라미터.txt", 2); }
                        if (type is "MACRO" or "FULL") { Begin($"{folder} 커스텀 변수"); NativeNc(zip, root, $"커스텀_변수/{folder}/커스텀_변수.txt", 4); }
                    }
                }
                if (type is "PMC" or "FULL") { Begin("PMC 파라미터"); Pmc(zip, root); }
            }
            finally
            {
                if (!Select(original))
                    throw new InvalidOperationException("CNC path restoration failed.");
            }

            if (!counts.Any(row => row.Count > 0))
                throw new InvalidOperationException(omissions.FirstOrDefault().Detail ?? "백업할 데이터가 없습니다.");

            using var report = OpenCsv(zip, root, "백업_결과.csv", "항목,상태,내용");
            if (type is "PCODE" or "FULL") report.WriteLine("P코드,FOCAS 조회 내보내기,CSV");
            foreach (var row in counts) report.WriteLine($"{row.Scope},저장 건수,{row.Count}");
            foreach (var row in omissions) report.WriteLine($"{row.Scope},누락,{row.Detail}");
        }
        return (stream.ToArray(), omissions.Count > 0);
    }

    private bool Select(short path) => Focas1.cnc_setpath(handle, path) == Focas1.EW_OK;

    private void Programs(ZipArchive zip, string root, string folder, short path)
    {
        string scope = $"프로그램/{folder}";
        var programs = reader.ListPrograms();
        if (!Select(path))
            throw new InvalidOperationException($"Cannot restore PATH{path} after listing.");
        var protection = reader.ReadProgram9000Protection();
        int saved = 0;
        using var csv = new StringWriter(CultureInfo.InvariantCulture);
        if (programs == null)
            omissions.Add((scope, "프로그램 목록 읽기 실패"));
        int total = programs?.Count ?? 0, index = 0;
        Report(0, 0, total);
        foreach (var program in programs ?? new())
        {
            Report((double)index / Math.Max(1, total), index, total);
            index++;
            bool protectedProgram = program.Number is >= 9000 and <= 9999 && protection != Program9000ProtectionState.Unprotected;
            string state = protectedProgram ? "보호 또는 보호 상태 확인 불가" : "읽기 실패";
            if (!protectedProgram && TimeAvailable)
            {
                int number = program.Number;
                if (CaptureNative(zip, root, $"{scope}/O{number:D4}.nc",
                    () => Focas1.cnc_upstart3(handle, 0, number, number), FocasUpload3.Read, Focas1.cnc_upend3))
                {
                    state = "저장";
                    saved++;
                }
            }
            if (protectedProgram) omissions.Add((scope, $"O{program.Number:D4} {state}"));
            else if (state != "저장" && !TimeAvailable)
                omissions.Add((scope, $"O{program.Number:D4} 시간 제한"));
            csv.WriteLine($"O{program.Number:D4},{state}");
        }
        Report(1, total, total);
        using var list = OpenCsv(zip, root, $"{scope}/프로그램목록.csv", "프로그램번호,상태");
        list.Write(csv.ToString());
        counts.Add((scope, saved));
    }

    private void PCode(ZipArchive zip, string root, string folder)
    {
        const int blockSize = 512;
        string scope = $"P코드_리스트/{folder}";
        using var file = OpenCsv(zip, root, $"{scope}/P코드.csv", "번호,값,상태");

        short ret = ReadPCodeInfo(handle, out var info);
        if (ret != 0)
        {
            omissions.Add((scope, $"지원 범위 확인 실패 EW={ret}"));
            return;
        }

        if (info.HighSpeedCount != 0)
            omissions.Add((scope, $"고속 사이클 변수 별도 영역 {info.HighSpeedCount}개 미지원"));

        var buffer = new double[blockSize];
        int saved = 0;
        int vacant = 0;
        var banks = new[] {
            (Start: 10000, Count: info.PrimaryCount, Capacity: 10000, Type: info.PrimaryType),
            (Start: 20000, Count: info.SecondaryCount, Capacity: 70000, Type: info.SecondaryType),
        };

        foreach (var bank in banks)
        {
            if (bank.Count == 0) continue;
            if (bank.Count < 0 || bank.Count > bank.Capacity || bank.Type is not (0 or 1))
            {
                omissions.Add((scope, $"P{bank.Start} 변수 영역 미지원 개수={bank.Count} 형식={bank.Type}"));
                continue;
            }

            int end = bank.Start + bank.Count - 1;
            for (int start = bank.Start; start <= end;)
            {
                if (!TimeAvailable)
                {
                    omissions.Add((scope, $"P{start}~P{end} 시간 제한"));
                    break;
                }

                int requested = Math.Min(blockSize, end - start + 1);
                uint returned = (uint)requested;
                ret = ReadPCodeBlock(handle, (uint)start, ref returned, 0, buffer);
                if (ret != 0 || returned == 0 || returned > requested)
                {
                    omissions.Add((scope, $"P{start}~P{start + requested - 1} 읽기 실패 EW={ret} 응답={returned}/{requested}"));
                    start += requested;
                    continue;
                }

                for (int i = 0; i < (int)returned; i++)
                {
                    int number = start + i;
                    double value = buffer[i];
                    if (BitConverter.DoubleToInt64Bits(value) == -1)
                    {
                        file.WriteLine($"P{number},,미설정");
                        vacant++;
                    }
                    else if (double.IsFinite(value))
                    {
                        file.WriteLine($"P{number},{value.ToString("R", CultureInfo.InvariantCulture)},저장");
                        saved++;
                    }
                    else
                    {
                        file.WriteLine($"P{number},,값 형식 오류");
                        omissions.Add((scope, $"P{number} 유효하지 않은 값"));
                    }
                }

                // FOCAS may return a shorter successful block. Resume at its actual end.
                start += (int)returned;
            }
        }

        counts.Add((scope, saved));
        counts.Add(($"{scope} 미설정 주소", vacant));
    }

    private delegate short ReadBlock(ushort session, ref int length, byte[] buffer);

    private void NativeNc(ZipArchive zip, string root, string file, short type)
    {
        CaptureNative(zip, root, file, () => Focas1.cnc_upstart3(handle, type, 0, 0),
            FocasUpload3.Read, Focas1.cnc_upend3);
    }

    private bool CaptureNative(ZipArchive zip, string root, string file, Func<short> start,
        ReadBlock read, Func<ushort, short> finish, Func<bool>? stateValid = null)
    {
        if (!TimeAvailable)
        {
            omissions.Add((file, "읽기 시간 제한"));
            return false;
        }

        short result = start();
        if (result != Focas1.EW_OK)
        {
            omissions.Add((file, $"FOCAS 출력 시작 실패 EW={result}"));
            return false;
        }

        using var data = new MemoryStream();
        var buffer = new byte[8192];
        bool eof = false;
        try
        {
            while (TimeAvailable && (stateValid?.Invoke() ?? true))
            {
                int length = buffer.Length;
                result = read(handle, ref length, buffer);
                if (result == (short)Focas1.focas_ret.EW_RESET)
                {
                    eof = true;
                    break;
                }
                if (result == (short)Focas1.focas_ret.EW_BUFFER || (result == Focas1.EW_OK && length == 0))
                {
                    Thread.Sleep(20);
                    continue;
                }
                if (result != Focas1.EW_OK || length < 0 || length > buffer.Length ||
                    data.Length + length > 32 * 1024 * 1024) break;
                data.Write(buffer, 0, length);
            }
        }
        finally
        {
            short end = finish(handle);
            if (end != Focas1.EW_OK)
            {
                omissions.Add((file, $"FOCAS 출력 종료 실패 EW={end}"));
                eof = false;
            }
        }

        // EW_RESET alone can also mean a reset. Require complete tape framing.
        var tape = data.GetBuffer().AsSpan(0, (int)data.Length);
        int last = tape.Length - 1;
        while (last >= 0 && tape[last] is (byte)'\r' or (byte)'\n' or (byte)' ' or (byte)'\t') last--;
        if (!eof || last < 1 || tape[0] != (byte)'%' || tape[last] != (byte)'%' ||
            !(stateValid?.Invoke() ?? true))
        {
            omissions.Add((file, $"FOCAS 원본 출력 미완료 EW={result}"));
            return false;
        }
        using var entry = zip.CreateEntry($"{root}/{file}").Open();
        data.WriteTo(entry);
        counts.Add((file, 1));
        return true;
    }

    private void Pmc(ZipArchive zip, string root)
    {
        const string scope = "PMC_파라미터";
        bool InEdit() => reader.ReadStatus() is { Aut: 3, Run: 0 };
        if (!InEdit())
        {
            omissions.Add((scope, "정지된 EDIT 모드 필요"));
            return;
        }

        int original = 0;
        int count = 4;
        int[] units = new int[count];
        short current = Focas1.pmc_get_current_pmc_unit(handle, ref original);
        short listed = Focas1.pmc_get_pmc_unit_types(handle, units, ref count);
        if (current != Focas1.EW_OK || listed != Focas1.EW_OK || count < 1 || count > units.Length ||
            !units.Take(count).Any(unit => unit is 1 or 2 or 3 or 9))
        {
            omissions.Add((scope, $"PMC 유닛 확인 불가 EW={current}/{listed}"));
            return;
        }

        try
        {
            foreach (int unit in units.Take(count).Where(unit => unit is 1 or 2 or 3 or 9).Distinct())
            {
                short result = Focas1.pmc_select_pmc_unit(handle, unit);
                if (result != Focas1.EW_OK)
                {
                    omissions.Add(($"{scope}/PMC{unit}", $"유닛 선택 실패 EW={result}"));
                    continue;
                }
                CaptureNative(zip, root, $"{scope}/PMC{unit}/PMC{unit}.txt",
                    () => InEdit() ? Focas1.pmc_rdprmstart(handle) : (short)Focas1.focas_ret.EW_MODE,
                    ReadPmcTape, Focas1.pmc_rdprmend, InEdit);
            }
        }
        finally
        {
            if (Focas1.pmc_select_pmc_unit(handle, original) != Focas1.EW_OK)
                throw new InvalidOperationException("PMC unit restoration failed.");
        }
    }

    private void Sram(ZipArchive zip, string root)
    {
        bool InEmergency() => reader.ReadStatus() is { IsEmergency: true, Run: 0 };
        if (!InEmergency())
            throw new InvalidOperationException("SRAM 백업은 현장에서 비상정지 상태를 확인해야 합니다.");

        var info = new Focas1.ODBSINFO();
        short result = Focas1.cnc_getsraminfo(handle, info);
        if (result != Focas1.EW_OK || info.sramnum is < 1 or > 8)
            throw new InvalidOperationException($"SRAM 원본 파일 정보 조회 실패 EW={result}.");

        var sets = new[] { info.info.info1, info.info.info2, info.info.info3, info.info.info4,
            info.info.info5, info.info.info6, info.info.info7, info.info.info8 }.Take(info.sramnum).ToArray();
        if (sets.Sum(set => (long)set.sramsize) > 64 * 1024 * 1024)
            throw new InvalidOperationException("SRAM 백업 크기 한도를 초과합니다.");

        var fileNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var set in sets)
        {
            int size = set.sramsize;
            int divisions = set.divnumber;
            string[] names = [set.fname1, set.fname2, set.fname3, set.fname4, set.fname5, set.fname6];
            if (size <= 0 || divisions < 1 || divisions > names.Length || size % divisions != 0 ||
                string.IsNullOrWhiteSpace(set.sramname))
                throw new InvalidOperationException("SRAM 파일 분할 정보가 올바르지 않습니다.");
            var selected = names.Take(divisions).Select(name => name.Trim()).ToArray();
            if (selected.Any(name => !System.Text.RegularExpressions.Regex.IsMatch(name, @"\A[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?\z") ||
                !fileNames.Add(name)))
                throw new InvalidOperationException("SRAM 파일 이름이 올바르지 않습니다.");

            if (!TimeAvailable || !InEmergency())
                throw new InvalidOperationException("SRAM 읽기 조건이 변경됐습니다.");
            result = StartSram(handle, set.sramname.Trim());
            if (result != Focas1.EW_OK)
                throw new InvalidOperationException($"SRAM 읽기 시작 실패 EW={result}.");
            using var data = new MemoryStream(size);
            var buffer = new byte[8192];
            short state = 1;
            try
            {
                while (state == 1 && TimeAvailable && InEmergency())
                {
                    int length = Math.Min(buffer.Length, size - (int)data.Length);
                    if (length <= 0) break;
                    result = ReadSram(handle, out state, buffer, ref length);
                    if (result == (short)Focas1.focas_ret.EW_BUFFER)
                    {
                        state = 1;
                        Thread.Sleep(20);
                        continue;
                    }
                    if (result != Focas1.EW_OK || length <= 0 || length > buffer.Length || data.Length + length > size)
                        throw new InvalidOperationException($"SRAM 읽기 실패 EW={result}.");
                    data.Write(buffer, 0, length);
                }
            }
            finally
            {
                short end = Focas1.cnc_sramgetend(handle);
                if (end != Focas1.EW_OK)
                    throw new InvalidOperationException($"SRAM 읽기 종료 실패 EW={end}.");
            }
            if (state != 0 || data.Length != size || !InEmergency())
                throw new InvalidOperationException("SRAM 데이터 길이 또는 완료 상태가 일치하지 않습니다.");

            int fileSize = size / divisions;
            for (int i = 0; i < divisions; i++)
            {
                using var entry = zip.CreateEntry($"{root}/SRAM/{selected[i]}").Open();
                entry.Write(data.GetBuffer(), i * fileSize, fileSize);
            }
            counts.Add(("SRAM", divisions));
        }
    }

    [DllImport("FWLIB64.dll", EntryPoint = "pmc_rdpmcparam")]
    private static extern short ReadPmcTape(ushort handle, ref int length, [Out] byte[] buffer);

    [DllImport("FWLIB64.dll", EntryPoint = "cnc_sramgetstart", CharSet = CharSet.Ansi)]
    private static extern short StartSram(ushort handle, [MarshalAs(UnmanagedType.LPStr)] string name);

    [DllImport("FWLIB64.dll", EntryPoint = "cnc_sramget")]
    private static extern short ReadSram(ushort handle, out short state, [Out] byte[] buffer, ref int length);

    private static StreamWriter OpenCsv(ZipArchive zip, string root, string file, string header)
    {
        var writer = new StreamWriter(zip.CreateEntry($"{root}/{file}").Open(), new UTF8Encoding(true));
        writer.WriteLine(header);
        return writer;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PCodeInfo
    {
        public int PrimaryCount;
        public int SecondaryCount;
        public int HighSpeedCount;
        public short PrimaryType;
        public short SecondaryType;
        public short HighSpeedType;
    }

    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdpmacroinfo2")]
    private static extern short ReadPCodeInfo(ushort handle, out PCodeInfo info);

    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdpmacror2")]
    private static extern short ReadPCodeBlock(ushort handle, uint start, ref uint count, ushort type, [Out] double[] values);


}
