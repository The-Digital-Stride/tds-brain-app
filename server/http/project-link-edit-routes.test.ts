// POST /api/projects/link-edit (plan 2026-12-02-edit-project-links), over real HTTP so every request passes the real
// request gate first. The brain is a fake; the service is the real one with a fake files skill.
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Identity, type LibraryItem, ROUTES, sessionCookieName } from '../../shared/contract.ts';
import { FilesChangeError } from '../../shared/files-contract.ts';
import { linkRefusalWords } from '../../shared/links.ts';
import type { ProjectCard, ProjectList } from '../../shared/projects-contract.ts';
import type { FilesEditLinkRequest } from '../brain/files-skill.ts';
import { createProjectLink } from '../brain/project-link.ts';
import { SessionError } from '../engine/session-manager.ts';
import { cookieValueFor, createAuthCodes } from './security.ts';
import { type AppServer, createAppServer } from './server.ts';

const PORT = 45915;
const HOST = `127.0.0.1:${PORT}`;
const TOKEN = 'launch-token-linkedit';
const COOKIE = `${sessionCookieName(PORT)}=${cookieValueFor(TOKEN)}`;
const WEB_URL = 'https://staging.example.com/umbraco/login';
const ART_URL = 'https://claude.ai/artifact/AbC-123';
const DIR = 'clients/acme/projects/web/files';

const sam: Identity = {
  name: 'Sam Example',
  slug: 'sam-example',
  email: null,
  role: 'scout',
  knownMember: true,
};
const card = (over: Partial<ProjectCard>): ProjectCard =>
  ({
    key: 'acme/web',
    space: 'client',
    slug: 'web',
    client: 'acme',
    folder: 'clients/acme/projects/web',
    card: 'ok',
    archived: false,
    ...over,
  }) as ProjectCard;
const CARDS = [
  card({}),
  card({ key: 'acme/old', slug: 'old', folder: 'clients/acme/projects/old', archived: true }),
];

const item = (path: string, over: Partial<LibraryItem>): LibraryItem =>
  ({
    id: path,
    kind: 'document',
    format: 'html',
    ext: 'html',
    group: '',
    name: path.split('/').pop(),
    title: 'T',
    path,
    bytes: 1,
    modified: '2026-12-01T00:00:00.000Z',
    width: null,
    height: null,
    thumb: false,
    view: null,
    version: '1-1',
    ...over,
  }) as LibraryItem;
const WEB_ITEM = item(`${DIR}/staging.html`, {
  title: 'Staging login',
  link: { url: WEB_URL, title: 'Staging login', note: 'Shared', added: '2026-12-01', type: 'staging' },
});
const CARD_ITEM = item(`${DIR}/brand.html`, {
  title: 'Brand plan',
  artifact: {
    url: ART_URL,
    copied: '2026-11-20',
    kind: 'link',
    partial: false,
    title: 'Brand plan',
    description: 'Draft',
  },
});
const OTHER_ITEM = item(`${DIR}/live.html`, {
  title: 'Live site',
  link: { url: 'https://live.example.com/', title: 'Live site', note: '', added: '2026-12-01', type: 'live' },
});
const COPY_ITEM = item(`${DIR}/copy.html`, {
  artifact: { url: ART_URL, copied: '2026-11-20', kind: 'copy', partial: false },
});
const LINKED_IN = item('clients/acme/files/elsewhere.html', {
  link: { url: 'https://x.example.com/', title: 'X', note: '', added: null, type: 'other' },
});

const seen: Record<string, unknown>[] = [];
let state = { canChange: true, canEdit: true, fail: null as unknown, items: [] as LibraryItem[] };
let app: AppServer;
let listenPort: number;

beforeAll(async () => {
  const files = {
    capabilities: async () => (state.canEdit ? ['files-link-v1', 'files-link-edit-v1'] : ['files-link-v1']),
    addLink: async () => ({ path: '', url: '' }),
    editLink: async (r: FilesEditLinkRequest) => {
      if (state.fail) throw state.fail;
      seen.push({ ...r });
      return { path: r.path, url: r.url, kind: 'description' in r ? ('card' as const) : ('web' as const) };
    },
  };
  const service = createProjectLink('/nonexistent', {
    files,
    links: async () => [],
    items: async () => state.items,
    mayUseFiles: async () => true,
  });
  const brain = {
    watch: () => () => {},
    identity: async () => sam,
    skillAccess: async () => 'allowed',
    projects: async () => ({ projects: CARDS, canChange: state.canChange }) as unknown as ProjectList,
    projectLink: service,
  };
  app = createAppServer({
    port: PORT,
    clientDir: '/nonexistent',
    launchToken: TOKEN,
    authCodes: createAuthCodes(TOKEN),
    appVersion: '0',
    underService: false,
    brain: brain as never,
    store: { get: async () => ({}) } as never,
    sessions: {
      onChange: () => () => {},
      subscribe: () => {
        throw new SessionError('not-found', 'no such chat');
      },
    } as never,
    thumbs: {} as never,
    uploads: {} as never,
    engineHealth: () => ({}) as never,
    appState: { kind: 'ready' },
    setup: {} as never,
  });
  await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done));
  listenPort = (app.server.address() as AddressInfo).port;
});
afterAll(async () => {
  app.stop();
  await new Promise((done) => app.server.close(done));
});
beforeEach(() => {
  state = {
    canChange: true,
    canEdit: true,
    fail: null,
    items: [WEB_ITEM, CARD_ITEM, OTHER_ITEM, COPY_ITEM, LINKED_IN],
  };
  seen.length = 0;
});

interface Reply {
  status: number;
  json: Record<string, unknown> & { error?: { code: string; message: string } };
}
function send(
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
) {
  return new Promise<Reply>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: listenPort,
        path,
        method: opts.method ?? 'GET',
        headers: { host: HOST, ...opts.headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          let json: Reply['json'] = {};
          try {
            json = JSON.parse(Buffer.concat(chunks).toString());
          } catch {}
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on('error', reject);
    req.end(opts.body === undefined ? undefined : JSON.stringify(opts.body));
  });
}
const headers = { origin: `http://${HOST}`, 'content-type': 'application/json' };
const post = (body: unknown) =>
  send(ROUTES.projectLinkEdit, { method: 'POST', headers: { cookie: COOKIE, ...headers }, body });
const WEB = { key: 'acme/web', path: WEB_ITEM.path, expect: '1-1', url: WEB_URL, title: 'Staging (new)' };

describe('POST /api/projects/link-edit', () => {
  it('goes through the request gate: session, app origin, JSON, POST only', async () => {
    const path = ROUTES.projectLinkEdit;
    expect((await send(path, { method: 'POST', headers, body: WEB })).status).toBe(401);
    expect(
      (
        await send(path, {
          method: 'POST',
          headers: { ...headers, cookie: COOKIE, origin: 'https://evil.example' },
          body: WEB,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await send(path, {
          method: 'POST',
          headers: { ...headers, cookie: COOKIE, 'content-type': 'text/plain' },
          body: WEB,
        })
      ).status,
    ).toBe(415);
    expect((await send(path, { headers: { cookie: COOKIE } })).status).toBe(405);
    expect(seen).toEqual([]);
  });

  it('changes a web link in place; type only when sent; the note goes as note', async () => {
    const r = await post({ ...WEB, note: 'New note' });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ path: WEB_ITEM.path, url: WEB_URL, kind: 'web' });
    expect(seen[0]).toMatchObject({
      path: WEB_ITEM.path,
      expect: '1-1',
      url: WEB_URL,
      title: 'Staging (new)',
      note: 'New note',
    });
    expect(seen[0]).not.toHaveProperty('type');
    await post({ ...WEB, type: 'live' });
    expect(seen[1]).toMatchObject({ type: 'live' });
  });

  it('changes a claude.ai card; the note goes as its description, and type is never sent', async () => {
    const r = await post({
      key: 'acme/web',
      path: CARD_ITEM.path,
      expect: '1-1',
      url: 'https://claude.ai/artifact/New-9?x=1',
      title: 'Brand v2',
      note: '',
      type: 'live',
    });
    expect(r.status).toBe(200);
    expect(seen[0]).toMatchObject({
      url: 'https://claude.ai/artifact/New-9',
      title: 'Brand v2',
      description: '',
    });
    expect(seen[0]).not.toHaveProperty('type');
    expect(seen[0]).not.toHaveProperty('note');
  });

  it('refuses to swap kinds, and bad addresses with the link words', async () => {
    expect((await post({ ...WEB, url: ART_URL })).json.error?.message).toMatch(/can't be swapped/);
    expect(
      (await post({ key: 'acme/web', path: CARD_ITEM.path, expect: '1-1', url: WEB_URL, title: 'T' })).json
        .error?.message,
    ).toMatch(/can't be swapped/);
    const secret = await post({ ...WEB, url: 'https://example.com/?token=abc' });
    expect(secret.status).toBe(400);
    expect(secret.json.error?.message).toBe(linkRefusalWords('secret'));
    expect(seen).toEqual([]);
  });

  it('refuses a duplicate address, but not the link keeping its own address', async () => {
    const dup = await post({ ...WEB, url: 'https://live.example.com/' });
    expect(dup.status).toBe(409);
    expect(dup.json.error?.code).toBe('exists');
    expect(dup.json.error?.message).toBe('Already in this project as “Live site”.');
    expect((await post(WEB)).status).toBe(200);
  });

  it('only edits a listed link in this project own files folder', async () => {
    for (const path of [
      LINKED_IN.path,
      COPY_ITEM.path,
      `${DIR}/missing.html`,
      `${DIR}/sub/x.html`,
      'clients/acme/projects/old/files/a.html',
      `${DIR}/../../other/files/a.html`,
    ]) {
      const r = await post({ ...WEB, path });
      expect(r.status, path).toBe(404);
    }
    expect(seen).toEqual([]);
  });

  it('refuses bad bodies', async () => {
    for (const body of [
      { ...WEB, extra: 1 },
      { ...WEB, expect: 'abc' },
      { ...WEB, path: 5 },
      { ...WEB, title: '' },
      { ...WEB, type: 'nope' },
      { ...WEB, note: 'n'.repeat(301) },
      { key: 'acme/web', path: WEB_ITEM.path, url: WEB_URL, title: 'T' },
    ]) {
      expect((await post(body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
  });

  it('refuses an archived project, no changes, and no edit capability', async () => {
    expect(
      (await post({ ...WEB, key: 'acme/old', path: 'clients/acme/projects/old/files/a.html' })).status,
    ).toBe(403);
    state.canChange = false;
    expect((await post(WEB)).status).toBe(403);
    state.canChange = true;
    state.canEdit = false;
    expect((await post(WEB)).status).toBe(403);
  });

  it('maps the skill refusals: changed, not-found, not-allowed', async () => {
    state.fail = new FilesChangeError('changed');
    const changed = await post(WEB);
    expect(changed.status).toBe(409);
    expect(changed.json.error).toEqual({
      code: 'changed',
      message: 'This link changed since you opened it. Close the form and try again.',
    });
    state.fail = new FilesChangeError('not-found');
    expect((await post(WEB)).status).toBe(404);
    state.fail = new FilesChangeError('not-allowed');
    expect((await post(WEB)).status).toBe(403);
    state.fail = new Error('boom');
    expect((await post(WEB)).status).toBe(500);
  });
});

describe('canEditLink on the projects list', () => {
  const list = () => send(ROUTES.projects, { headers: { cookie: COOKIE } });
  it('is true only when changes are allowed and the files skill can edit links', async () => {
    expect((await list()).json.canEditLink).toBe(true);
    state.canEdit = false;
    expect('canEditLink' in (await list()).json).toBe(false);
    state.canEdit = true;
    state.canChange = false;
    expect('canEditLink' in (await list()).json).toBe(false);
  });
});
