using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Extensions.Logging;
using StarWebCNC.Agent.Configuration;
using StarWebCNC.Agent.Mqtt;

namespace StarWebCNC.Agent.Focas;

/// <summary>
/// Reads the operator messages the CNC is showing (PMC external messages and macro messages) as the CNC's own text,
/// so no message has to be registered in a template.
/// It runs on its own thread with its own FOCAS handle: a call that waits inside the library (seen with
/// cnc_rdopmsg3 while a #3006 macro message waits) stalls only this reader, never the main FOCAS loop.
/// Every CNC path is read (macro messages belong to the path whose program raised them) and the results are
/// merged: the same type, number and text shown on several paths is kept once, with the first path it was seen on.
/// </summary>
public sealed class OperatorMessageReader : IDisposable
{
    private const int EntryText = 256, EntrySize = 6 + EntryText, Slots = 5;
    private const int SmallText = 64, SmallSize = 6 + SmallText;
    private static readonly TimeSpan PollInterval = TimeSpan.FromMilliseconds(500);
    private static readonly TimeSpan StallAfter = TimeSpan.FromSeconds(3);
    // FANUC message text is ASCII or Shift-JIS; the code page provider is registered before first use.
    private static readonly Lazy<Encoding> TextEncoding = new(() => { Encoding.RegisterProvider(CodePagesEncodingProvider.Instance); return Encoding.GetEncoding(932); });

    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdopmsg3")]
    private static extern short ReadAll(ushort handle, short type, ref short count, [Out] byte[] buffer);
    [DllImport("FWLIB64.dll", EntryPoint = "cnc_rdopmsg2")]
    private static extern short ReadSmall(ushort handle, short type, short length, [Out] byte[] buffer);

    private readonly ILogger _logger;
    private readonly CncConnectionSettings _cnc;
    private readonly CancellationTokenSource _stop = new();
    private Thread? _thread;
    private IReadOnlyList<OperatorMsgData>? _messages;
    private long _callStarted;
    private bool _stallLogged;

    public OperatorMessageReader(ILogger logger, CncConnectionSettings cnc) { _logger = logger; _cnc = cnc; }

    /// <summary>Messages now on the CNC screen, or null while unknown (not connected yet, read failing or stalled).</summary>
    public IReadOnlyList<OperatorMsgData>? Messages
    {
        get
        {
            long started = Interlocked.Read(ref _callStarted);
            if (started != 0 && Stopwatch.GetElapsedTime(started) > StallAfter)
            {
                if (!_stallLogged) { _stallLogged = true; _logger.LogWarning("[OPMSG] read has not returned for {Sec}s; messages unknown until it does", StallAfter.TotalSeconds); }
                return null;
            }
            return Volatile.Read(ref _messages);
        }
    }

    public void Start()
    {
        if (_thread != null) return;
        _thread = new Thread(Run) { IsBackground = true, Name = "FOCAS operator messages" };
        _thread.Start();
    }

    private void Run()
    {
        var token = _stop.Token;
        while (!token.IsCancellationRequested)
        {
            FocasDllPreloader.EnsureLoaded();
            short ret = FocasConnect3.Connect(_cnc.IpAddress, (ushort)_cnc.Port, _cnc.TimeoutSeconds, out ushort handle);
            if (ret != Focas1.EW_OK)
            {
                Volatile.Write(ref _messages, null);
                token.WaitHandle.WaitOne(TimeSpan.FromSeconds(30));
                continue;
            }
            int paths = 1;
            try { if (Focas1.cnc_getpath(handle, out short _, out short max) == Focas1.EW_OK) paths = Math.Clamp((int)max, 1, 10); } catch { }
            _logger.LogInformation("[OPMSG] connected on its own FOCAS handle (paths={Paths})", paths);
            bool? full = null; // cnc_rdopmsg3 (256 chars) where supported, else cnc_rdopmsg2 (64 chars)
            int failures = 0;
            try
            {
                while (!token.IsCancellationRequested && failures < 5)
                {
                    var read = ReadAllPaths(handle, paths, ref full, out short code);
                    if (read == null)
                    {
                        failures++;
                        Volatile.Write(ref _messages, null);
                        _logger.LogWarning("[OPMSG] read failed ret={Ret} ({Failures}/5)", code, failures);
                    }
                    else
                    {
                        failures = 0;
                        Publish(read);
                    }
                    token.WaitHandle.WaitOne(PollInterval);
                }
            }
            finally { try { Focas1.cnc_freelibhndl(handle); } catch { } }
            Volatile.Write(ref _messages, null);
            if (!token.IsCancellationRequested) token.WaitHandle.WaitOne(TimeSpan.FromSeconds(10));
        }
    }

    private List<OperatorMsgData>? ReadAllPaths(ushort handle, int paths, ref bool? full, out short code)
    {
        code = Focas1.EW_OK;
        if (paths <= 1) return Read(handle, ref full, out code);
        var merged = new List<OperatorMsgData>();
        try
        {
            for (int path = 1; path <= paths; path++)
            {
                code = Focas1.cnc_setpath(handle, (short)path);
                if (code != Focas1.EW_OK) return null;
                var read = Read(handle, ref full, out code);
                if (read == null) return null;
                foreach (var m in read)
                {
                    if (merged.Any(x => x.MsgType == m.MsgType && x.Number == m.Number && x.Message == m.Message)) continue;
                    m.Path = path;
                    merged.Add(m);
                }
            }
        }
        finally { try { Focas1.cnc_setpath(handle, 1); } catch { } }
        return merged.OrderBy(m => m.MsgType).ThenBy(m => m.Number).ThenBy(m => m.Path).ToList();
    }

    private List<OperatorMsgData>? Read(ushort handle, ref bool? full, out short code)
    {
        Interlocked.Exchange(ref _callStarted, Stopwatch.GetTimestamp());
        try
        {
            if (full != false)
            {
                var buffer = new byte[EntrySize * Slots];
                short count = Slots;
                code = ReadAll(handle, -1, ref count, buffer);
                if (code == Focas1.EW_OK) { full = true; return Parse(buffer, EntryText, Math.Min((int)count, Slots)); }
                if (full == true) return null;
                full = false;
            }
            var small = new byte[SmallSize * Slots];
            code = ReadSmall(handle, -1, (short)small.Length, small);
            return code == Focas1.EW_OK ? Parse(small, SmallText, Slots) : null;
        }
        finally
        {
            Interlocked.Exchange(ref _callStarted, 0);
            if (_stallLogged) { _stallLogged = false; _logger.LogInformation("[OPMSG] read returned again"); }
        }
    }

    private static List<OperatorMsgData> Parse(byte[] buffer, int textLength, int slots)
    {
        var list = new List<OperatorMsgData>();
        int size = 6 + textLength;
        for (int i = 0; i < slots; i++)
        {
            int at = i * size;
            short number = BitConverter.ToInt16(buffer, at), type = BitConverter.ToInt16(buffer, at + 2), length = BitConverter.ToInt16(buffer, at + 4);
            // datano -1 marks an empty slot; the 0i-F leaves leftover bytes and a non-zero length in it.
            if (number == -1 || length <= 0) continue;
            int bytes = Math.Min(length, textLength), end = Array.IndexOf(buffer, (byte)0, at + 6, bytes);
            if (end >= 0) bytes = end - (at + 6);
            // Control characters never belong in a CNC message; the server's JSON store also rejects NUL.
            var text = new string(TextEncoding.Value.GetString(buffer, at + 6, bytes).Where(c => !char.IsControl(c)).ToArray()).Trim();
            if (text.Length == 0) continue;
            list.Add(new OperatorMsgData { Number = number, MsgType = type, Message = text });
        }
        return list.OrderBy(m => m.MsgType).ThenBy(m => m.Number).ToList();
    }

    private void Publish(List<OperatorMsgData> now)
    {
        var before = Volatile.Read(ref _messages);
        string Key(OperatorMsgData m) => $"{m.Path}/{m.MsgType}/{m.Number}/{m.Message}";
        if (before != null && before.Select(Key).SequenceEqual(now.Select(Key))) return;
        var previous = before?.Select(Key).ToHashSet() ?? new HashSet<string>();
        var current = now.Select(Key).ToHashSet();
        foreach (var m in now.Where(m => !previous.Contains(Key(m))))
            _logger.LogInformation("[OPMSG] shown path={Path} type={Type} no={No} msg={Msg}", m.Path, m.MsgType, m.Number, m.Message);
        if (before != null)
            foreach (var m in before.Where(m => !current.Contains(Key(m))))
                _logger.LogInformation("[OPMSG] cleared type={Type} no={No} msg={Msg}", m.MsgType, m.Number, m.Message);
        Volatile.Write(ref _messages, now);
    }

    public void Dispose() { _stop.Cancel(); }
}
