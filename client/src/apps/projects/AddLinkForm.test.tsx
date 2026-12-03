// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryItem } from '../../../../shared/contract.ts';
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
  projectLinkEdit: vi.fn(),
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

describe('editing a link', () => {
  const FOLDER = 'clients/skyseal/projects/site';
  const item = (name: string, over: Partial<LibraryItem> = {}) =>
    ({
      id: `tds.${name}`,
      kind: 'document',
      format: 'doc',
      ext: 'html',
      group: 'Projects',
      name,
      title: name,
      path: `${FOLDER}/files/${name}`,
      bytes: 1000,
      modified: '2026-11-01T10:00:00Z',
      width: null,
      height: null,
      thumb: false,
      view: 'html',
      version: 'ver1',
      canDelete: true,
      ...over,
    }) as LibraryItem;
  const WEB = item('Staging login.html', {
    link: {
      url: 'https://staging.example.com/login',
      title: 'Staging login',
      note: 'Ask Sam',
      added: '2026-11-30',
      type: 'staging',
    },
  });
  const CARD = item('Q4 plan.html', {
    artifact: {
      url: 'https://claude.ai/artifact/AbC123',
      kind: 'link',
      copied: '2026-11-20',
      partial: false,
      title: 'Q4 plan',
      description: 'Draft',
    },
  } as Partial<LibraryItem>);
  const EDIT = 'Edit link';
  // Documents come back for the document load; images stay empty so the page opens on Links.
  const answerFiles = (items: LibraryItem[]) =>
    api.projectFiles.mockImplementation(async (_k: string, kind: string) => ({
      items: kind === 'document' ? items : [],
      hidden: 0,
    }));

  async function openLinks(
    items: LibraryItem[],
    over: Parameters<typeof projectList>[1] = {},
    project = SKY,
  ) {
    answerFiles(items);
    await openFiles(project, { canAddWebLink: true, canEditLink: true, ...over });
    await screen.findByRole('radio', { name: /^Links/ });
    await waitFor(() => expect(document.querySelector('a[data-open-id]')).toBeTruthy());
  }
  const editButton = (name: string) => screen.queryByRole('button', { name: `Edit link: ${name}` });
  const form = () => within(screen.getByRole('form', { name: EDIT }));

  it('shows Edit before Copy and the bin, only when the server says so and the link is editable', async () => {
    await openLinks([WEB]);
    const edit = editButton('Staging login.html');
    const copy = screen.getByRole('button', { name: 'Copy link: Staging login.html' });
    expect(edit?.getAttribute('data-tip')).toBe('Edit link');
    expect(edit?.compareDocumentPosition(copy)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('hides Edit when the flag is off, the file is linked in, the card has no name or there is no version', async () => {
    const hidden: [string, LibraryItem[], Parameters<typeof projectList>[1]][] = [
      ['flag off', [WEB], { canEditLink: false }],
      ['no version', [{ ...WEB, version: undefined }], {}],
      ['outside files/', [{ ...WEB, path: `${FOLDER}/Staging login.html` }], {}],
      ['in a subfolder', [{ ...WEB, path: `${FOLDER}/files/sub/Staging login.html` }], {}],
      [
        'card without title',
        [item('Q4 plan.html', { artifact: { ...CARD.artifact, title: undefined } } as Partial<LibraryItem>)],
        {},
      ],
      [
        'copied page',
        [item('Copy.html', { artifact: { ...CARD.artifact, kind: 'copy' } } as Partial<LibraryItem>)],
        {},
      ],
    ];
    for (const [, items, over] of hidden) {
      answerFiles(items);
      await openFiles(SKY, { canAddWebLink: true, ...over });
      await waitFor(() => expect(api.projectFiles).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 0));
      expect(screen.queryByRole('button', { name: /^Edit link:/ })).toBeNull();
      cleanup();
      projectsStore.reset();
      vi.clearAllMocks();
    }
  });

  it('hides Edit for a file the project only links in', async () => {
    await openLinks([WEB], {}, card({ slug: 'site', title: 'Sky site', owner: 'me', links: [WEB.path] }));
    expect(screen.queryByRole('button', { name: /^Edit link:/ })).toBeNull();
  });

  it('opens a filled-in form for a web link, keeping its type', async () => {
    await openLinks([WEB]);
    fireEvent.click(editButton('Staging login.html') as HTMLElement);
    expect((screen.getByLabelText('Address') as HTMLInputElement).value).toBe(
      'https://staging.example.com/login',
    );
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Staging login');
    expect((screen.getByLabelText('Note (optional)') as HTMLInputElement).value).toBe('Ask Sam');
    expect(typeSelectFor().value).toBe('staging');
    expect(screen.getByRole('heading', { name: EDIT })).toBeTruthy();
    expect(form().getByRole('button', { name: 'Save changes' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Address'));
    // Changing the address does not re-guess the type.
    fireEvent.change(screen.getByLabelText('Address'), {
      target: { value: 'https://www.figma.com/file/abc' },
    });
    expect(typeSelectFor().value).toBe('staging');
    // Other Edit buttons wait while the form is open.
    expect(editButton('Staging login.html')?.getAttribute('aria-disabled')).toBe('true');
  });

  it('opens a card with its description, no Type, and keeps it a claude.ai address', async () => {
    await openLinks([CARD]);
    fireEvent.click(editButton('Q4 plan.html') as HTMLElement);
    expect((screen.getByLabelText('Address') as HTMLInputElement).value).toBe(
      'https://claude.ai/artifact/AbC123',
    );
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Q4 plan');
    expect((screen.getByLabelText('Note (optional)') as HTMLInputElement).value).toBe('Draft');
    expect(form().queryByLabelText('Type')).toBeNull();
    typeAddress('https://example.com/');
    fireEvent.click(form().getByRole('button', { name: 'Save changes' }));
    await screen.findByText(/can't become a web link/);
    expect(api.projectLinkEdit).not.toHaveBeenCalled();
  });

  it('saves a web link without a type unless it changed, then says so and reloads', async () => {
    api.projectLinkEdit.mockResolvedValue({
      path: WEB.path,
      url: 'https://staging.example.com/new',
      kind: 'web',
    });
    await openLinks([WEB]);
    fireEvent.click(editButton('Staging login.html') as HTMLElement);
    typeAddress(' https://staging.example.com/new ');
    typeName('Staging login v2');
    const loads = api.projectFiles.mock.calls.length;
    fireEvent.click(form().getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Saved “Staging login v2”.');
    expect(api.projectLinkEdit).toHaveBeenCalledWith({
      key: SKY.key,
      path: WEB.path,
      expect: 'ver1',
      url: 'https://staging.example.com/new',
      title: 'Staging login v2',
      note: 'Ask Sam',
    });
    expect(screen.queryByRole('form', { name: EDIT })).toBeNull();
    await waitFor(() => expect(api.projectFiles.mock.calls.length).toBeGreaterThan(loads));
    await waitFor(() => expect(document.activeElement).toBe(editButton('Staging login.html')));
  });

  it('sends the type when it was changed', async () => {
    api.projectLinkEdit.mockResolvedValue({ path: WEB.path, url: 'x', kind: 'web' });
    await openLinks([WEB]);
    fireEvent.click(editButton('Staging login.html') as HTMLElement);
    fireEvent.change(typeSelectFor(), { target: { value: 'cms' } });
    fireEvent.click(form().getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Saved “Staging login”.');
    expect(api.projectLinkEdit).toHaveBeenCalledWith(expect.objectContaining({ type: 'cms' }));
  });

  it('saves a card with the address and description', async () => {
    api.projectLinkEdit.mockResolvedValue({ path: CARD.path, url: 'x', kind: 'card' });
    await openLinks([CARD]);
    fireEvent.click(editButton('Q4 plan.html') as HTMLElement);
    typeInto(screen.getByLabelText('Note (optional)'), 'Final');
    fireEvent.click(form().getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Saved “Q4 plan”.');
    const sent = api.projectLinkEdit.mock.calls[0]?.[0];
    expect(sent).toEqual({
      key: SKY.key,
      path: CARD.path,
      expect: 'ver1',
      url: 'https://claude.ai/artifact/AbC123',
      title: 'Q4 plan',
      note: 'Final',
    });
  });

  it('says the link changed, away from the Address, and reloads the list', async () => {
    api.projectLinkEdit.mockRejectedValue(new ApiFailure('changed', 'changed', 409));
    await openLinks([WEB]);
    fireEvent.click(editButton('Staging login.html') as HTMLElement);
    typeName('Another');
    const loads = api.projectFiles.mock.calls.length;
    fireEvent.click(form().getByRole('button', { name: 'Save changes' }));
    const said = await screen.findByText(
      'This link changed since you opened it. Close the form and try again.',
    );
    expect(said.id).toBe('');
    expect(screen.getByLabelText('Address').getAttribute('aria-invalid')).toBeNull();
    await waitFor(() => expect(api.projectFiles.mock.calls.length).toBeGreaterThan(loads));
  });

  it('shows a duplicate address under Address', async () => {
    api.projectLinkEdit.mockRejectedValue(
      new ApiFailure('exists', 'Already in this project as “Other”.', 409),
    );
    await openLinks([WEB]);
    fireEvent.click(editButton('Staging login.html') as HTMLElement);
    typeAddress('https://example.com/');
    fireEvent.click(form().getByRole('button', { name: 'Save changes' }));
    const said = await screen.findByText('Already in this project as “Other”.');
    expect(screen.getByLabelText('Address').getAttribute('aria-describedby')).toContain(said.id);
  });

  it('asks to discard only when something changed, and returns focus to Edit', async () => {
    await openLinks([WEB]);
    fireEvent.click(editButton('Staging login.html') as HTMLElement);
    fireEvent.click(form().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: EDIT })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(editButton('Staging login.html')));
    fireEvent.click(editButton('Staging login.html') as HTMLElement);
    typeName('Changed');
    fireEvent.click(form().getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Discard your changes?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    typeName('Staging login');
    fireEvent.click(form().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: EDIT })).toBeNull();
  });

  it('holds Add files and Add link while an edit form is open, so its changes are never dropped (review fix)', async () => {
    await openLinks([WEB]);
    fireEvent.click(editButton('Staging login.html') as HTMLElement);
    typeName('Changed');
    const addLink = screen.getByRole('button', { name: 'Add link' });
    const addFiles = screen.getByRole('button', { name: 'Add files' });
    expect(addLink.getAttribute('aria-disabled')).toBe('true');
    expect(addFiles.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(addLink);
    fireEvent.click(addFiles);
    expect(screen.getByRole('form', { name: EDIT })).toBeTruthy();
    expect((form().getByLabelText('Name') as HTMLInputElement).value).toBe('Changed');
    fireEvent.click(form().getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Add link' }).getAttribute('aria-disabled')).toBeNull(),
    );
  });
});

function typeSelectFor() {
  return within(screen.getByRole('form', { name: 'Edit link' })).getByLabelText('Type') as HTMLSelectElement;
}
