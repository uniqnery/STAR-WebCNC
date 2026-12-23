import { describe, expect, it } from 'vitest';
import { PushAlertMonitor, MESSAGE_REPEAT_MS, SIGNAL_FRESH_MS, gateAllowsPush, gateFrom, signalOn, validatePushConfig, withPushAddrs,
  type PushConfig, type PushMessage } from '../src/lib/pushAlerts';

describe('알림 설정 검사', () => {
  it('비어 있으면 기본값, 주소는 대문자로 맞추고 접점은 A가 기본', () => {
    expect(validatePushConfig(undefined)).toEqual({ conditions: [], messages: [] });
    expect(validatePushConfig({ conditions: [{ pmcAddr: ' r6000.0 ', label: ' 머시닝 ' }, { pmcAddr: '' }],
      messages: [{ pmcAddr: 'r6100.1', messageNo: 2001, text: ' 카운트 업 ' }] }))
      .toEqual({ conditions: [{ id: 'pc-1', pmcAddr: 'R6000.0', contact: 'A', label: '머시닝' }],
        messages: [{ id: 'pm-1', enabled: true, pmcAddr: 'R6100.1', contact: 'A', messageNo: '2001', text: '카운트 업' }] });
  });
  it('예전 형식(machiningMode)은 조건 1줄로 읽는다', () => {
    expect(validatePushConfig({ machiningMode: { pmcAddr: 'x47.5', contact: 'B' }, messages: [] }).conditions)
      .toEqual([{ id: 'pc-1', pmcAddr: 'X47.5', contact: 'B', label: '머시닝 모드' }]);
    expect(validatePushConfig({ machiningMode: null, messages: [] }).conditions).toEqual([]);
  });
  it('잘못된 주소·접점·빈 문구는 거부', () => {
    expect(() => validatePushConfig({ conditions: [{ pmcAddr: 'R6000' }] })).toThrow('알림 조건 1번째 줄');
    expect(() => validatePushConfig({ conditions: [{ pmcAddr: '', label: '자동운전' }] })).toThrow('PMC 주소를 입력');
    expect(() => validatePushConfig({ conditions: [{ pmcAddr: 'X1.0', contact: 'C' }] })).toThrow('접점');
    expect(() => validatePushConfig({ conditions: Array.from({ length: 11 }, () => ({ pmcAddr: 'X1.0' })) })).toThrow('10개');
    expect(() => validatePushConfig({ messages: [{ pmcAddr: 'X1.0', contact: 'C', text: 'a' }] })).toThrow('접점');
    expect(() => validatePushConfig({ messages: [{ pmcAddr: 'X1.0', text: '  ' }] })).toThrow('알림 문구');
    expect(() => validatePushConfig({ messages: 'x' })).toThrow();
  });
  it('에이전트에 내려줄 때만 사용 중인 알림 주소를 읽을 목록에 합친다', () => {
    const template = { extraPmcAddrs: ['R6035.0'], pushConfig: { conditions: [{ pmcAddr: 'r6035.0' }, { pmcAddr: 'G8.4' }],
      messages: [{ pmcAddr: 'R6100.0', text: 'a' }, { pmcAddr: 'R6100.1', text: 'b', enabled: false }] } };
    expect(withPushAddrs(template).extraPmcAddrs).toEqual(['R6035.0', 'G8.4', 'R6100.0']);
    expect(template.extraPmcAddrs).toEqual(['R6035.0']);
    expect(withPushAddrs({ extraPmcAddrs: [], pushConfig: 'broken' }).extraPmcAddrs).toEqual([]);
  });
  it('A접점은 1, B접점은 0이 켜짐, 값이 없으면 모름', () => {
    expect(signalOn({ 'R1.0': 1 }, { pmcAddr: 'R1.0', contact: 'A' })).toBe(true);
    expect(signalOn({ 'r1.0': 0 }, { pmcAddr: 'R1.0', contact: 'B' })).toBe(true);
    expect(signalOn({ 'R1.0': 0 }, { pmcAddr: 'R1.0', contact: 'A' })).toBe(false);
    expect(signalOn({}, { pmcAddr: 'R1.0', contact: 'A' })).toBeNull();
  });
  it('조건은 모두 만족해야(AND) 보내고, 확실히 불만족일 때만 막는다', () => {
    const conditions = [{ id: 'a', pmcAddr: 'X47.5', contact: 'B' as const, label: '' }, { id: 'b', pmcAddr: 'G8.4', contact: 'A' as const, label: '' }];
    expect(gateFrom({ 'X47.5': 0, 'G8.4': 1 }, conditions)).toBe('met');
    expect(gateFrom({ 'X47.5': 1, 'G8.4': 1 }, conditions)).toBe('blocked');
    expect(gateFrom({ 'X47.5': 0, 'G8.4': 0 }, conditions)).toBe('blocked');
    expect(gateFrom({ 'X47.5': 0 }, conditions)).toBe('unknown');           // 하나를 모르면 보냄
    expect(gateFrom({ 'X47.5': 1 }, conditions)).toBe('blocked');           // 하나가 확실히 꺼짐
    expect(gateFrom({}, [])).toBe('unset');
    expect(gateAllowsPush('blocked')).toBe(false);
    expect(['met', 'unknown', 'unset'].every(s => gateAllowsPush(s as never))).toBe(true);
  });
});

describe('알림 감시', () => {
  const config: PushConfig = {
    conditions: [{ id: 'mode', pmcAddr: 'R6000.0', contact: 'A', label: '머시닝 모드' }],
    messages: [{ id: 'count', enabled: true, pmcAddr: 'R6100.0', contact: 'A', messageNo: '2001', text: '카운트 업' }],
  };
  const setup = (cfg: PushConfig | null = config) => {
    let now = 1_000_000;
    const sent: string[] = [];
    const monitor = new PushAlertMonitor(async () => cfg, (machineId, m: PushMessage) => { sent.push(`${machineId}:${m.messageNo}`); }, () => now);
    return { monitor, sent, advance: (ms: number) => { now += ms; } };
  };

  it('알림 조건으로 알람을 보낼지 정한다', async () => {
    const { monitor, advance } = setup();
    expect(await monitor.gateState('MC-001')).toBe('unknown');           // 아직 값을 못 받음 → 보냄
    await monitor.onPmcBits('MC-001', { 'R6000.0': 0 });
    expect(await monitor.gateState('MC-001')).toBe('blocked');
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1 });
    expect(await monitor.gateState('MC-001')).toBe('met');
    advance(SIGNAL_FRESH_MS + 1);
    expect(await monitor.gateState('MC-001')).toBe('unknown');           // 오래된 값
    expect(await setup(null).monitor.gateState('MC-001')).toBe('unset');
  });

  it('신호가 켜지는 순간 한 번만 보내고, 처음 본 값과 조건 불만족일 때는 보내지 않는다', async () => {
    const { monitor, sent, advance } = setup();
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1, 'R6100.0': 1 });  // 서버 시작 때 이미 켜짐
    expect(sent).toEqual([]);
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1, 'R6100.0': 0 });
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1, 'R6100.0': 1 });
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1, 'R6100.0': 1 });  // 켜져 있는 동안 다시 안 보냄
    expect(sent).toEqual(['MC-001:2001']);
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1, 'R6100.0': 0 });
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1, 'R6100.0': 1 });  // 깜박임 — 30초 안에는 다시 안 보냄
    expect(sent).toHaveLength(1);
    advance(MESSAGE_REPEAT_MS);
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1, 'R6100.0': 0 });
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1, 'R6100.0': 1 });
    expect(sent).toHaveLength(2);
    advance(MESSAGE_REPEAT_MS);
    await monitor.onPmcBits('MC-001', { 'R6000.0': 0, 'R6100.0': 0 });
    await monitor.onPmcBits('MC-001', { 'R6000.0': 0, 'R6100.0': 1 });  // 조건 불만족
    await monitor.onPmcBits('MC-001', { 'R6000.0': 0 });                 // 주소를 아직 못 읽음 → 상태 유지
    expect(sent).toHaveLength(2);
    await monitor.onPmcBits('MC-002', { 'R6000.0': 1, 'R6100.0': 0 });  // 장비마다 따로
    await monitor.onPmcBits('MC-002', { 'R6000.0': 1, 'R6100.0': 1 });
    expect(sent).toEqual(['MC-001:2001', 'MC-001:2001', 'MC-002:2001']);
  });
});
