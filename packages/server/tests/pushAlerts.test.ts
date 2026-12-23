import { describe, expect, it } from 'vitest';
import { PushAlertMonitor, MESSAGE_REPEAT_MS, SIGNAL_FRESH_MS, modeAllowsPush, signalOn, validatePushConfig, withPushAddrs,
  type PushConfig, type PushMessage } from '../src/lib/pushAlerts';

describe('알림 설정 검사', () => {
  it('비어 있으면 기본값, 주소는 대문자로 맞추고 접점은 A가 기본', () => {
    expect(validatePushConfig(undefined)).toEqual({ machiningMode: null, messages: [] });
    expect(validatePushConfig({ machiningMode: { pmcAddr: ' r6000.0 ' }, messages: [{ pmcAddr: 'r6100.1', messageNo: 2001, text: ' 카운트 업 ' }] }))
      .toEqual({ machiningMode: { pmcAddr: 'R6000.0', contact: 'A' },
        messages: [{ id: 'pm-1', enabled: true, pmcAddr: 'R6100.1', contact: 'A', messageNo: '2001', text: '카운트 업' }] });
    expect(validatePushConfig({ machiningMode: { pmcAddr: '' } }).machiningMode).toBeNull();
  });
  it('잘못된 주소·접점·빈 문구는 거부', () => {
    expect(() => validatePushConfig({ machiningMode: { pmcAddr: 'R6000' } })).toThrow('머시닝 모드');
    expect(() => validatePushConfig({ messages: [{ pmcAddr: 'X1.0', contact: 'C', text: 'a' }] })).toThrow('접점');
    expect(() => validatePushConfig({ messages: [{ pmcAddr: 'X1.0', text: '  ' }] })).toThrow('알림 문구');
    expect(() => validatePushConfig({ messages: 'x' })).toThrow();
  });
  it('에이전트에 내려줄 때만 사용 중인 알림 주소를 읽을 목록에 합친다', () => {
    const template = { extraPmcAddrs: ['R6035.0'], pushConfig: { machiningMode: { pmcAddr: 'r6035.0' },
      messages: [{ pmcAddr: 'R6100.0', text: 'a' }, { pmcAddr: 'R6100.1', text: 'b', enabled: false }] } };
    expect(withPushAddrs(template).extraPmcAddrs).toEqual(['R6035.0', 'R6100.0']);
    expect(template.extraPmcAddrs).toEqual(['R6035.0']);
    expect(withPushAddrs({ extraPmcAddrs: [], pushConfig: 'broken' }).extraPmcAddrs).toEqual([]);
  });
  it('A접점은 1, B접점은 0이 켜짐, 값이 없으면 모름', () => {
    expect(signalOn({ 'R1.0': 1 }, { pmcAddr: 'R1.0', contact: 'A' })).toBe(true);
    expect(signalOn({ 'r1.0': 0 }, { pmcAddr: 'R1.0', contact: 'B' })).toBe(true);
    expect(signalOn({ 'R1.0': 0 }, { pmcAddr: 'R1.0', contact: 'A' })).toBe(false);
    expect(signalOn({}, { pmcAddr: 'R1.0', contact: 'A' })).toBeNull();
    expect(modeAllowsPush('setting')).toBe(false);
    expect(['machining', 'unknown', 'unset'].every(s => modeAllowsPush(s as never))).toBe(true);
  });
});

describe('알림 감시', () => {
  const config: PushConfig = {
    machiningMode: { pmcAddr: 'R6000.0', contact: 'A' },
    messages: [{ id: 'count', enabled: true, pmcAddr: 'R6100.0', contact: 'A', messageNo: '2001', text: '카운트 업' }],
  };
  const setup = (cfg: PushConfig | null = config) => {
    let now = 1_000_000;
    const sent: string[] = [];
    const monitor = new PushAlertMonitor(async () => cfg, (machineId, m: PushMessage) => { sent.push(`${machineId}:${m.messageNo}`); }, () => now);
    return { monitor, sent, advance: (ms: number) => { now += ms; } };
  };

  it('머시닝 모드 신호로 알람을 보낼지 정한다', async () => {
    const { monitor, advance } = setup();
    expect(await monitor.modeState('MC-001')).toBe('unknown');           // 아직 값을 못 받음 → 보냄
    await monitor.onPmcBits('MC-001', { 'R6000.0': 0 });
    expect(await monitor.modeState('MC-001')).toBe('setting');
    await monitor.onPmcBits('MC-001', { 'R6000.0': 1 });
    expect(await monitor.modeState('MC-001')).toBe('machining');
    advance(SIGNAL_FRESH_MS + 1);
    expect(await monitor.modeState('MC-001')).toBe('unknown');           // 오래된 값
    expect(await setup(null).monitor.modeState('MC-001')).toBe('unset');
  });

  it('신호가 켜지는 순간 한 번만 보내고, 처음 본 값과 세팅 모드에서는 보내지 않는다', async () => {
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
    await monitor.onPmcBits('MC-001', { 'R6000.0': 0, 'R6100.0': 1 });  // 세팅 모드
    await monitor.onPmcBits('MC-001', { 'R6000.0': 0 });                 // 주소를 아직 못 읽음 → 상태 유지
    expect(sent).toHaveLength(2);
    await monitor.onPmcBits('MC-002', { 'R6000.0': 1, 'R6100.0': 0 });  // 장비마다 따로
    await monitor.onPmcBits('MC-002', { 'R6000.0': 1, 'R6100.0': 1 });
    expect(sent).toEqual(['MC-001:2001', 'MC-001:2001', 'MC-002:2001']);
  });
});
