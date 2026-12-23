import { expect, it } from 'vitest';
import { alarmLabel, alarmPushBody, createFirstAlarmPush, type PushAlarm } from '../src/lib/alarmPush';

it('writes the alarm number and text without the path tag', () => {
  expect(alarmLabel({ alarmNo: 501, category: 'OT' })).toBe('OT0501');
  expect(alarmLabel({ alarmNo: 1002 })).toBe('1002');
  expect(alarmPushBody({ alarmNo: 1002, alarmMsg: 'BAR FEEDER ALARM', category: 'EX' })).toBe('[EX1002] BAR FEEDER ALARM');
  expect(alarmPushBody({ alarmNo: 501, alarmMsg: '(Z)- OVERTRAVEL ( SOFT 1 ) [PATH2]', category: 'OT' })).toBe('[OT0501] (Z)- OVERTRAVEL ( SOFT 1 )');
  expect(alarmPushBody({ alarmNo: 503, alarmMsg: 'X [PATH1,2]', category: 'OT' })).toBe('[OT0503] X');
  expect(alarmPushBody({ alarmNo: 7, alarmMsg: '' })).toBe('[7]');
});

it('pushes only the first alarm of a machine until that alarm clears', async () => {
  const sent: Array<[string, number]> = [];
  const push = createFirstAlarmPush(async (id, a) => { sent.push([id, a.alarmNo]); return true; });
  const alarm = (alarmNo: number): PushAlarm => ({ alarmNo, alarmMsg: 'm', category: 'OT' });
  await push.occurred('MC-003', alarm(501));
  await push.occurred('MC-003', alarm(503));
  await push.occurred('MC-001', alarm(1002));
  expect(sent).toEqual([['MC-003', 501], ['MC-001', 1002]]);
  push.cleared('MC-003', 503);
  await push.occurred('MC-003', alarm(510));
  expect(sent).toHaveLength(2);
  push.cleared('MC-003', 501);
  await push.occurred('MC-003', alarm(520));
  expect(sent.at(-1)).toEqual(['MC-003', 520]);
});

it('lets the next alarm be first when the first one was not sent', async () => {
  let allow = false;
  const sent: number[] = [];
  const push = createFirstAlarmPush(async (_id, a) => { if (!allow) return false; sent.push(a.alarmNo); return true; });
  await push.occurred('MC-003', { alarmNo: 501, alarmMsg: 'a' });
  allow = true;
  await push.occurred('MC-003', { alarmNo: 503, alarmMsg: 'b' });
  await push.occurred('MC-003', { alarmNo: 504, alarmMsg: 'c' });
  expect(sent).toEqual([503]);
  const failing = createFirstAlarmPush(async () => { throw new Error('x'); });
  await failing.occurred('MC-001', { alarmNo: 1, alarmMsg: '' });
  let called = 0;
  const after = createFirstAlarmPush(async () => { called++; return true; });
  await after.occurred('MC-001', { alarmNo: 1, alarmMsg: '' });
  expect(called).toBe(1);
});
