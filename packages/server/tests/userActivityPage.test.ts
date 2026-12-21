import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/lib/prisma', () => ({ prisma: {} }));
import { activityPageForCommand, isDataWriteCommand } from '../src/lib/dataWriteHistory';
import { USER_ACTIVITY_PAGES } from '../src/lib/userActivityHistory';

describe('사용자 기록 종류', () => {
  it('오프셋·카운터·공구수명 수정은 모니터 기록으로 저장한다', () => {
    for (const command of ['WRITE_OFFSET', 'WRITE_COUNT', 'WRITE_TOOL_LIFE_PRESET', 'write_count']) {
      expect(isDataWriteCommand(command)).toBe(true);
      expect(activityPageForCommand(command)).toBe('monitor');
    }
  });

  it('키 조작·MDI·매크로 쓰기는 조작반 기록으로 남긴다', () => {
    for (const command of ['PMC_WRITE', 'WRITE_MDI', 'WRITE_MACRO', 'CYCLE_START', 'SEARCH_PROGRAM']) {
      expect(isDataWriteCommand(command)).toBe(false);
      expect(activityPageForCommand(command)).toBe('control');
    }
  });

  it('기록 조회는 모니터 종류도 받는다', () => {
    expect(USER_ACTIVITY_PAGES).toEqual(['scheduler', 'control', 'monitor']);
  });
});
