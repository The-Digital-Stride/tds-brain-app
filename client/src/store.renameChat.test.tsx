// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveSession } from '../../shared/contract.ts';

const api = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  todos: vi.fn(),
  sessions: vi.fn(),
  renameChat: vi.fn(),
  sync: vi.fn(async () => ({ lastSync: null })),
}));
vi.mock('./api.ts', () => ({ api, streamUrl: () => '/api/stream', ApiFailure: class extends Error {} }));

class FakeEventSource {
  static CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener() {}
  close() {
    this.readyState = 2;
  }
}

const { StoreProvider, useStore } = await import('./store.tsx');

let rename: ((id: string, title: string) => Promise<void>) | null = null;
function Probe() {
  const store = useStore();
  rename = store.renameChat;
  return (
    <p>
      open {store.sessions?.live.map((c) => c.title).join(', ') ?? 'loading'}; earlier{' '}
      {store.sessions?.past.map((c) => c.title).join(', ')}
      {store.actionError ? `; error ${store.actionError}` : ''}
    </p>
  );
}

const boot = {
  appVersion: '0',
  appState: { kind: 'ready' as const },
  service: { underService: true },
  identity: { name: 'Sam', slug: 'sam', email: null, role: 'team', knownMember: true },
  brain: { ok: true, path: '/brain', problems: [] },
  engine: { ok: true, claudePath: '/bin/claude', problem: null, permissionMode: 'default' },
  skills: [],
  clients: [],
  usedOften: [],
  prefs: { pins: [], lastClient: null, todoPanelOpen: false, directWrites: false },
};

const chat = (id: string): LiveSession => ({
  id,
  sdkSessionId: `sdk-${id}`,
  title: `Chat ${id}`,
  client: null,
  todoId: null,
  kind: 'tds',
  state: 'idle',
  startedAt: '2026-11-14T10:00:00.000Z',
  lastActivityAt: '2026-11-14T10:00:00.000Z',
});

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeEventSource);
  api.bootstrap.mockResolvedValue(boot);
  api.todos.mockResolvedValue({ mine: [], open: [], othersCount: 0 });
  api.sessions.mockResolvedValue({
    live: [chat('a'), chat('b')],
    past: [{ sdkSessionId: 'p1', title: 'Old', lastModified: '2026-11-14T10:00:00.000Z', kind: 'tds' }],
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  rename = null;
});

async function start() {
  render(
    <StoreProvider>
      <Probe />
    </StoreProvider>,
  );
  await waitFor(() => expect(screen.getByText(/open Chat a, Chat b; earlier Old/)).toBeTruthy());
}

describe('renameChat', () => {
  it('shows the new name at once, open (by either id) and earlier', async () => {
    api.renameChat.mockImplementation(async (_id: string, title: string) => ({ title }));
    await start();
    await act(async () => {
      await rename?.('sdk-b', 'Bee');
      await rename?.('a', 'Ay');
      await rename?.('p1', 'New');
    });
    expect(screen.getByText(/open Ay, Bee; earlier New/)).toBeTruthy();
    expect(screen.queryByText(/error/)).toBeNull();
  });

  it('puts the old name back and says so when the save fails', async () => {
    api.renameChat.mockRejectedValue(new Error('offline'));
    await start();
    await act(async () => {
      await rename?.('p1', 'New');
    });
    await waitFor(() => expect(screen.getByText(/earlier Old; error/)).toBeTruthy());
  });
});
