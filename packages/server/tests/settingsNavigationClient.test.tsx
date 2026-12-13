import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ role: 'USER', setupRenders: 0 }));
vi.mock('../../web/src/stores/authStore', async importOriginal => ({
  ...await importOriginal<typeof import('../../web/src/stores/authStore')>(),
  useAuthStore: (selector?: any) => {
    const state = { user: { id: 'self', username: 'login-id', displayName: '사용자 이름', role: fixture.role } };
    return selector ? selector(state) : state;
  },
}));
vi.mock('../../web/src/stores/featureStore', () => ({ useFeatureStore: (select: any) => select({ mesEnabled: false }) }));
vi.mock('../../web/src/stores/machineStore', () => ({ useMachineStore: (select: any) => select({ controlLockMap: {}, machines: [] }) }));
vi.mock('../../web/src/components/RoleTestControl', () => ({ RoleTestControl: () => null }));
vi.mock('../../web/src/lib/api', () => ({ authApi: {}, machineApi: {} }));
vi.mock('../../web/src/components/InstallationSetup', () => ({ InstallationSetup: () => { fixture.setupRenders++; return <div>설치 구성</div>; } }));
import { Layout } from '../../web/src/components/Layout';
import { AccountSettings } from '../../web/src/pages/AccountSettings';
import { InstallationSettings } from '../../web/src/pages/InstallationSettings';

beforeEach(() => { fixture.role = 'USER'; fixture.setupRenders = 0; });
function render(element: React.ReactElement) {
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/account/settings']}>{element}</MemoryRouter>);
}
it.each(['USER', 'ADMIN', 'HQ_ENGINEER'])('offers own account access and original profile/password forms for %s', role => {
  fixture.role = role;
  const html = render(<Layout><AccountSettings /></Layout>);
  expect(html).toContain('aria-label="내 계정 설정"');
  expect(html).toContain('href="/account/settings"');
  expect(html).toContain('aria-current="page"');
  expect(html).toContain('로그아웃');
  expect(html).toContain('login-id');
  expect(html).toContain('value="사용자 이름"');
  expect(html).toContain('현재 비밀번호');
  expect(html).toContain('비밀번호 변경 후 다시 로그인');
  expect(html).not.toContain('설치 구성');
});
it.each(['USER', 'ADMIN'])('does not mount installation controls for direct access by %s', role => {
  fixture.role = role;
  render(<InstallationSettings />);
  expect(fixture.setupRenders).toBe(0);
});
it('mounts installation controls for HQ engineers', () => {
  fixture.role = 'HQ_ENGINEER';
  expect(render(<InstallationSettings />)).toContain('설치 구성');
  expect(fixture.setupRenders).toBe(1);
});
