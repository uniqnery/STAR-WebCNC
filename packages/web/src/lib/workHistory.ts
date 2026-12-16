import { formatCounter } from './countDisplay';

const dateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function formatWorkTimestamp(iso: string): { date: string; time: string } {
  const value = new Date(iso);
  if (!Number.isFinite(value.getTime())) return { date: '—', time: '—' };
  const parts = Object.fromEntries(dateTime.formatToParts(value).map(part => [part.type, part.value]));
  return { date: `${parts.year}.${parts.month}.${parts.day}`, time: `${parts.hour}:${parts.minute}:${parts.second}` };
}

export function describeWorkActivity(action: string, detail?: string | null): string {
  const label = action
    .replace(/\b(?:PMC\s*)?[A-Z]\d+\.[0-7]\b/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\bWORK[ _-]*LIGHT\b/gi, '워크라이트')
    .replace(/\bCYCLE[ _-]+START\b/gi, '사이클 시작')
    .replace(/\bFEED[ _-]+HOLD\b/gi, '이송 일시정지')
    .replace(/\bRESET\b/gi, '리셋')
    .replace(/\s+/g, ' ').trim()
    .replace(/^조작 조작/, '조작')
    .replace(/ 조작 실행(?=\s|$)/, ' 조작');
  if (!detail) return label || '조작';

  if (/^(오프셋|카운터|공구수명) 수정/.test(label)) {
    const target = detail.match(/(?:공구|오프셋)\s*(\d+)\s*\/\s*([XYZR])\b/i);
    const final = detail.match(/최종\s+([+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i);
    const before = detail.match(/이전\s+([+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i);
    const outcome = label.match(/ (실패|결과 확인 불가)$/)?.[0] ?? '';
    const readable = target && label.startsWith('오프셋')
      ? `오프셋 ${target[1]}번 ${target[2].toUpperCase()}값 변경${outcome}`
      : label;
    const formatValue = (rawValue: string) => {
      const value = Number(rawValue);
      if (!Number.isFinite(value)) return '—';
      return label.startsWith('오프셋') ? value.toFixed(4) : formatCounter(value);
    };
    return final ? `${readable} · ${before ? `${formatValue(before[1])} → ` : ''}${formatValue(final[1])}` : readable;
  }

  if (/프로그램 (선택|전송)/.test(label)) {
    const program = detail.match(/^\s*(O\d+)(?:\.nc)?(?=\s|$)/i)?.[1];
    if (program) return `${label} · ${program.toUpperCase()}`;
  }

  return label || '조작';
}
