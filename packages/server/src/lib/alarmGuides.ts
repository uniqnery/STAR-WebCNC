// 알람 조치 목록 — 엑셀 양식 읽기·쓰기, 줄 검사, 알람 대조.
// 장비 알람(EX·MC 등 매뉴얼)은 템플릿별 목록, FANUC 알람은 공통 목록 1개에 둔다.
// 대조 순서: 장비 템플릿 목록(구분+번호) → 공통 목록(구분+번호, 적용 컨트롤러가 맞을 때) → 미등록.

import ExcelJS from 'exceljs';

export const COMMON_SCOPE = 'common';
export const MAX_GUIDE_ROWS = 5000;
export const MAX_FIELD_LENGTH = 2000;

/** 구분 코드와 설명 (작성 안내 시트·고르기 목록에 쓴다). */
export const ALARM_CATEGORIES: Array<[string, string]> = [
  ['EX', '장비 알람 (PMC 외부 알람, 보통 1000번대) — 장비 매뉴얼'],
  ['MC', '매크로 알람 (#3000, 보통 3000번대) — 장비 매뉴얼'],
  ['OP', '운영자 메시지 (보통 2000번대, 화면의 MSG 번호) — 장비 매뉴얼'],
  ['PS', '프로그램·조작 알람'],
  ['SV', '서보 알람'],
  ['OT', '오버트래블 알람'],
  ['OH', '과열 알람'],
  ['SR', '시리얼 스핀들 알람'],
  ['SP', '스핀들 알람'],
  ['SW', '파라미터 쓰기 허용 등 스위치 알람'],
  ['PW', '전원 재투입 필요 알람'],
  ['IO', '메모리·파일 I/O 알람'],
  ['DS', '데이터 서버·기타 알람'],
  ['IE', 'I/O Link 알람'],
  ['BG', '백그라운드 편집 알람'],
  ['SN', '시리얼 통신 알람'],
  ['PC', 'PMC 시스템 알람'],
];
const CATEGORY_SET = new Set(ALARM_CATEGORIES.map(([code]) => code));
export const SEVERITIES = ['낮음', '보통', '높음'] as const;

export type GuideKind = 'template' | 'common';

export interface AlarmGuideRow {
  category: string;
  alarmNo: number;
  nameOriginal: string;
  nameKo: string;
  cause: string;
  operatorAction: string;
  maintenanceAction: string;
  resetMethod: string;
  severity: string;
  manualRef: string;
  note: string;
  controllers: string; // 공통 목록만. 비우면 모든 컨트롤러
}

type TextField = Exclude<keyof AlarmGuideRow, 'category' | 'alarmNo'>;

/** 엑셀 열 (순서 = 양식 순서). controllers는 공통 양식에만 있다. */
export const GUIDE_COLUMNS: Array<{ key: keyof AlarmGuideRow; header: string; width: number; commonOnly?: boolean }> = [
  { key: 'category', header: '구분', width: 8 },
  { key: 'alarmNo', header: '번호', width: 10 },
  { key: 'nameOriginal', header: '알람명(원문)', width: 32 },
  { key: 'nameKo', header: '알람명(한글)', width: 26 },
  { key: 'cause', header: '원인', width: 36 },
  { key: 'operatorAction', header: '작업자 조치', width: 44 },
  { key: 'maintenanceAction', header: '정비 조치', width: 44 },
  { key: 'resetMethod', header: '해제 방법', width: 16 },
  { key: 'severity', header: '중요도', width: 8 },
  { key: 'manualRef', header: '매뉴얼 쪽수', width: 12 },
  { key: 'note', header: '비고', width: 24 },
  { key: 'controllers', header: '적용 컨트롤러', width: 18, commonOnly: true },
];
const columnsFor = (kind: GuideKind) => GUIDE_COLUMNS.filter(c => kind === 'common' || !c.commonOnly);
const headerKey = (text: string) => text.replace(/\s+/g, '').toLowerCase();

/**
 * 번호 칸을 읽는다. "EX1002", "EX 1002", "EX-1002", "1002", 숫자 모두 받는다.
 * 앞의 영문은 구분으로 돌려준다.
 */
export function parseAlarmNumber(raw: string): { category?: string; alarmNo: number } | null {
  const text = raw.trim().toUpperCase();
  const match = /^([A-Z]{2})?[\s-]*0*(\d{1,6})$/.exec(text);
  if (!match) return null;
  const alarmNo = Number(match[2]);
  if (!Number.isInteger(alarmNo) || alarmNo > 999999) return null;
  return { category: match[1], alarmNo };
}

export const guideKey = (category: string, alarmNo: number) => `${category}|${alarmNo}`;
export const guideLabel = (category: string, alarmNo: number) => `${category}${String(alarmNo).padStart(4, '0')}`;

/** 엑셀 칸 값을 글자로 바꾼다(서식 있는 글자·수식·하이퍼링크 포함). */
export function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) return value.richText.map(part => part.text).join('');
    if ('text' in value && typeof value.text === 'string') return value.text;
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
  }
  return '';
}

export interface GuideRowError { row: number; message: string }

/**
 * 표에서 읽은 줄들을 검사한다. rows의 row는 엑셀 줄 번호(머리글 다음 2부터).
 * 줄마다 문제가 있으면 errors에 모으고 나머지 줄은 계속 본다.
 */
export function validateGuideRows(input: Array<{ row: number; values: Partial<Record<keyof AlarmGuideRow, string>> }>, kind: GuideKind):
  { rows: AlarmGuideRow[]; errors: GuideRowError[] } {
  const errors: GuideRowError[] = [];
  const rows: AlarmGuideRow[] = [];
  const seen = new Map<string, number>();
  for (const { row, values } of input) {
    const text = (key: keyof AlarmGuideRow) => (values[key] ?? '').replace(/\r\n/g, '\n').trim();
    if (!columnsFor(kind).some(c => text(c.key))) continue; // 빈 줄
    const fail = (message: string) => errors.push({ row, message });
    const parsed = parseAlarmNumber(text('alarmNo'));
    if (!parsed) { fail(`번호가 올바르지 않습니다: "${text('alarmNo')}" (예: 1002, EX1002)`); continue; }
    const written = text('category').toUpperCase();
    if (written && parsed.category && written !== parsed.category) { fail(`구분(${written})과 번호 앞 구분(${parsed.category})이 다릅니다.`); continue; }
    const category = written || parsed.category || '';
    if (!category) { fail('구분을 입력하세요 (예: EX, PS).'); continue; }
    if (!CATEGORY_SET.has(category)) { fail(`구분이 올바르지 않습니다: ${category}`); continue; }
    const severity = text('severity');
    if (severity && !(SEVERITIES as readonly string[]).includes(severity)) { fail(`중요도는 ${SEVERITIES.join('·')} 중 하나이거나 비워 둡니다.`); continue; }
    const fields = {} as Record<TextField, string>;
    let tooLong: string | null = null;
    for (const column of GUIDE_COLUMNS) {
      if (column.key === 'category' || column.key === 'alarmNo') continue;
      const value = kind === 'common' || !column.commonOnly ? text(column.key) : '';
      if (value.length > MAX_FIELD_LENGTH) tooLong = column.header;
      fields[column.key as TextField] = value;
    }
    if (tooLong) { fail(`${tooLong} 칸은 ${MAX_FIELD_LENGTH}자까지입니다.`); continue; }
    if (!fields.nameOriginal && !fields.nameKo && !fields.operatorAction && !fields.maintenanceAction) {
      fail('알람명 또는 조치 내용을 하나 이상 입력하세요.'); continue;
    }
    const key = guideKey(category, parsed.alarmNo);
    const first = seen.get(key);
    if (first !== undefined) { fail(`${guideLabel(category, parsed.alarmNo)}이(가) ${first}번째 줄과 중복입니다.`); continue; }
    seen.set(key, row);
    rows.push({ category, alarmNo: parsed.alarmNo, ...fields });
  }
  if (rows.length > MAX_GUIDE_ROWS) errors.push({ row: 0, message: `한 목록은 ${MAX_GUIDE_ROWS}줄까지입니다.` });
  return { rows, errors };
}

/** 엑셀 파일을 읽어 검사한다. "알람목록" 시트(없으면 첫 시트), 1번째 줄 머리글. */
export async function readGuideWorkbook(buffer: Buffer, kind: GuideKind): Promise<{ rows: AlarmGuideRow[]; errors: GuideRowError[] }> {
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(buffer as unknown as ArrayBuffer); }
  catch { return { rows: [], errors: [{ row: 0, message: '엑셀(.xlsx) 파일을 읽을 수 없습니다.' }] }; }
  const sheet = workbook.getWorksheet('알람목록') ?? workbook.worksheets[0];
  if (!sheet) return { rows: [], errors: [{ row: 0, message: '시트가 없습니다.' }] };
  const columnOf = new Map<keyof AlarmGuideRow, number>();
  const wanted = new Map(columnsFor(kind).map(c => [headerKey(c.header), c.key]));
  sheet.getRow(1).eachCell((cell, col) => {
    const key = wanted.get(headerKey(cellText(cell.value)));
    if (key && !columnOf.has(key)) columnOf.set(key, col);
  });
  const missing = ['구분', '번호'].filter(h => !columnOf.has(wanted.get(headerKey(h))!));
  if (missing.length) return { rows: [], errors: [{ row: 1, message: `머리글에 ${missing.join('·')} 열이 없습니다. 양식 파일을 받아 쓰세요.` }] };
  if (sheet.rowCount - 1 > MAX_GUIDE_ROWS * 2) return { rows: [], errors: [{ row: 0, message: `줄이 너무 많습니다 (최대 ${MAX_GUIDE_ROWS}).` }] };
  const input: Array<{ row: number; values: Partial<Record<keyof AlarmGuideRow, string>> }> = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const values: Partial<Record<keyof AlarmGuideRow, string>> = {};
    for (const [key, col] of columnOf) values[key] = cellText(row.getCell(col).value);
    input.push({ row: r, values });
  }
  return validateGuideRows(input, kind);
}

/** 양식(rows가 비면 빈 양식) 또는 내보내기 엑셀을 만든다. */
export async function writeGuideWorkbook(kind: GuideKind, rows: AlarmGuideRow[], title: string): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Smart Thinking Pro';
  const columns = columnsFor(kind);
  const sheet = workbook.addWorksheet('알람목록', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns.map(c => ({ header: c.header, key: c.key, width: c.width }));
  const header = sheet.getRow(1);
  header.height = 22;
  header.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0C2752' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  for (const row of rows) {
    sheet.addRow(Object.fromEntries(columns.map(c => [c.key, c.key === 'alarmNo' ? row.alarmNo : row[c.key]])));
  }
  const lastRow = Math.max(rows.length + 1, 1000);
  const categoryCol = sheet.getColumn('category').letter;
  const severityCol = sheet.getColumn('severity').letter;
  for (let r = 2; r <= lastRow; r++) {
    const row = sheet.getRow(r);
    row.alignment = { vertical: 'top', wrapText: true };
    sheet.getCell(`${categoryCol}${r}`).dataValidation = {
      type: 'list', allowBlank: true, formulae: [`"${ALARM_CATEGORIES.map(([code]) => code).join(',')}"`],
      showErrorMessage: true, errorTitle: '구분', error: '작성 안내 시트의 구분 코드 중에서 고르세요.',
    };
    sheet.getCell(`${severityCol}${r}`).dataValidation = {
      type: 'list', allowBlank: true, formulae: [`"${SEVERITIES.join(',')}"`],
    };
  }
  sheet.getColumn('alarmNo').numFmt = '@';

  const guide = workbook.addWorksheet('작성 안내');
  guide.columns = [{ width: 18 }, { width: 90 }];
  const lines: Array<[string, string]> = [
    [title, ''],
    ['', ''],
    ['작성 방법', '"알람목록" 시트에 한 줄에 알람 하나씩 적습니다. 머리글(1번째 줄)은 바꾸지 마세요.'],
    ['', '칸 안에서 줄을 바꾸려면 Alt+Enter를 누릅니다. 조치 순서가 화면에 그대로 보입니다.'],
    ['', '빈 줄은 건너뜁니다. 같은 구분·번호가 두 번 있으면 가져오기 때 알려 줍니다.'],
    ['', '가져오기는 이 파일 내용으로 목록 전체를 바꿉니다. 현장 메모는 지워지지 않습니다.'],
    ['', ''],
    ['구분', '알람 화면의 앞 글자입니다 (예: EX1002 → 구분 EX, 번호 1002).'],
    ['번호', '숫자만 쓰거나 EX1002처럼 구분을 붙여 써도 됩니다. 앞의 0은 없어도 됩니다.'],
    ['알람명(원문)', '매뉴얼·CNC 화면의 알람 문구'],
    ['알람명(한글)', '작업자가 알아보기 쉬운 이름'],
    ['원인', '알람이 나는 원인'],
    ['작업자 조치', '작업자가 현장에서 바로 할 조치 (순서대로)'],
    ['정비 조치', '정비 담당자가 할 점검·수리'],
    ['해제 방법', 'RESET, 전원 재투입 등'],
    ['중요도', `${SEVERITIES.join(' / ')} 중에서 고르거나 비워 둡니다.`],
    ['매뉴얼 쪽수', '참고할 매뉴얼 쪽 (예: 4-12)'],
  ];
  if (kind === 'common') lines.push(['적용 컨트롤러', '비우면 모든 컨트롤러. 특정 컨트롤러만이면 쉼표로 적습니다 (예: 0i-F, 31i-B).']);
  lines.push(['', ''], ['구분 코드', '설명']);
  for (const [code, text] of ALARM_CATEGORIES) lines.push([code, text]);
  for (const line of lines) guide.addRow(line).alignment = { vertical: 'top', wrapText: true };
  guide.getRow(1).font = { bold: true, size: 14 };
  guide.getColumn(1).font = { bold: true };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** "0i-F, 31i-B" 중 하나가 장비 컨트롤러 이름에 들어 있으면 적용. 비우면 모두 적용. */
export function controllerMatches(controllers: string, seriesName: string): boolean {
  const list = controllers.split(/[,/;\n]/).map(s => s.replace(/\s+/g, '').toLowerCase()).filter(Boolean);
  if (!list.length) return true;
  const series = seriesName.replace(/\s+/g, '').toLowerCase();
  return list.some(item => series.includes(item));
}

export interface GuideCandidate extends AlarmGuideRow { scopeKey: string }

/**
 * 알람에 맞는 조치 항목을 찾는다. 구분을 모르면(예전 기록) 번호가 하나뿐일 때만 번호로 찾는다.
 */
export function matchGuide(candidates: GuideCandidate[], templateScope: string | null, seriesName: string,
  category: string | undefined, alarmNo: number): { guide: GuideCandidate; source: GuideKind } | null {
  const scopes: Array<[string, GuideKind]> = [];
  if (templateScope) scopes.push([templateScope, 'template']);
  scopes.push([COMMON_SCOPE, 'common']);
  for (const [scope, source] of scopes) {
    const usable = candidates.filter(c => c.scopeKey === scope && c.alarmNo === alarmNo
      && (source === 'template' || controllerMatches(c.controllers, seriesName)));
    const found = category ? usable.find(c => c.category === category) : usable.length === 1 ? usable[0] : undefined;
    if (found) return { guide: found, source };
  }
  return null;
}
