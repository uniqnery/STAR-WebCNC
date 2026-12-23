// CNC 알람 구분 — cnc_rdalmmsg2 type 코드를 화면·조치 목록에서 쓰는 구분 문자로 바꾼다.
// 에이전트 표에는 15(EX, 장비 외부 알람: PMC 1000번대)가 빠져 있어 "UNKNOWN"으로 오므로 서버에서 다시 계산한다.
const BY_TYPE_CODE: Record<number, string> = {
  0: 'SW', 1: 'PW', 2: 'IO', 3: 'PS', 4: 'OT', 5: 'OH', 6: 'SV', 7: 'SR',
  8: 'MC', 9: 'SP', 10: 'DS', 11: 'IE', 12: 'BG', 13: 'SN', 15: 'EX',
};

// 정해진 구분만 받는다. OP = 운영자 메시지(2000번대), PC = PMC 알람. 그 밖의 값(UNKNOWN, 알람 종류 ALARM 등)은 모르는 것으로 본다.
const KNOWN = new Set([...Object.values(BY_TYPE_CODE), 'OP', 'PC']);

/** 알 수 있으면 구분 문자, 모르면 undefined. */
export function alarmCategoryOf(typeCode?: number | null, category?: string | null): string | undefined {
  if (typeof typeCode === 'number' && BY_TYPE_CODE[typeCode]) return BY_TYPE_CODE[typeCode];
  const text = (category ?? '').trim().toUpperCase();
  return KNOWN.has(text) ? text : undefined;
}
