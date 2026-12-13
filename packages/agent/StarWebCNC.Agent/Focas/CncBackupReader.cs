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

    public (byte[] Bytes, bool Partial) Create(string type, string fileName)
    {
        if (type is not ("PROGRAM" or "PCODE" or "PARAMETER" or "MACRO" or "PMC" or "FULL"))
            throw new ArgumentException("Unsupported backup type", nameof(type));

        var root = Path.GetFileNameWithoutExtension(fileName);
        if (string.IsNullOrWhiteSpace(root) || root is "." or ".." || root.Contains('/') || root.Contains('\\'))
            throw new ArgumentException("Invalid archive name", nameof(fileName));

        using var stream = new MemoryStream();
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: true))
        {
            if (Focas1.cnc_getpath(handle, out short original, out short maximum) != Focas1.EW_OK || maximum < 1)
                throw new InvalidOperationException("CNC path discovery failed.");
            try
            {
                if (type != "PMC")
                {
                    for (short path = 1; path <= maximum; path++)
                    {
                        if (!Select(path))
                        {
                            omissions.Add(($"PATH{path}", "경로 선택 실패"));
                            continue;
                        }

                        string folder = $"PATH{path}";
                        if (type is "PROGRAM" or "FULL") Programs(zip, root, folder, path);
                        if (type is "PCODE" or "FULL") PCode(zip, root, folder);
                        if (type is "PARAMETER" or "FULL") Parameters(zip, root, folder);
                        if (type is "MACRO" or "FULL") Macros(zip, root, folder);
                    }
                }
                if (type is "PMC" or "FULL") Pmc(zip, root);
            }
            finally
            {
                if (!Select(original))
                    throw new InvalidOperationException("CNC path restoration failed.");
            }

            using var report = OpenCsv(zip, root, "백업_결과.csv", "항목,상태,내용");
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
        foreach (var program in programs ?? new())
        {
            bool protectedProgram = program.Number is >= 9000 and <= 9999 && protection != Program9000ProtectionState.Unprotected;
            string state = protectedProgram ? "보호 또는 보호 상태 확인 불가" : "읽기 실패";
            if (!protectedProgram && TimeAvailable)
            {
                string? content = reader.TryDownloadProgram(program.Number, path);
                if (!Select(path))
                    throw new InvalidOperationException($"Cannot restore PATH{path} after program read.");
                if (content != null)
                {
                    using var writer = new StreamWriter(zip.CreateEntry($"{root}/{scope}/O{program.Number:D4}.nc").Open());
                    writer.Write(content);
                    state = "저장";
                    saved++;
                }
            }
            if (state != "저장") omissions.Add((scope, $"O{program.Number:D4} {state}"));
            csv.WriteLine($"O{program.Number:D4},{state}");
        }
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

    private void Macros(ZipArchive zip, string root, string folder)
    {
        string scope = $"커스텀_변수/{folder}";
        using var file = OpenCsv(zip, root, $"{scope}/커스텀_변수.csv", "번호,원시값,소수점,상태");
        var info = new Focas1.ODBMVINF();
        short ret = Focas1.cnc_rdmacroinfo(handle, info);
        (int Start, int End)[] ranges = info.use_no2 switch
        {
            0 => [(100, 149), (500, 549)],
            1 => [(100, 199), (500, 999)],
            2 => [(100, 149), (200, 499), (500, 549)],
            3 => [(100, 499), (500, 999)],
            4 => [(100, 199), (500, 999)],
            5 => [(100, 499), (500, 999)],
            _ => [],
        };
        if (ret != 0 || ranges.Length == 0)
        {
            omissions.Add((scope, $"지원 변수 범위 확인 실패 EW={ret}"));
            return;
        }
        if (info.use_no2 is 4 or 5) omissions.Add((scope, "#98000~#98499 확장 범위 미지원"));
        var macro = new Focas1.ODBM();
        int saved = 0;
        foreach (var (start, end) in ranges)
        {
            for (int no = start; no <= end; no++)
            {
                if (!TimeAvailable)
                {
                    omissions.Add((scope, $"#{no}~#{end} 시간 제한"));
                    break;
                }
                ret = Focas1.cnc_rdmacro(handle, (short)no, 10, macro);
                if (ret != 0) omissions.Add((scope, $"#{no} EW={ret}"));
                saved += WriteVariable(file, no, ret, macro.mcr_val, macro.dec_val);
            }
        }
        counts.Add((scope, saved));
    }

    private static int WriteVariable(StreamWriter file, int no, short ret, int value, short decimals)
    {
        if (ret != 0)
        {
            file.WriteLine($"{no},,,EW={ret}");
            return 0;
        }
        file.WriteLine(value == int.MinValue && decimals == -1 ? $"{no},,,미설정" : $"{no},{value},{decimals},저장");
        return 1;
    }

    private void Parameters(ZipArchive zip, string root, string folder)
    {
        string scope = $"CNC_파라미터/{folder}";
        using var file = OpenCsv(zip, root, $"{scope}/파라미터.csv", "번호,축,속성,원시데이터_HEX,상태");
        var range = new Focas1.ODBPARANUM();
        if (Focas1.cnc_rdparanum(handle, range) != 0)
        {
            omissions.Add((scope, "파라미터 범위 확인 실패"));
            return;
        }

        int saved = 0;
        int seen = 0;
        var info = new Focas1.ODBPARAIF();
        short next = unchecked((short)range.para_min);
        var data = new byte[12];
        short axisCount = Focas1.MAX_AXIS;
        if (Focas1.cnc_rdaxisname(handle, ref axisCount, new Focas1.ODBAXISNAME()) != 0) axisCount = 0;
        short spindleCount = Focas1.MAX_AXIS;
        if (Focas1.cnc_rdspdlname(handle, ref spindleCount, new Focas1.ODBSPDLNAME()) != 0) spindleCount = 0;
        while (seen < range.total_no && TimeAvailable)
        {
            short ret = Focas1.cnc_rdparainfo(handle, next, 1, info);
            if (ret != 0 || info.info_no != 1) break;
            short no = info.info.info1.prm_no;
            int attr = (ushort)info.info.info1.prm_type;
            bool spindle = (attr & 256) != 0;
            bool axis = (attr & 4) != 0 || spindle;
            int number = (ushort)no;
            int count = spindle ? spindleCount : axis ? axisCount : 1;
            if (count < 1 || count > Focas1.MAX_AXIS)
                omissions.Add((scope, $"{number} 축·스핀들 범위 확인 실패"));
            else
            {
                int size = (attr & 3) switch { 0 or 1 => 1, 2 => 2, _ => (attr & 4096) != 0 ? 8 : 4 };
                for (int index = 0; index < count; index++)
                {
                    if (!TimeAvailable)
                    {
                        omissions.Add((scope, $"{number} 축 조회 시간 제한"));
                        break;
                    }
                    short unit = (short)(axis ? index + 1 : 0);
                    Array.Clear(data);
                    ret = ReadParameter(handle, no, unit, (short)(4 + size), data);
                    string raw = ret == 0 ? Convert.ToHexString(data.AsSpan(4, size)) : "";
                    file.WriteLine($"{number},{(spindle ? "SP" : "")}{unit},{attr},{raw},{(ret == 0 ? "저장" : $"EW={ret}")}");
                    if (ret == 0) saved++;
                    else omissions.Add((scope, $"{number}/{unit} EW={ret}"));
                }
            }
            seen++;
            if ((ushort)info.next_no <= (ushort)no || (ushort)info.next_no > range.para_max) break;
            next = info.next_no;
        }
        if (seen < range.total_no) omissions.Add((scope, $"목록 미완료 {seen}/{range.total_no}"));
        counts.Add((scope, saved));
    }

    private void Pmc(ZipArchive zip, string root)
    {
        foreach (var (code, label) in new[] { ("T", "T_타이머"), ("K", "K_킵릴레이"), ("C", "C_카운터"), ("D", "D_데이터테이블") })
        {
            string scope = $"PMC_파라미터/{label}";
            using var file = OpenCsv(zip, root, $"{scope}/{label}.csv", "주소,바이트값,상태");
            short area = (short)("TKCD".IndexOf(code, StringComparison.Ordinal) + 6);
            var info = new byte[2 + 64 * 6];
            short ret = ReadPmcInfo(handle, area, info);
            int length = BitConverter.ToInt16(info, 0);
            if (ret != 0 || length is < 1 or > 64)
            {
                omissions.Add((scope, $"주소 범위 확인 실패 EW={ret}"));
                continue;
            }

            int saved = 0;
            var block = new Focas1.IODBPMC0();
            for (int index = 0; index < length; index++)
            {
                int offset = 2 + index * 6;
                int start = BitConverter.ToUInt16(info, offset + 2);
                int end = BitConverter.ToUInt16(info, offset + 4);
                if (info[offset] != code[0] || end < start)
                {
                    omissions.Add((scope, "PMC 범위 데이터 불일치"));
                    continue;
                }
                for (int first = start; first <= end; first += 5)
                {
                    if (!TimeAvailable)
                    {
                        omissions.Add((scope, $"{first}~{end} 시간 제한"));
                        break;
                    }
                    int count = Math.Min(5, end - first + 1);
                    ret = Focas1.pmc_rdpmcrng(handle, area, 0, (ushort)first, (ushort)(first + count - 1), (ushort)(8 + count), block);
                    if (ret != 0 || block.cdata == null || block.cdata.Length < count)
                    {
                        omissions.Add((scope, $"{first}~{first + count - 1} EW={ret}"));
                        continue;
                    }
                    for (int i = 0; i < count; i++) file.WriteLine($"{code}{first + i},{block.cdata[i]},저장");
                    saved += count;
                }
            }
            counts.Add((scope, saved));
        }
        omissions.Add(("PMC_파라미터", "기본 PMC 유닛의 원시 바이트 기준 · 추가 유닛과 표기 단위 미검증"));
    }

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

    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdparam")]
    private static extern short ReadParameter(ushort handle, short number, short axis, short length, [Out] byte[] data);

    [DllImport("FWLIB64.dll", EntryPoint = "pmc_rdpmcinfo")]
    private static extern short ReadPmcInfo(ushort handle, short area, [Out] byte[] data);
}
