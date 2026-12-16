// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS } from '../../shared/contract.ts';

const api = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  todos: vi.fn(async () => ({ mine: [], open: [], othersCount: 0 })),
  sessions: vi.fn(async () => ({ live: [], past: [] })),
  updatePrefs: vi.fn(),
  sync: vi.fn(async () => ({ lastSync: null })),
}));
vi.mock('./api.ts', () => ({ api, streamUrl: () => '/api/stream', ApiFailure: class extends Error {} }));
class FakeEventSource {
  static CLOSED = 2;
  readyState = 1;
  addEventListener() {}
  close() {}
}
const { StoreProvider, useStore } = await import('./store.tsx');

let save: ReturnType<typeof useStore>['updatePrefs'] | null = null;
function Probe() {
  const store = useStore();
  save = store.updatePrefs;
  return <p>mode {store.boot?.engine.permissionMode ?? 'loading'}</p>;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows the approvals in use straight after a change, and Claude Code’s own after going back', async () => {
  vi.stubGlobal('EventSource', FakeEventSource);
  api.bootstrap.mockResolvedValue({
    appVersion: '0',
    appState: { kind: 'ready' },
    service: { underService: true },
    identity: { name: 'Sam', slug: 'sam', email: null, role: 'team', knownMember: true },
    brain: { ok: true, path: '/brain', problems: [] },
    engine: {
      ok: true,
      claudePath: '/bin/claude',
      problem: null,
      permissionMode: 'acceptEdits',
      claudeCodeMode: 'acceptEdits',
    },
    skills: [],
    clients: [],
    usedOften: [],
    prefs: DEFAULT_PREFS,
  });
  api.updatePrefs.mockImplementation(async (patch: object) => ({ ...DEFAULT_PREFS, ...patch }));
  render(
    <StoreProvider>
      <Probe />
    </StoreProvider>,
  );
  await waitFor(() => expect(screen.getByText('mode acceptEdits')).toBeTruthy());
  await act(async () => save?.({ approvals: 'auto' }));
  expect(screen.getByText('mode auto')).toBeTruthy();
  await act(async () => save?.({ pins: [] }));
  expect(screen.getByText('mode auto')).toBeTruthy();
  await act(async () => save?.({ approvals: null }));
  expect(screen.getByText('mode acceptEdits')).toBeTruthy();
});
