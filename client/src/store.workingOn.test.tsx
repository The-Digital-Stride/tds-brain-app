// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  todos: vi.fn(),
  sessions: vi.fn(),
  updatePrefs: vi.fn(),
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

const { StoreProvider } = await import('./store.tsx');
const { projectChoice } = await import('./state/client-choice.ts');
const { resetWorkingOnKeeping, setWorkingOn } = await import('./state/working-on.ts');

beforeEach(() => {
  resetWorkingOnKeeping();
  setWorkingOn({ client: '', project: '' });
  vi.stubGlobal('EventSource', FakeEventSource);
  api.bootstrap.mockResolvedValue({
    appVersion: '0',
    appState: { kind: 'ready' },
    identity: { name: 'Sam', slug: 'sam', email: null, role: 'team', knownMember: true },
    skills: [],
    clients: [],
    usedOften: [],
    prefs: {
      pins: [],
      lastClient: null,
      todoPanelOpen: false,
      directWrites: false,
      workingOn: { client: 'client:acme', project: 'acme/site' },
    },
  });
  api.todos.mockResolvedValue({ mine: [], open: [], othersCount: 0 });
  api.sessions.mockResolvedValue({ live: [], past: [] });
  api.updatePrefs.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  resetWorkingOnKeeping();
  setWorkingOn({ client: '', project: '' });
});

describe('StoreProvider and the kept Working on', () => {
  it('restores it from the prefs, then saves a change quietly 500 ms later', async () => {
    render(<StoreProvider>{null}</StoreProvider>);
    await waitFor(() => expect(projectChoice.get()).toEqual({ client: 'client:acme', project: 'acme/site' }));
    // Restoring is not a change: nothing was saved back.
    expect(api.updatePrefs).not.toHaveBeenCalled();
    vi.useFakeTimers();
    act(() => setWorkingOn({ client: 'client:beta', project: '' }));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(api.updatePrefs).toHaveBeenCalledTimes(1);
    expect(api.updatePrefs).toHaveBeenCalledWith(
      { workingOn: { client: 'client:beta', project: '' } },
      { keepalive: true },
    );
  });
});
