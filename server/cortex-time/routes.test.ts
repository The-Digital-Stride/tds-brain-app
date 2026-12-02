// Cortex Time's routes (plan 2026-12-01-cortex-time-app, C2), sent over real HTTP through `createAppServer`, so
// every request passes the app's own gate (`checkRequest`: session cookie, same origin, and the 415 rule for a
// POST without a JSON content type). A route test that skipped the gate once passed while every real press
// failed with a 415 (test-new-requests-through-gate).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sessionCookieName } from '../../shared/contract.ts';
import { CORTEX_TIME_ROUTES, type CortexTimeStatus } from '../../shared/cortex-time-contract.ts';
import { createBrainReaders } from '../brain/index.ts';
import { copyFixture } from '../brain/test-helpers.ts';
import { cookieValueFor, createAuthCodes } from '../http/security.ts';
import { type AppServer, createAppServer } from '../http/server.ts';
import { cortexTimePaths } from './installer.ts';
import { type CortexTimeService, createCortexTimeService } from './service.ts';
import {
  APP,
  DATA,
  fakeExec,
  fakeFs,
  fakeLaunchctl,
  HOME,
  installedApp,
  sourceFiles,
} from './test-helpers.ts';

const PORT = 45882;
const HOST = `127.0.0.1:${PORT}`;
const TOKEN = 'launch-token-cortex-time-123';
const GOOD = { cookie: `${sessionCookieName(PORT)}=${cookieValueFor(TOKEN)}`, origin: `http://${HOST}` };
const JSON_TYPE = { 'content-type': 'application/json' };
const p = cortexTimePaths(HOME, DATA, APP);

let role = 'owner';
let root: string;
let app: AppServer;
let bare: AppServer;
let listenPort: number;
let barePort: number;
let platform = 'darwin';
let service: CortexTimeService;
let builds: () => number;
let hold: ReturnType<ReturnType<typeof fakeExec>['hold']> | null;
let exec: ReturnType<typeof fakeExec>;
let fs: ReturnType<typeof fakeFs>;

function makeService(): CortexTimeService {
  fs = fakeFs(sourceFiles('0.2.0'));
  installedApp(fs, '0.1.0');
  exec = fakeExec(fs, '0.2.0');
  const launchctl = fakeLaunchctl();
  launchctl.loaded = true;
  builds = () => exec.calls.filter((c) => c.args[0] === p.buildScript).length;
  return createCortexTimeService({
    platform,
    home: HOME,
    dataDir: DATA,
    appRoot: APP,
    port: PORT,
    exec: exec.exec,
    fs,
    launchctl,
    log: () => {},
  });
}

// The service is chosen per request, so each test can swap it and the platform.
const current = {
  get supported() {
    return service.supported;
  },
  status: () => service.status(),
  install: () => service.install(),
  rebuildIfStale: () => service.rebuildIfStale(),
  idle: () => service.idle(),
  doctorFacts: () => service.doctorFacts(),
} as CortexTimeService;

function build(clientDir: string, withService: boolean): AppServer {
  return createAppServer({
    port: PORT,
    clientDir,
    launchToken: TOKEN,
    authCodes: createAuthCodes(TOKEN),
    appVersion: '0.0.0',
    underService: false,
    brain: {
      ...createBrainReaders(copyFixture()),
      identity: async () => ({ name: 'Sam', slug: 'sam', role, knownMember: true }),
    } as never,
    store: {} as never,
    sessions: { onChange: () => () => {} } as never,
    thumbs: {} as never,
    uploads: {} as never,
    engineHealth: () => ({}) as never,
    appState: { kind: 'ready' },
    setup: {} as never,
    ...(withService ? { cortexTime: current } : {}),
  });
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tba-cortex-time-'));
  const clientDir = join(root, 'client');
  mkdirSync(clientDir, { recursive: true });
  writeFileSync(join(clientDir, 'index.html'), '<!doctype html><title>the app</title>');
  app = build(clientDir, true);
  bare = build(clientDir, false);
  await Promise.all(
    [app, bare].map((a) => new Promise<void>((done) => a.server.listen(0, '127.0.0.1', done))),
  );
  listenPort = (app.server.address() as AddressInfo).port;
  barePort = (bare.server.address() as AddressInfo).port;
});

afterAll(async () => {
  for (const a of [app, bare]) {
    a.stop();
    await new Promise((done) => a.server.close(done));
  }
  rmSync(root, { recursive: true, force: true });
});

beforeEach(async () => {
  role = 'owner';
  platform = 'darwin';
  service = makeService();
  hold = null;
});

interface Reply {
  status: number;
  cache: string | undefined;
  json: Record<string, unknown> & { error?: { code: string; message: string } };
}

function send(
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string; port?: number } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: opts.port ?? listenPort,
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
          resolve({ status: res.statusCode ?? 0, cache: res.headers['cache-control'], json });
        });
      },
    );
    req.on('error', reject);
    req.end(opts.body);
  });
}

const get = (path: string, headers: Record<string, string> = GOOD) => send(path, { headers });
const post = (
  path: string,
  body: string | undefined,
  headers: Record<string, string> = { ...GOOD, ...JSON_TYPE },
) => send(path, { method: 'POST', headers, body });

describe('GET /api/cortex-time', () => {
  it('answers the status, never cached, and builds nothing', async () => {
    const r = await get(CORTEX_TIME_ROUTES.status);
    expect(r.status).toBe(200);
    expect(r.cache).toBe('no-store');
    const s = r.json as unknown as CortexTimeStatus;
    expect(s).toMatchObject({
      installed: true,
      version: '0.1.0',
      available: '0.2.0',
      outOfDate: true,
      supported: true,
    });
    expect(builds()).toBe(0);
  });

  it('is open to a scout and closed to everyone else, with the 404 of an address that is not there', async () => {
    role = 'scout';
    expect((await get(CORTEX_TIME_ROUTES.status)).status).toBe(200);
    for (const other of ['member', 'guest', 'stranger']) {
      role = other;
      const r = await get(CORTEX_TIME_ROUTES.status);
      expect(r.status).toBe(404);
      expect(r.json.error?.code).toBe('not-found');
    }
  });

  it('needs the session cookie: no cookie is a 401 before any route runs', async () => {
    expect((await get(CORTEX_TIME_ROUTES.status, {})).status).toBe(401);
  });

  it('is 404 when the build has no service, and a POST to it is a 405', async () => {
    expect((await send(CORTEX_TIME_ROUTES.status, { headers: GOOD, port: barePort })).status).toBe(404);
    expect((await post(CORTEX_TIME_ROUTES.status, '{}')).status).toBe(405);
  });

  it('off a Mac it is the empty answer with supported false', async () => {
    platform = 'linux';
    service = makeService();
    const r = await get(CORTEX_TIME_ROUTES.status);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ supported: false, installed: false });
  });
});

describe('POST /api/cortex-time/install, through the request gate', () => {
  it('with a JSON content type and an empty body: 202 started, then a build runs on', async () => {
    hold = exec.hold();
    const r = await post(CORTEX_TIME_ROUTES.install, undefined);
    expect(r.status).toBe(202);
    expect(r.json.outcome).toBe('started');
    expect((r.json.status as CortexTimeStatus).building).toBe(true);
    hold.release();
    await service.idle();
    expect(builds()).toBe(1);
    expect(((await get(CORTEX_TIME_ROUTES.status)).json as unknown as CortexTimeStatus).version).toBe(
      '0.2.0',
    );
  });

  it('accepts {} and a charset on the content type', async () => {
    const r = await post(CORTEX_TIME_ROUTES.install, '{}', {
      ...GOOD,
      'content-type': 'application/json; charset=utf-8',
    });
    expect(r.status).toBe(202);
    await service.idle();
  });

  it('is 415 without a JSON content type, whatever the body, and starts nothing', async () => {
    for (const headers of [
      GOOD,
      { ...GOOD, 'content-type': 'text/plain' },
      { ...GOOD, 'content-type': 'application/x-www-form-urlencoded' },
    ]) {
      const r = await post(CORTEX_TIME_ROUTES.install, undefined, headers);
      expect(r.status).toBe(415);
    }
    expect(exec.calls).toEqual([]);
  });

  it('is 400 for a body with anything in it, and starts nothing', async () => {
    for (const body of ['{"force":true}', '{"path":"/tmp"}', '[]', '5', 'null', '"x"', '{"a":', 'not json']) {
      const r = await post(CORTEX_TIME_ROUTES.install, body);
      expect(r.status, body).toBe(400);
    }
    expect(exec.calls).toEqual([]);
  });

  it('is 400 for any query, and starts nothing', async () => {
    for (const query of ['?force=1', '?', '?a=b&c=d']) {
      const r = await post(`${CORTEX_TIME_ROUTES.install}${query}`, '{}');
      expect(r.status, query).toBe(400);
    }
    expect(exec.calls).toEqual([]);
  });

  it('is refused from another site or without the session, before the route runs', async () => {
    expect(
      (
        await post(CORTEX_TIME_ROUTES.install, '{}', {
          ...GOOD,
          ...JSON_TYPE,
          origin: 'https://evil.example',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post(CORTEX_TIME_ROUTES.install, '{}', {
          ...GOOD,
          ...JSON_TYPE,
          'sec-fetch-site': 'cross-site',
        })
      ).status,
    ).toBe(403);
    expect((await post(CORTEX_TIME_ROUTES.install, '{}', JSON_TYPE)).status).toBe(401);
    expect(exec.calls).toEqual([]);
  });

  it('is 404 for anyone but an owner or a scout, and for a build with no service or off a Mac', async () => {
    role = 'member';
    expect((await post(CORTEX_TIME_ROUTES.install, '{}')).status).toBe(404);
    role = 'owner';
    const bareReply = await send(CORTEX_TIME_ROUTES.install, {
      method: 'POST',
      headers: { ...GOOD, ...JSON_TYPE },
      body: '{}',
      port: barePort,
    });
    expect(bareReply.status).toBe(404);
    platform = 'linux';
    service = makeService();
    expect((await post(CORTEX_TIME_ROUTES.install, '{}')).status).toBe(404);
    expect(exec.calls).toEqual([]);
  });

  it('a GET is a 405', async () => {
    expect((await get(CORTEX_TIME_ROUTES.install)).status).toBe(405);
  });

  it('a second press while building is 200 already-building and starts no second build', async () => {
    hold = exec.hold();
    const first = await post(CORTEX_TIME_ROUTES.install, '{}');
    const second = await post(CORTEX_TIME_ROUTES.install, '{}');
    expect(first.status).toBe(202);
    expect(second.status).toBe(200);
    expect(second.json.outcome).toBe('already-building');
    hold.release();
    await service.idle();
    expect(builds()).toBe(1);
  });

  it('when nothing needs doing it is 200 and the app is started', async () => {
    await post(CORTEX_TIME_ROUTES.install, '{}');
    await service.idle();
    const again = await post(CORTEX_TIME_ROUTES.install, '{}');
    expect(again.status).toBe(200);
    expect(again.json.outcome).toBe('launched');
    expect(builds()).toBe(1);
  });
});
