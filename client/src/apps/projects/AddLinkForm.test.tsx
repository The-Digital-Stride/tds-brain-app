// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { card, projectList } from './testing.ts';

const store = vi.hoisted(() => ({
  libraryVersion: 0,
  hiddenFileIds: new Set<string>(),
  deleteFile: vi.fn(),
  toggleFavouriteFile: vi.fn(),
  newChat: vi.fn(),
  changeTodos: vi.fn(),
  boot: {
    identity: { slug: 'me' },
    clients: [] as { slug: string; name: string }[],
    prefs: { favouriteFiles: [] as string[] },
  },
  todos: { mine: [], open: [], othersCount: 0, team: [{ slug: 'me', name: 'Me Myself' }], canProject: true },
}));
const api = vi.hoisted(() => ({
  projects: vi.fn(),
  changeProject: vi.fn(),
  projectFiles: vi.fn(),
  projectTodos: vi.fn(),
  projectArtifact: vi.fn(),
  projectWebLink: vi.fn(),
}));
vi.mock('../../api.ts', () => ({
  api,
  ApiFailure: class ApiFailure extends Error {
    code: string;
    status: number;
    constructor(code: string, message: string, status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
}));
vi.mock('../../store.tsx', () => ({ useStore: () => store }));
vi.mock('../../shell/ShellProvider.tsx', () => ({ useShell: () => ({ dispatch: vi.fn() }) }));

const { ProjectsSheet } = await import('./ProjectsSheet.tsx');
const { projectsStore } = await import('../../state/projects.ts');
const { ApiFailure } = await import('../../api.ts');

const SKY = card({ slug: 'site', title: 'Sky site', owner: 'me' });

async function openFiles(project = SKY, over: Parameters<typeof projectList>[1] = {}) {
  const list = projectList([project], over);
  api.projects.mockResolvedValue(list);
  projectsStore.apply(list);
  render(<ProjectsSheet />);
  if (project.archived) fireEvent.click(await screen.findByRole('button', { name: '1 archived' }));
  else await screen.findByText(/of \d+ project/);
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(project.title) }));
  fireEvent.click(screen.getByRole('button', { name: 'Files' }));
  await waitFor(() => expect(api.projectFiles).toHaveBeenCalled());
}

beforeEach(() => {
  store.boot.clients = [{ slug: 'skyseal', name: 'Skyseal' }];
  api.projectFiles.mockResolvedValue({ items: [], hidden: 0 });
  api.projectTodos.mockResolvedValue({ todos: [], count: 0 });
});
afterEach(() => {
  cleanup();
  projectsStore.reset();
  vi.clearAllMocks();
});

const BTN = 'Add link';
const OLD = 'Add a claude.ai page';

/** Types a word one key at a time, so each change is a real edit of the box. */
function typeInto(el: HTMLElement, text: string) {
  let value = '';
  for (const ch of text) {
    value += ch;
    fireEvent.change(el, { target: { value } });
  }
}
const typeAddress = (text: string) => typeInto(screen.getByLabelText('Address'), text);
const typeName = (text: string) => typeInto(screen.getByLabelText('Name'), text);
const formBox = () => within(screen.getByRole('form', { name: BTN }));
const typeSelect = () => formBox().getByLabelText('Type') as HTMLSelectElement;

const WEIGHTMANS = 'https://app-weightmans-umbraco-prod-slot-staging.azurewebsites.net/umbraco/login';

describe('the Add link button', () => {
  it('is the only add button when the server can save web links', async () => {
    await openFiles(SKY, { canAddWebLink: true, canAddArtifact: true });
    await screen.findByRole('button', { name: BTN });
    expect(screen.queryByRole('button', { name: OLD })).toBeNull();
  });

  it('keeps the old claude.ai button only when web links are not available', async () => {
    await openFiles(SKY, { canAddArtifact: true });
    await screen.findByRole('button', { name: OLD });
    expect(screen.queryByRole('button', { name: BTN })).toBeNull();
  });

  it('is hidden on an archived, card-less or legacy project and when the server does not say so', async () => {
    await openFiles();
    await screen.findByRole('button', { name: 'Add files' });
    expect(screen.queryByRole('button', { name: BTN })).toBeNull();
    cleanup();
    projectsStore.reset();
    for (const over of [{ archived: true }, { card: 'none' as const }, { space: 'legacy' as const }]) {
      await openFiles(card({ slug: 'site', title: 'Sky site', owner: 'me', ...over }), {
        canAddWebLink: true,
      });
      await waitFor(() => expect(api.projectFiles).toHaveBeenCalled());
      expect(screen.queryByRole('button', { name: BTN })).toBeNull();
      cleanup();
      projectsStore.reset();
      vi.clearAllMocks();
      api.projectFiles.mockResolvedValue({ items: [], hidden: 0 });
      api.projectTodos.mockResolvedValue({ todos: [], count: 0 });
    }
  });
});

describe('the Add link form', () => {
  async function openForm() {
    await openFiles(SKY, { canAddWebLink: true, canAddArtifact: true });
    fireEvent.click(await screen.findByRole('button', { name: BTN }));
    return screen.getByRole('form', { name: BTN });
  }

  it('opens with Address focused, Name, Type, and a Note that always says no passwords', async () => {
    await openForm();
    expect(document.activeElement).toBe(screen.getByLabelText('Address'));
    expect(screen.getByLabelText('Name')).toBeTruthy();
    expect(typeSelect().value).toBe('other');
    expect(screen.getByLabelText('Note (optional)').getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText("Don't put passwords here.")).toBeTruthy();
  });

  it("guesses the type as the address is typed, and keeps the person's choice once they change it", async () => {
    await openForm();
    typeAddress(WEIGHTMANS);
    expect(typeSelect().value).toBe('staging');
    expect(
      screen.getByText(/Opens app-weightmans-umbraco-prod-slot-staging\.azurewebsites\.net/),
    ).toBeTruthy();
    expect(
      screen.getByText(/This is a login page\. Keep passwords in the password manager, not here\./),
    ).toBeTruthy();
    fireEvent.change(typeSelect(), { target: { value: 'cms' } });
    typeAddress(`${WEIGHTMANS}?a=1`);
    expect(typeSelect().value).toBe('cms');
  });

  it('keeps re-guessing while the person has not touched Type', async () => {
    await openForm();
    typeAddress('https://www.figma.com/file/abc');
    expect(typeSelect().value).toBe('design');
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'https://staging.example.com/' } });
    expect(typeSelect().value).toBe('staging');
  });

  it('warns about http but allows it', async () => {
    api.projectWebLink.mockResolvedValue({ path: 'x', url: 'http://example.com/' });
    await openForm();
    typeAddress('http://example.com/');
    expect(screen.getByText(/This link isn't secure \(http\)\./)).toBeTruthy();
  });

  it('refuses an address with a password or key in it, on blur and on Add, and sends nothing', async () => {
    await openForm();
    typeAddress('https://example.com/report?token=abc123');
    fireEvent.blur(screen.getByLabelText('Address'));
    const message = await screen.findByText(/password or key/);
    expect(screen.getByLabelText('Address').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Address').getAttribute('aria-describedby')).toContain(message.id);
    typeName('Report');
    fireEvent.click(within(screen.getByRole('form', { name: BTN })).getByRole('button', { name: BTN }));
    expect(api.projectWebLink).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByLabelText('Address'));
  });

  it('asks for the address and then the name before it sends anything', async () => {
    await openForm();
    fireEvent.click(within(screen.getByRole('form', { name: BTN })).getByRole('button', { name: BTN }));
    expect(screen.getByText('Type or paste the address first.')).toBeTruthy();
    typeAddress('https://example.com/');
    fireEvent.click(within(screen.getByRole('form', { name: BTN })).getByRole('button', { name: BTN }));
    expect(screen.getByText('Give the link a name.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    expect(api.projectWebLink).not.toHaveBeenCalled();
  });

  it('sends the cleaned address, name, chosen type and note, then reveals Links and returns focus', async () => {
    api.projectWebLink.mockResolvedValue({
      path: 'clients/skyseal/projects/site/files/x.html',
      url: WEIGHTMANS,
    });
    await openForm();
    typeAddress(` ${WEIGHTMANS} `);
    typeName('Weightmans: Umbraco staging login');
    typeInto(screen.getByLabelText('Note (optional)'), 'Ask Sam for access');
    const loads = api.projectFiles.mock.calls.length;
    fireEvent.click(within(screen.getByRole('form', { name: BTN })).getByRole('button', { name: BTN }));
    await screen.findByText('Added “Weightmans: Umbraco staging login” to the project.');
    expect(api.projectWebLink).toHaveBeenCalledWith({
      key: SKY.key,
      url: WEIGHTMANS,
      title: 'Weightmans: Umbraco staging login',
      type: 'staging',
      note: 'Ask Sam for access',
    });
    expect(api.projectArtifact).not.toHaveBeenCalled();
    expect(screen.queryByRole('form', { name: BTN })).toBeNull();
    await waitFor(() => expect(api.projectFiles.mock.calls.length).toBeGreaterThan(loads));
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /^Links/ }).getAttribute('aria-checked')).toBe('true'),
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: BTN })));
  });

  it('sends a claude.ai address to the claude.ai route, hides Type, and sends the note as the description', async () => {
    api.projectArtifact.mockResolvedValue({ path: 'x', kind: 'link' });
    await openForm();
    typeAddress('https://claude.ai/artifact/AbC123');
    expect(formBox().queryByLabelText('Type')).toBeNull();
    expect(screen.getByText('claude.ai page')).toBeTruthy();
    typeName('Q4 plan');
    typeInto(screen.getByLabelText('Note (optional)'), 'Draft');
    fireEvent.click(within(screen.getByRole('form', { name: BTN })).getByRole('button', { name: BTN }));
    await screen.findByText('Added “Q4 plan” to the project.');
    expect(api.projectArtifact).toHaveBeenCalledWith({
      key: SKY.key,
      url: 'https://claude.ai/artifact/AbC123',
      title: 'Q4 plan',
      description: 'Draft',
    });
    expect(api.projectWebLink).not.toHaveBeenCalled();
  });

  it("shows the server's duplicate message next to the Address and keeps what was typed", async () => {
    api.projectWebLink.mockRejectedValue(
      new ApiFailure('exists', 'Already in this project as “Staging login”.', 409),
    );
    await openForm();
    typeAddress('https://example.com/');
    typeName('Again');
    fireEvent.click(within(screen.getByRole('form', { name: BTN })).getByRole('button', { name: BTN }));
    await screen.findByText('Already in this project as “Staging login”.');
    expect(document.activeElement).toBe(screen.getByLabelText('Address'));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Again');
  });
});
