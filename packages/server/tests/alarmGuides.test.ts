import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { alarmCategoryOf } from '../src/lib/alarmCategory';
import {
  controllerMatches, matchGuide, parseAlarmNumber, readGuideWorkbook, validateGuideRows, writeGuideWorkbook,
  type AlarmGuideRow, type GuideCandidate,
} from '../src/lib/alarmGuides';
import { diffGuides } from '../src/lib/alarmGuideStore';

const row = (patch: Partial<AlarmGuideRow>): AlarmGuideRow => ({
  category: 'EX', alarmNo: 1002, nameOriginal: 'BAR FEEDER ALARM', nameKo: '바 피더 알람', cause: '', operatorAction: '바 피더 확인',
  maintenanceAction: '', resetMethod: 'RESET', severity: '보통', manualRef: '', note: '', controllers: '', ...patch,
});

describe('알람 구분', () => {
  it('구분 코드 15는 EX(장비 알람), UNKNOWN·빈 값은 모름', () => {
    expect(alarmCategoryOf(15, 'UNKNOWN')).toBe('EX');
    expect(alarmCategoryOf(3, undefined)).toBe('PS');
    expect(alarmCategoryOf(undefined, 'ot')).toBe('OT');
    expect(alarmCategoryOf(undefined, 'UNKNOWN')).toBeUndefined();
    expect(alarmCategoryOf(99, '')).toBeUndefined();
    expect(alarmCategoryOf(undefined, 'ALARM')).toBeUndefined();
    expect(alarmCategoryOf(undefined, 'op')).toBe('OP');
  });
});

describe('번호·줄 검사', () => {
  it('번호는 숫자 또는 구분을 붙여 써도 읽는다', () => {
    expect(parseAlarmNumber('1002')).toEqual({ category: undefined, alarmNo: 1002 });
    expect(parseAlarmNumber('ex1002')).toEqual({ category: 'EX', alarmNo: 1002 });
    expect(parseAlarmNumber('PS 0010')).toEqual({ category: 'PS', alarmNo: 10 });
    expect(parseAlarmNumber('SV-401')).toEqual({ category: 'SV', alarmNo: 401 });
    expect(parseAlarmNumber('알람')).toBeNull();
  });
  it('구분 누락·틀린 구분·중복·내용 없음·중요도를 줄 번호와 함께 알려 준다', () => {
    const { rows, errors } = validateGuideRows([
      { row: 2, values: { alarmNo: 'EX1002', nameOriginal: 'BAR FEEDER ALARM' } },
      { row: 3, values: { category: 'EX', alarmNo: '1002', nameKo: '중복' } },
      { row: 4, values: { alarmNo: '1017', nameKo: '구분 없음' } },
      { row: 5, values: { category: 'ZZ', alarmNo: '1', nameKo: 'a' } },
      { row: 6, values: { category: 'PS', alarmNo: 'MC10', nameKo: 'a' } },
      { row: 7, values: { category: 'SV', alarmNo: '401' } },
      { row: 8, values: { category: 'SV', alarmNo: '402', nameKo: 'a', severity: '매우' } },
      { row: 9, values: {} },
      { row: 10, values: { category: 'OT', alarmNo: '500', operatorAction: '반대 방향으로 이동\r\n리셋', controllers: '0i-F' } },
    ], 'template');
    expect(errors.map(e => e.row)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(errors[0].message).toContain('2번째 줄과 중복');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ category: 'OT', alarmNo: 500, operatorAction: '반대 방향으로 이동\n리셋', controllers: '' }); // 템플릿 목록은 적용 컨트롤러를 쓰지 않음
  });
});

describe('엑셀 양식', () => {
  it('내보낸 파일을 다시 가져오면 같은 내용이다(공통 목록은 적용 컨트롤러 포함)', async () => {
    const rows = [row({}), row({ category: 'PS', alarmNo: 10, operatorAction: '1. 프로그램 확인\n2. 리셋', controllers: '0i-F, 31i-B' })];
    const buffer = await writeGuideWorkbook('common', rows, '시험');
    expect(await readGuideWorkbook(buffer, 'common')).toEqual({ rows, errors: [] });
  });
  it('머리글 순서가 달라도 이름으로 읽고, 구분·번호 열이 없으면 알려 준다', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');
    sheet.addRow(['알람명(한글)', '번호', ' 구 분 ']);
    sheet.addRow(['에어 압력 저하', { richText: [{ text: 'EX' }, { text: '1036' }] }, '']);
    const parsed = await readGuideWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()), 'template');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ category: 'EX', alarmNo: 1036, nameKo: '에어 압력 저하' });

    const bad = new ExcelJS.Workbook();
    bad.addWorksheet('알람목록').addRow(['알람명']);
    expect((await readGuideWorkbook(Buffer.from(await bad.xlsx.writeBuffer()), 'template')).errors[0].message).toContain('구분·번호');
    expect((await readGuideWorkbook(Buffer.from('not excel'), 'template')).errors[0].message).toContain('읽을 수 없습니다');
  });
});

describe('알람 대조', () => {
  const candidates: GuideCandidate[] = [
    { ...row({ nameKo: '템플릿 바 피더' }), scopeKey: 'T1' },
    { ...row({ nameKo: '공통 1002' }), scopeKey: 'common' },
    { ...row({ category: 'PS', alarmNo: 10, nameKo: '공통 PS10 31i만' }), controllers: '31i-B', scopeKey: 'common' },
    { ...row({ category: 'SV', alarmNo: 10, nameKo: '공통 SV10' }), scopeKey: 'common' },
  ];
  it('템플릿 목록을 먼저, 없으면 공통 목록(적용 컨트롤러 확인)', () => {
    expect(matchGuide(candidates, 'T1', '31i-B', 'EX', 1002)).toMatchObject({ source: 'template', guide: { nameKo: '템플릿 바 피더' } });
    expect(matchGuide(candidates, 'T2', '31i-B', 'EX', 1002)).toMatchObject({ source: 'common', guide: { nameKo: '공통 1002' } });
    expect(matchGuide(candidates, 'T1', '31i-B', 'PS', 10)?.guide.nameKo).toBe('공통 PS10 31i만');
    expect(matchGuide(candidates, 'T1', '0i-TF Plus', 'PS', 10)).toBeNull();
    expect(matchGuide(candidates, 'T1', '31i-B', 'MC', 1002)).toBeNull(); // 구분이 다르면 다른 알람
  });
  it('구분을 모르는 예전 기록은 번호가 하나뿐일 때만 찾는다', () => {
    expect(matchGuide(candidates, 'T1', '31i-B', undefined, 1002)?.guide.nameKo).toBe('템플릿 바 피더');
    expect(matchGuide(candidates, 'T1', '31i-B', undefined, 10)).toBeNull(); // PS10·SV10 둘 다 있음
    expect(matchGuide(candidates, 'T1', '0i-F', undefined, 10)?.guide.nameKo).toBe('공통 SV10'); // PS10은 31i만
  });
  it('적용 컨트롤러는 비우면 모두, 쉼표 목록 중 하나가 맞으면 적용', () => {
    expect(controllerMatches('', '0i-TF Plus')).toBe(true);
    expect(controllerMatches('0i-F, 31i-B', '31i-B')).toBe(true);
    expect(controllerMatches('0i-TF', '0i-TF Plus')).toBe(true);
    expect(controllerMatches('31i-B', '0i-TF Plus')).toBe(false);
  });
  it('가져오기 미리보기는 추가·변경·삭제·그대로를 센다', () => {
    expect(diffGuides([row({}), row({ alarmNo: 1017 }), row({ alarmNo: 1022 })],
      [row({}), row({ alarmNo: 1017, cause: '바뀜' }), row({ alarmNo: 1036 })]))
      .toEqual({ total: 3, added: 1, changed: 1, removed: 1, unchanged: 1 });
  });
});
