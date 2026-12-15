import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  role: "ADMIN",
  failure: null as string | null,
  lock: null as { isOwner: boolean; ownerUsername: string; ownerDisplayName?: string; expiresAt: number } | null,
}));
vi.mock('../../web/src/stores/machineStore', () => ({
  useMachineStore: () => ({ machines: [{ id: 'machine-1', machineId: 'MC-001', name: '시험 설비' }], selectedMachineId: 'MC-001' }),
  useMachineTelemetry: () => null,
  useControlLock: () => fixture.lock,
}));
vi.mock('../../web/src/stores/authStore', () => ({ useAuthStore: (selector: any) => selector({ user: { role: fixture.role } }) }));
vi.mock('../../web/src/stores/templateStore', () => ({ useTemplateStore: () => ({ templates: [], loadTemplates: vi.fn() }) }));
vi.mock('../../web/src/hooks/useRemoteInterlock', () => ({ useRemoteInterlock: () => fixture.failure }));
vi.mock('../../web/src/lib/api', () => ({ machineApi: { releaseControl: vi.fn() } }));
import { MachineTopBar } from '../../web/src/components/MachineTopBar';

beforeEach(() => { fixture.role = "ADMIN"; fixture.failure = null; fixture.lock = null; });
const render = () => renderToStaticMarkup(<MachineTopBar pageTitle="원격 조작반" pageId="remote" />);
it('shows the generic yellow interlock notice without repeating the failed field', () => {
  fixture.failure = '도어 닫힘: 인터록 조건 불만족';
  const html = render();
  expect(html).toContain('인터록 조건을 확인해 주세요');
  expect(html).not.toContain('도어 닫힘');
  expect(html).not.toContain('제어권을 획득해야 조작할 수 있습니다');
  expect(html).toContain('dark:text-yellow-400');
});
it.each(['인터록 신호 미수신 또는 만료', 'Agent 최신 인터록 설정 적용 대기', '인터록 설정 확인 중'])(
  'preserves the distinct diagnostic: %s', failure => { fixture.failure = failure; expect(render()).toContain(failure); });
it('shows the acquisition instruction when all conditions pass', () => {
  expect(render()).toContain('제어권을 획득해야 조작할 수 있습니다');
});
it('prioritizes another owner and countdown over an interlock failure', () => {
  fixture.failure = '도어 닫힘: 인터록 조건 불만족';
  fixture.lock = { isOwner: false, ownerUsername: '김찬우', expiresAt: Date.now() + 125_000 };
  const html = render();
  expect(html).toContain('김찬우님이 제어권을 보유 중입니다');
  expect(html).toContain('남은 시간');
  expect(html).not.toContain('인터록 조건을 확인해 주세요');
  expect(html).toContain('dark:text-red-400');
});
it('preserves the active owner and extension button even if interlocks fail', () => {
  fixture.failure = '도어 닫힘: 인터록 조건 불만족';
  fixture.lock = { isOwner: true, ownerUsername: '본인', expiresAt: Date.now() + 125_000 };
  const html = render();
  expect(html).toContain('제어권 활성');
  expect(html).toContain('남은 시간');
  expect(html).toContain('연장');
  expect(html).not.toContain('인터록 조건을 확인해 주세요');
});

it('shows owner, countdown and file access notice together', () => {
  fixture.lock = { isOwner: false, ownerUsername: '김찬우', expiresAt: Date.now() + 125_000 };
  const html = renderToStaticMarkup(<MachineTopBar pageTitle="파일 트랜스퍼" pageId="transfer" readOnlyNotice="파일 전송 권한이 없습니다" />);
  expect(html).toContain('김찬우님이 제어권을 보유 중입니다');
  expect(html).toContain('남은 시간');
  expect(html).toContain('파일 전송 권한이 없습니다');
});

it('shows the display name for both own and other users’ locks', () => {
  for (const isOwner of [true, false]) {
    fixture.lock = { isOwner, ownerUsername: 'unique-login-id', ownerDisplayName: '작업자 이름', expiresAt: Date.now() + 60_000 };
    const html = render();
    expect(html).toContain('작업자 이름');
    expect(html).not.toContain('unique-login-id');
    expect(html).toContain('남은 시간');
  }
});

it.each([
  ['remote', '장비 조작 권한이 없습니다.'],
  ['scheduler', '스케줄러 작업 권한이 없습니다.'],
] as const)('prioritizes the operator permission notice on %s', (pageId, notice) => {
  fixture.role = 'USER';
  fixture.failure = '도어 닫힘: 인터록 조건 불만족';
  fixture.lock = { isOwner: false, ownerUsername: 'other-user', expiresAt: Date.now() + 60_000 };
  const html = renderToStaticMarkup(<MachineTopBar pageTitle="시험" pageId={pageId} />);
  expect(html).toContain(notice);
  expect(html).not.toContain('제어권을 획득해야 조작할 수 있습니다');
  expect(html).not.toContain('인터록 조건을 확인해 주세요');
  expect(html).not.toContain('other-user');
});
