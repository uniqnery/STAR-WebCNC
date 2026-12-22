using System.Diagnostics;

namespace StarWebCNC.Agent.Collectors;

/// <summary>
/// 조작 직후 화면용 PMC(램프·인터록) 빠른 읽기.
/// 장비 상태를 바꾸는 조작 명령을 처리하면 바로 한 번 읽고, 정해진 시간 동안 빠른 주기로 읽은 뒤 평소 주기로 돌아간다.
/// 시간 값은 Stopwatch 타임스탬프를 쓴다.
/// </summary>
public sealed class PmcMonitorBoost
{
    private static readonly HashSet<string> BoostCommands = new(StringComparer.OrdinalIgnoreCase)
    {
        "PMC_WRITE", "WRITE_MDI", "CYCLE_START", "FEED_HOLD", "RESET", "START", "STOP",
        "SEARCH_PROGRAM", "REWIND", "REWIND_PROGRAM",
    };

    private readonly TimeSpan _normal;
    private readonly TimeSpan _fast;
    private readonly TimeSpan _duration;
    private long _until;
    private bool _immediate;

    public PmcMonitorBoost(TimeSpan normal, TimeSpan fast, TimeSpan duration)
    {
        _normal = normal;
        _fast = fast < normal ? fast : normal;
        _duration = duration > TimeSpan.Zero ? duration : TimeSpan.Zero;
    }

    public static bool IsBoostCommand(string? command) => command != null && BoostCommands.Contains(command);

    /// <summary>명령 처리가 끝난 뒤 호출한다. 조작 명령이면 바로 읽기와 빠른 주기를 켠다.</summary>
    public void OnCommandExecuted(string? command, long now)
    {
        if (_duration == TimeSpan.Zero || !IsBoostCommand(command)) return;
        _until = now + (long)(_duration.TotalSeconds * Stopwatch.Frequency);
        _immediate = true;
    }

    public bool IsBoosted(long now) => _until != 0 && now < _until;

    /// <summary>지금 적용할 화면용 PMC 읽기 주기</summary>
    public TimeSpan Interval(long now) => IsBoosted(now) ? _fast : _normal;

    /// <summary>조작 직후 한 번 바로 읽어야 하면 true를 돌려주고 표시를 지운다.</summary>
    public bool ConsumeImmediate()
    {
        if (!_immediate) return false;
        _immediate = false;
        return true;
    }
}
