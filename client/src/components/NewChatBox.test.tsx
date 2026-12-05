// @vitest-environment jsdom
// The message box of a new chat (plan 2026-12-04-project-picking-r2, decisions 5 and 6): the real store and box, with
// the API mocked. One "Chat for" picker that starts from Working on, and what is sent is what is shown.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openPicker, pickerText, pickOption } from '../test/pick.ts';

const api = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  todos: vi.fn(),
  sessions: vi.fn(),
  sync: vi.fn(async () => ({ lastSync: null })),
  startSession: vi.fn(),
  sendMessage: vi.fn(),
  clientGuess: vi.fn(),
  clientPickOutcome: vi.fn(async () => ({})),
  updatePrefs: vi.fn(),
  projects: vi.fn(),
}));
vi.mock('../api.ts', () => ({
  api,
  streamUrl: () => '/api/stream',
  ApiFailure: class extends Error {},
  uploadFile: vi.fn(),
  discardUpload: vi.fn(),
}));

class FakeEventSource {
  static CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener() {}
  close() {}
}

const { StoreProvider, useStore } = await import('../store.tsx');
const { NewChatBox } = await import('./NewChatBox.tsx');
const { projectsStore } = await import('../state/projects.ts');
const { projectChoice, setChoice } = await import('../state/client-choice.ts');
const { setWorkingOn, WORKING_ON_OFF } = await import('../state/working-on.ts');

type StoreApi = ReturnType<typeof useStore>;
let store: StoreApi;
function Probe() {
  store = useStore();
  return null;
}

const boot = {
  appVersion: '0',
  appState: { kind: 'ready' as const },
  service: { underService: true },
  identity: { name: 'Sam', slug: 'sam', email: null, role: 'owner', knownMember: true },
  brain: { ok: true, path: '/brain', problems: [] },
  engine: { ok: true, claudePath: '/bin/claude', problem: null, permissionMode: 'default' },
  skills: [],
  clients: [
    { slug: 'acme', name: 'Acme Heating' },
    { slug: 'northwind', name: 'Northwind' },
  ],
  usedOften: [],
  prefs: { pins: [], lastClient: null, todoPanelOpen: false, directWrites: false },
};

const card = (key: string, client: string | null, title: string) => ({
  key,
  space: client === null ? 'personal' : 'client',
  slug: key.split('/')[1],
  client,
  folder: `clients/${client}/projects/${key.split('/')[1]}`,
  archived: false,
  status: 'active',
  title,
});
const session = {
  id: 's9',
  sdkSessionId: null,
  title: 'New chat',
  client: 'acme',
  project: 'acme/site',
  todoId: null,
  state: 'working',
  startedAt: '',
  lastActivityAt: '',
  kind: 'tds',
};

async function open(over: Parameters<StoreApi['newChat']>[0] | null = null) {
  render(
    <StoreProvider>
      <Probe />
      <NewChatBox />
    </StoreProvider>,
  );
  await waitFor(() => expect(store?.boot).not.toBeNull());
  if (over) act(() => store.newChat(over));
  await screen.findByRole('combobox', { name: 'Chat for' });
  await waitFor(() => expect(api.projects).toHaveBeenCalled());
  await act(async () => {});
}
const box = () => screen.getByRole('textbox', { name: 'Message to Claude' }) as HTMLTextAreaElement;
const send = (text: string) => {
  fireEvent.input(box(), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};
const working = (client: string, project = '') =>
  act(() => setWorkingOn({ client, project: project as never }));
const optionTexts = () =>
  screen.getAllByRole('option').map((o) => (o.textContent ?? '').replace(/, chosen$/, ''));

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('innerWidth', 1600);
  api.bootstrap.mockResolvedValue(boot);
  api.todos.mockResolvedValue({ mine: [], open: [], othersCount: 0 });
  api.sessions.mockResolvedValue({ live: [], past: [] });
  api.updatePrefs.mockImplementation(async (patch: object) => ({ ...boot.prefs, ...patch }));
  api.projects.mockResolvedValue({
    projects: [card('acme/site', 'acme', 'Site rebuild'), card('personal/diary', null, 'Diary')],
    duplicates: [],
  });
  api.startSession.mockResolvedValue({ session });
});
afterEach(() => {
  setChoice(WORKING_ON_OFF);
  projectsStore.reset();
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('the one Chat for picker', () => {
  it('is the only place picker in the box: no Working on, no Project', async () => {
    await open();
    expect(screen.getAllByRole('combobox').map((c) => c.getAttribute('aria-label') ?? c.id)).toEqual([
      'client-select',
    ]);
    expect(screen.queryByRole('combobox', { name: 'Working on' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Project' })).toBeNull();
    expect(pickerText('Chat for')).toBe('Auto');
  });

  it('offers Auto, No client, then a heading per client: "No project", then its projects by title', async () => {
    await open();
    openPicker('Chat for');
    expect(optionTexts()).toEqual([
      'Auto',
      'No client',
      'No project, Acme Heating',
      'Site rebuild, Acme Heating',
      'No project, Northwind',
      'Diary, My projects',
    ]);
    expect(Array.from(document.querySelectorAll('.ss-grp')).map((g) => g.textContent)).toEqual([
      'Acme Heating',
      'Northwind',
      'My projects',
    ]);
  });
});

describe('starting from Working on', () => {
  it('a client alone starts the chat on that client', async () => {
    working('client:acme');
    await open();
    expect(pickerText('Chat for')).toBe('Acme Heating');
  });

  it('a client and a project starts it on that pair', async () => {
    working('client:acme', 'acme/site');
    await open();
    expect(pickerText('Chat for')).toBe('Acme Heating · Site rebuild');
  });

  it('a finished project that is already chosen stays in the list and reads "Client · Project"', async () => {
    api.projects.mockResolvedValue({
      projects: [
        { ...card('acme/old', 'acme', 'Old job'), status: 'done' },
        card('acme/site', 'acme', 'Site rebuild'),
      ],
      duplicates: [],
    });
    working('client:acme', 'acme/old');
    await open();
    expect(pickerText('Chat for')).toBe('Acme Heating · Old job');
    openPicker('Chat for');
    expect(screen.getAllByRole('option').some((o) => (o.textContent ?? '').startsWith('Old job'))).toBe(true);
  });

  it('typing "no" finds No client first, not every client by "No project"', async () => {
    await open();
    const input = openPicker('Chat for');
    fireEvent.change(input, { target: { value: 'no' } });
    const names = screen.getAllByRole('option').map((o) => o.textContent ?? '');
    expect(names[0]).toBe('No client');
    expect(names.some((n) => n.startsWith('No project'))).toBe(false);
  });

  it('follows Working on while it is open, and goes back to Auto when it is cleared', async () => {
    await open();
    expect(pickerText('Chat for')).toBe('Auto');
    working('client:northwind');
    expect(pickerText('Chat for')).toBe('Northwind');
    working('client:acme', 'acme/site');
    expect(pickerText('Chat for')).toBe('Acme Heating · Site rebuild');
    working('');
    expect(pickerText('Chat for')).toBe('Auto');
  });

  it("the chat's own project wins over Working on, and Working on does not move it", async () => {
    working('client:northwind');
    await open({ project: 'acme/site', client: 'acme' });
    expect(pickerText('Chat for')).toBe('Acme Heating · Site rebuild');
    working('client:acme');
    working('client:northwind');
    expect(pickerText('Chat for')).toBe('Acme Heating · Site rebuild');
  });

  it('a chat opened from a task with no client or project starts on Auto, not on Working on', async () => {
    working('client:northwind', '');
    await open({ todoId: 'todo/loose.md', draft: 'Look at this task' });
    expect(pickerText('Chat for')).toBe('Auto');
    // And it stays on Auto when Working on changes underneath it.
    working('client:acme', 'acme/site');
    expect(pickerText('Chat for')).toBe('Auto');
  });

  it('a chat opened from a task with a project but no client keeps the project', async () => {
    working('client:northwind', '');
    await open({ todoId: 'todo/site.md', project: 'acme/site', draft: 'Look at this task' });
    expect(pickerText('Chat for')).toMatch(/Site/);
  });

  it('a chat opened with no task still follows Working on', async () => {
    working('client:northwind');
    await open({ draft: 'Hello' });
    expect(pickerText('Chat for')).toBe('Northwind');
  });
});

describe('a hand pick', () => {
  it('stops following Working on and never writes it back', async () => {
    working('client:acme', 'acme/site');
    await open();
    pickOption('Chat for', 'Northwind');
    expect(pickerText('Chat for')).toBe('Northwind');
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: 'acme/site' });
    working('client:acme');
    expect(pickerText('Chat for')).toBe('Northwind');
    expect(projectChoice.get()).toEqual({ client: 'client:acme', project: '' });
  });

  it('a project pick sets its client with it (No client for a personal one)', async () => {
    await open();
    pickOption('Chat for', 'My projects · Diary');
    expect(pickerText('Chat for')).toBe('My projects · Diary');
    pickOption('Chat for', 'Acme Heating · Site rebuild');
    expect(pickerText('Chat for')).toBe('Acme Heating · Site rebuild');
  });
});

describe('what is sent is what is shown', () => {
  it('a pair sends the client and the project', async () => {
    working('client:acme', 'acme/site');
    await open();
    send('Plan the launch');
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    expect(api.startSession).toHaveBeenCalledWith({
      prompt: 'Plan the launch',
      client: 'acme',
      project: 'acme/site',
    });
  });

  it('a client picked alone sends no project, even while Working on holds one', async () => {
    working('client:acme', 'acme/site');
    await open();
    pickOption('Chat for', 'Acme Heating');
    send('Quick question');
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    expect(api.startSession).toHaveBeenCalledWith({ prompt: 'Quick question', client: 'acme' });
  });

  it('a personal project sends no client and the project', async () => {
    await open();
    pickOption('Chat for', 'My projects · Diary');
    send('Dear diary');
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    expect(api.startSession).toHaveBeenCalledWith({
      prompt: 'Dear diary',
      client: null,
      project: 'personal/diary',
    });
  });

  it('Auto still works out the client only, with no project', async () => {
    working('client:acme', 'acme/site');
    api.clientGuess.mockResolvedValue({ kind: 'sure', client: 'northwind' });
    await open();
    pickOption('Chat for', 'Auto');
    send('Something for Northwind');
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    expect(api.clientGuess).toHaveBeenCalled();
    expect(api.startSession).toHaveBeenCalledWith({ prompt: 'Something for Northwind', client: 'northwind' });
  });

  it('Auto files the chat under a project the server matched, when it is open and belongs to that client', async () => {
    api.clientGuess.mockResolvedValue({ kind: 'sure', client: 'acme', how: 'named', project: 'acme/site' });
    await open();
    pickOption('Chat for', 'Auto');
    send('Acme site rebuild please');
    await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
    expect(api.startSession).toHaveBeenCalledWith({
      prompt: 'Acme site rebuild please',
      client: 'acme',
      project: 'acme/site',
    });
  });

  it("Auto drops a guessed project that is not open in the cards or is not that client's project", async () => {
    api.projects.mockResolvedValue({
      projects: [{ ...card('acme/old', 'acme', 'Old'), archived: true }, card('acme/site', 'acme', 'Site')],
      duplicates: [],
    });
    for (const project of ['acme/old', 'acme/site', 'acme/gone']) {
      api.startSession.mockClear();
      api.clientGuess.mockResolvedValue({ kind: 'sure', client: 'northwind', how: 'named', project });
      cleanup();
      await open();
      pickOption('Chat for', 'Auto');
      send('Something for Northwind');
      await waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1));
      expect(api.startSession).toHaveBeenCalledWith({
        prompt: 'Something for Northwind',
        client: 'northwind',
      });
    }
  });
});
