/**
 * `pnpm help:shots`: makes the pictures for the help pages (plan 2026-11-15-cortex-help-phase-1, decision 14).
 *
 * Copies the made-up Brain (scripts/help-demo/brain) into .help-demo/, starts the app in demo mode on its own
 * port with a scripted pretend Claude, drives it with its own Chrome (playwright-core, a fresh browser profile),
 * and writes help/images/<id>.webp for each entry in help/shots.json. Never touches the installed app, the real
 * Brain or the person's Chrome. Every shot starts from a fresh copy of the demo, so scenes never depend on each other.
 *
 * Run: node scripts/help-shots.ts [--only <id>]
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright-core';
import sharp, { type OverlayOptions } from 'sharp';
import type { HelpShot } from '../client/src/help/contract.ts';
import { TOUR_VERSION } from '../client/src/tour/steps.ts';
import { demoSafeEnv } from '../server/engine/demo-guard.ts';
import { codeFromRunningServer, signInUrl } from '../server/launcher.ts';
import { defaultDataDir, expandHomeFor, readSettings } from '../server/settings.ts';
import { createAppStore } from '../server/store/app-store.ts';
import { createChatPlaceStore } from '../server/store/chat-places.ts';
import { createTokenSavingsStore } from '../server/store/token-savings.ts';
import { demoGitEnv, redact } from './help-shots-lib.ts';

const ROOT = resolve(import.meta.dirname, '..');
const DEMO = join(ROOT, '.help-demo');
const BRAIN = join(DEMO, 'brain');
const DATA = join(DEMO, 'data');
const SEED = join(ROOT, 'scripts', 'help-demo', 'brain');
/** Files the attach scene picks: made up, kept with the demo seed and never from the person's disk. */
const SEED_FILES = join(ROOT, 'scripts', 'help-demo', 'files');
const IMAGES = join(ROOT, 'help', 'images');
const SHOTS = join(ROOT, 'help', 'shots.json');
/** Not the installed app's port (3877) and not the dev preview's (3878). */
const PORT = 3879;
const MAX_BYTES = 150 * 1024;
const FROZEN = '2026-11-20T09:30:00.000Z';
const VIEWPORT = { width: 1000, height: 760 };
const VIEWPORTS: Record<string, { width: number; height: number }> = {
  'chats-drawer': { width: 1000, height: 420 },
  'working-on': { width: 1000, height: 300 },
  'project-chat': { width: 1000, height: 560 },
  'project-chat-save': { width: 1000, height: 560 },
  'project-chat-list': { width: 1000, height: 400 },
  'project-links': { width: 1000, height: 420 },
  'restricted-projects': { width: 1000, height: 460 },
  'todos-drawer': { width: 1000, height: 600 },
  'skills-drawer': { width: 1000, height: 560 },
  // Wide enough that the search box keeps its whole placeholder beside the controls and the Collapse all button.
  'files-grid': { width: 960, height: 640 },
  'files-pages': { width: 920, height: 520 },
  'files-all': { width: 1400, height: 820 },
  'share-sheet': { width: 1200, height: 1000 },
  'share-section': { width: 1200, height: 900 },
  'delete-chat': { width: 1000, height: 420 },
  'todo-add': { width: 1000, height: 640 },
  // Tall enough for the Files and links block and the Assigned to field under it.
  'todo-edit': { width: 1000, height: 840 },
  'todo-updates': { width: 1000, height: 820 },
  'file-viewer': { width: 1000, height: 460 },
  palette: { width: 1000, height: 560 },
  'settings-prefs': { width: 1000, height: 1100 },
  'approvals-setting': { width: 1000, height: 1100 },
  'tokens-saved': { width: 1000, height: 1300 },
  'skill-levels': { width: 1000, height: 1300 },
  performance: { width: 1000, height: 1300 },
  'my-day': { width: 1000, height: 880 },
  'my-day-entry': { width: 1000, height: 820 },
  'my-day-tasks': { width: 1000, height: 900 },
  'timer-bar': { width: 1000, height: 420 },
  'connection-strip': { width: 1000, height: 360 },
  'log-time': { width: 1000, height: 700 },
  'log-time-add': { width: 1000, height: 720 },
  'help-drawer': { width: 1000, height: 760 },
  'guide-sheet': { width: 1000, height: 780 },
  'settings-todos-switch': { width: 1000, height: 1100 },
};
const NAVY = '#021b43';
const SEED_DATE = new Date('2026-11-12T10:00:00Z');

function log(line: string): void {
  console.log(`[help:shots] ${line}`);
}

/**
 * The real .help-demo folder, made if missing. Refuses a link, or anything that is not the folder of that
 * name in the app folder once links are followed.
 */
function demoRoot(): string {
  if (!existsSync(DEMO)) mkdirSync(DEMO);
  if (lstatSync(DEMO).isSymbolicLink()) throw new Error('Refusing to use .help-demo: it is a link.');
  const real = realpathSync(DEMO);
  if (real !== join(realpathSync(ROOT), '.help-demo'))
    throw new Error('Refusing to use .help-demo: it is not the folder in the app folder.');
  return real;
}

/** Refuses to delete or write anything outside .help-demo, following links (the path or its parent). */
function inDemo(p: string): string {
  const root = demoRoot();
  const full = resolve(p);
  // A missing path (or a dangling link, which rmSync removes without following) is judged by its folder.
  const real = existsSync(full) ? realpathSync(full) : join(realpathSync(dirname(full)), basename(full));
  if (!real.startsWith(root + sep)) throw new Error(`Refusing to touch ${full}: outside .help-demo.`);
  return full;
}

// -- the demo app ----------------------------------------------------------------------------------------------

let server: ChildProcess | null = null;

function touchAll(dir: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.name === '.git') continue;
    if (e.isDirectory()) touchAll(p);
    utimesSync(p, SEED_DATE, SEED_DATE);
  }
}

/** A fresh Brain (a git repo with one commit, so it looks real) and an empty data folder. */
function freshDemo(): void {
  rmSync(inDemo(BRAIN), { recursive: true, force: true });
  rmSync(inDemo(DATA), { recursive: true, force: true });
  mkdirSync(inDemo(DATA));
  cpSync(SEED, inDemo(BRAIN), { recursive: true });
  touchAll(BRAIN);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Alex Morgan', '-c', 'user.email=alex@example.test', ...args], {
      cwd: BRAIN,
      stdio: 'ignore',
      env: demoGitEnv(process.env, SEED_DATE),
    });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'Demo Brain');
}

/**
 * Scene-specific starting data, written before the demo app starts. The token ledger goes through the app's own
 * store module (never a hand-written file), into the demo data folder only.
 */
/** The repo's own files skill, so the library tools show their Upload button (it needs the skill's `add`). */
function copyFilesSkill(): void {
  cpSync(
    join(ROOT, 'brain-skills', 'tdsapp-files'),
    inDemo(join(BRAIN, '.claude', 'skills', 'tdsapp-files')),
    {
      recursive: true,
    },
  );
}

const SEEDERS: Record<string, () => Promise<void>> = {
  async 'files-grid'() {
    copyFilesSkill();
  },
  // A fixed choice, so the picture never depends on this Mac's own Claude Code settings.
  async 'approvals-setting'() {
    await createAppStore(inDemo(DATA)).update({ approvals: 'default' });
  },
  async 'tokens-saved'() {
    const store = createTokenSavingsStore(inDemo(DATA));
    const day = '2026-10-20';
    await store.add({ day, source: 'summary', measure: 'compacted', tokens: 184_000, dedupeKey: 'demo-a' });
    await store.add({ day, source: 'cache', measure: 'reused', tokens: 1_250_000, dedupeKey: 'demo-b' });
  },
  // One Northwind task is urgent, so with Working on set to Acme Heating the Tasks drawer shows its Urgent group.
  async 'todos-drawer'() {
    const file = inDemo(join(BRAIN, 'todo', '20261116-review-monthly-report.md'));
    const text = readFileSync(file, 'utf8');
    if (!/^urgent:/m.test(text))
      writeFileSync(file, text.replace(/^client: northwind$/m, 'client: northwind\nurgent: true'));
  },
  // A task Sam has held for a while that Alex has since changed: old enough not to be "New to you", so it shows
  // under Updated. Added here, so no other picture gets the section.
  async 'todo-updated'() {
    writeFileSync(
      inDemo(join(BRAIN, 'todo', '20261110-check-landing-page.md')),
      [
        '---',
        'assignee: sam-taylor',
        'assigned_to: sam-taylor',
        'assigned_at: 2026-11-10T09:00:00+00:00',
        'assigned_by: alex-morgan',
        'assigned_from: alex-morgan',
        'assigned_via: TDS Cortex',
        'title: "Check the Northwind landing page copy"',
        'due: 2026-11-25',
        'client: northwind',
        '---',
        'Read it through and fix anything that sounds off.',
        '',
        '## Updates',
        '',
        '- 18 Nov 2026, 15:12 UK: Alex Morgan (alex-morgan) changed the due date to 25 Nov 2026 (TDS Cortex).',
        '- 19 Nov 2026, 16:40 UK: Alex Morgan (alex-morgan) wrote: Prices changed today. Please use the new sheet.',
        '',
        '## Handover history',
        '',
        '- 10 Nov 2026, 09:00 UK: Alex Morgan passed it from alex-morgan to sam-taylor (TDS Cortex).',
        '',
      ].join('\n'),
    );
  },
  // The demo's earlier Acme chat belongs to the demo project, so the project's Chats tab has a past chat to list.
  async 'restricted-projects'() {
    // A made-up restricted project beside the demo one. Added here, so no other picture gets a badge.
    const dir = inDemo(join(BRAIN, 'clients', 'acme-heating', 'projects', 'staff-review'));
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'project.md'),
      [
        '---',
        'v: 1',
        'title: Staff review',
        'client: acme-heating',
        'ref: ACM7K3',
        'kind: one-off',
        'status: active',
        'health: green',
        'comms: green',
        'owner: sam-taylor',
        'visibility: restricted',
        'start: 2026-11-12',
        'created: 2026-11-12',
        'created_by: sam-taylor',
        '---',
        'A private look at how the Acme Heating team is working.',
        '',
      ].join('\n'),
    );
  },
  // Two links in the demo project, saved by the repo's own files skill (as Sam), so the Links switch has rows.
  async 'project-links'() {
    copyFilesSkill();
    // The repo's own projects skill, so the project can be changed and its links show Edit.
    cpSync(
      join(ROOT, 'brain-skills', 'tdsapp-projects'),
      inDemo(join(BRAIN, '.claude', 'skills', 'tdsapp-projects')),
      { recursive: true },
    );
    execFileSync('git', ['config', 'user.email', 'sam@example.test'], { cwd: BRAIN, stdio: 'ignore' });
    const script = join(BRAIN, '.claude', 'skills', 'tdsapp-files', 'scripts', 'tdsapp-files.cjs');
    const folder = 'clients/acme-heating/projects/boiler-quote-pack/files';
    for (const link of [
      {
        url: 'https://staging.acme-heating.example/umbraco/login',
        title: 'Acme Heating: staging login',
        type: 'staging',
        path: `${folder}/acme-heating-staging-login.html`,
      },
      {
        url: 'https://www.figma.com/design/acme-quote-pack',
        title: 'Quote pack designs',
        type: 'design',
        path: `${folder}/quote-pack-designs.html`,
      },
    ]) {
      execFileSync(process.execPath, [script, 'add-link'], {
        cwd: BRAIN,
        input: JSON.stringify(link),
        stdio: ['pipe', 'ignore', 'inherit'],
        env: { PATH: process.env.PATH ?? '', HOME: homedir(), BRAIN_ROOT: BRAIN },
      });
    }
  },
  async 'project-chat-list'() {
    // The repo's own projects skill, so the demo project can take a chat summary and rows offer Save to project.
    cpSync(
      join(ROOT, 'brain-skills', 'tdsapp-projects'),
      inDemo(join(BRAIN, '.claude', 'skills', 'tdsapp-projects')),
      { recursive: true },
    );
    await createChatPlaceStore(inDemo(DATA)).set('6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f', {
      client: 'acme-heating',
      project: 'acme-heating/boiler-quote-pack',
    });
  },
};

async function startServer(): Promise<{ token: string }> {
  const out: string[] = [];
  server = spawn(process.execPath, ['server/index.ts', '--no-open'], {
    cwd: ROOT,
    // No secrets or proxy settings (Jev's among them): the demo app never reaches the internet.
    env: {
      ...demoSafeEnv(process.env),
      TDS_CORTEX_DEMO: '1',
      TDS_BRAIN_PATH: BRAIN,
      TDS_BRAIN_APP_DATA: DATA,
      TDS_BRAIN_APP_PORT: String(PORT),
      TDS_BRAIN_SERVICE: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const proc = server;
  const collect = (b: Buffer) => out.push(String(b));
  proc.stdout?.on('data', collect);
  proc.stderr?.on('data', collect);
  let exited = false;
  proc.on('exit', () => {
    exited = true;
  });
  const runtime = join(DATA, 'runtime.json');
  for (let i = 0; i < 100; i++) {
    if (exited) throw new Error(`The demo server stopped at start-up:\n${redact(out.join(''))}`);
    if (existsSync(runtime)) {
      const token = (JSON.parse(readFileSync(runtime, 'utf8')) as { launchToken?: string }).launchToken;
      if (token && (await codeFromRunningServer(PORT, token)) !== null) return { token };
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`The demo server did not start in time:\n${redact(out.join(''))}`);
}

async function stopServer(): Promise<void> {
  const proc = server;
  server = null;
  if (!proc || proc.exitCode !== null) return;
  await new Promise<void>((done) => {
    const kill = setTimeout(() => proc.kill('SIGKILL'), 8000);
    proc.once('exit', () => {
      clearTimeout(kill);
      done();
    });
    proc.kill('SIGTERM');
  });
}

// -- scenes ----------------------------------------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function chooseClient(page: Page, name: string): Promise<void> {
  const input = page.locator('#client-select');
  await input.click();
  await input.fill(name);
  await page.getByRole('option', { name }).first().click();
}

/** Types a message on Home with a client picked (never Auto: that would ask a service on the internet). */
async function startChat(page: Page, client: string, text: string, waitFor: string): Promise<void> {
  await chooseClient(page, client);
  await page.locator('textarea.composer-input').fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.locator(waitFor).first().waitFor();
}

async function openDrawer(page: Page, name: 'Chats' | 'Tasks' | 'Skills' | 'Help'): Promise<void> {
  const rail = page.locator(`button.rail-item[data-dock-label="${name}"]`);
  await rail.click();
  await page.locator(`#drawer[aria-label="${name}"]:not([inert])`).waitFor();
}

async function closeDrawer(page: Page): Promise<void> {
  await page.locator('#drawer button.icon-btn[aria-label^="Close "]').first().click();
  await page.locator('#drawer[inert]').waitFor({ state: 'attached' });
}

async function goHome(page: Page): Promise<void> {
  await page.locator('button.rail-item[aria-label="Home"]').click();
  await page.locator('.home-composer').waitFor();
}

async function openApp(page: Page, name: 'Files'): Promise<void> {
  await page.locator(`button.rail-item[aria-label="${name}"]`).click();
  await page.locator('.lib-main').waitFor();
  await page.locator('.lib-list').first().waitFor();
}

/** Files on one client's library with a file's details open. */
async function openSharedFile(page: Page, client: string, fileName: string): Promise<void> {
  await openApp(page, 'Files');
  const pick = page.getByRole('combobox', { name: 'Library' });
  await pick.click();
  await pick.fill(client);
  await page
    .getByRole('option', { name: new RegExp(`^${client}`) })
    .first()
    .click();
  await page.locator(`.lib-open:has([title="${fileName}"])`).first().click();
  await page.locator('.lib-detail .lib-file', { hasText: fileName }).waitFor();
}

async function openMyDay(page: Page): Promise<void> {
  await page.locator('button.rail-item[aria-label="My day"]').click();
  await page.locator('.myday .lib-list li button').first().waitFor();
  await page.locator('.myday-totals').waitFor();
  await sleep(300);
}

/** Waits until every picture in view has loaded (a lazy one out of view never loads, and isn't in the shot). */
async function thumbsLoaded(page: Page): Promise<void> {
  try {
    await page.waitForFunction(
      () =>
        [...document.images].every((i) => {
          const r = i.getBoundingClientRect();
          const inView = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
          return !inView || (i.complete && i.naturalWidth > 0);
        }),
      null,
      {
        timeout: 15000,
      },
    );
  } catch (err) {
    const broken = await page.evaluate(() =>
      [...document.images].filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.src),
    );
    throw new Error(`Pictures that never loaded: ${broken.join(', ')}`, { cause: err });
  }
  await sleep(500);
}

/** Opens the right panel ("This chat") if it is shut. */
async function openThisChat(page: Page): Promise<void> {
  const toggle = page.locator('button.icon-btn[aria-label="Files and details"]');
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
  await page.locator('.inspector').waitFor();
}

/** Opens Settings and presses one of its tabs (the sheet remembers the last tab, so always press it). */
async function openSettingsTab(page: Page, tab: string | RegExp): Promise<void> {
  await page.locator('button.rail-item[aria-label="Settings"]').click();
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: tab })
    .click();
}

/** The Settings switch that lets the app change tasks (the demo Brain has a stand-in todo skill). */
async function enableTodoChanges(page: Page): Promise<void> {
  await openSettingsTab(page, 'General');
  await page.locator('#set-direct').click();
  await page.locator('#set-direct[aria-checked="true"]').waitFor();
  await goHome(page);
}

type Scene = (page: Page) => Promise<void>;

const SCENES: Record<string, Scene> = {
  async 'home-start'(page) {
    await goHome(page);
  },

  async 'working-on'(page) {
    // Pick a client from the chip in the top bar; the chip then names it and shows its cross.
    await goHome(page);
    await page.locator('#working-on').click();
    await page.locator('#working-on-select').fill('Acme');
    await page
      .getByRole('option', { name: /Acme Heating/ })
      .first()
      .click();
    await page.locator('.wo[data-on]').waitFor();
    await sleep(300);
  },

  async 'home-overview'(page) {
    // Pin a few things so the cards under the message box are not empty.
    await openDrawer(page, 'Tasks');
    // Most task sections start closed; open them so the first rows can be starred.
    await page.getByRole('button', { name: 'Open all sections' }).click();
    await page.locator('#drawer .star-btn').nth(0).click();
    await page.locator('#drawer .star-btn').nth(1).click();
    await closeDrawer(page);
    await openDrawer(page, 'Skills');
    await page.locator('#drawer .fold-head button').first().click();
    await page.locator('#drawer .star-btn').first().click();
    await closeDrawer(page);
    await openDrawer(page, 'Chats');
    await page.getByRole('radio', { name: 'Earlier' }).click();
    await page.locator('#drawer .star-btn').first().click();
    await closeDrawer(page);
    await goHome(page);
    await page.locator('.tray .card').first().waitFor();
    await sleep(600);
  },

  async 'chats-drawer'(page) {
    await startChat(page, 'Acme Heating', 'Summarise the call notes for me', '.msg-assistant');
    await goHome(page);
    await startChat(page, 'Northwind', 'Summarise the kick-off call for me', '.msg-assistant');
    await openDrawer(page, 'Chats');
    await page.locator('#drawer .line').nth(1).waitFor();
  },

  async 'project-chat'(page) {
    await page.locator('button.rail-item[aria-label="Projects"]').click();
    await page
      .getByRole('button', { name: /^Boiler quote pack/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'New chat for this project' }).click();
    await page.locator('.chat-drawer .composer-input').waitFor();
    // The chip and both pickers fill in once the project list has loaded.
    await page.locator('.chat-drawer .chat-drawer-name .chip').waitFor();
  },

  async 'project-chat-save'(page) {
    await page.locator('button.rail-item[aria-label="Projects"]').click();
    await page
      .getByRole('button', { name: /^Boiler quote pack/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'New chat for this project' }).click();
    await page.locator('.chat-drawer .chat-drawer-name .chip').waitFor();
    // Typed key by key, as a person would, then Hide chat: the question with its three answers.
    await page
      .locator('.chat-drawer .composer-input')
      .pressSequentially('What is still to do on this project?');
    await page.locator('.chat-drawer [aria-label="Hide chat"]').click();
    await page.getByRole('group', { name: 'Save or discard your message' }).waitFor();
  },

  async 'restricted-projects'(page) {
    await page.locator('button.rail-item[aria-label="Projects"]').click();
    await page.locator('.proj-row .restricted-badge').first().waitFor();
  },

  async 'project-links'(page) {
    await page.locator('button.rail-item[aria-label="Projects"]').click();
    await page
      .getByRole('button', { name: /^Boiler quote pack/ })
      .first()
      .click();
    await page.locator('nav[aria-label="Project sections"]').getByRole('button', { name: 'Files' }).click();
    await page.getByRole('radio', { name: /^Links/ }).click();
    await page.locator('.link-row').nth(1).waitFor();
  },

  async 'project-chat-list'(page) {
    await page.locator('button.rail-item[aria-label="Projects"]').click();
    await page
      .getByRole('button', { name: /^Boiler quote pack/ })
      .first()
      .click();
    // One chat from today, sent from the project, beside the earlier one the seeder placed here.
    await page.getByRole('button', { name: 'New chat for this project' }).click();
    await page.locator('.chat-drawer .chat-drawer-name .chip').waitFor();
    await page
      .locator('.chat-drawer .composer-input')
      .pressSequentially('What is still to do on this project?');
    await page.locator('.chat-drawer').getByRole('button', { name: 'Send' }).click();
    await page.locator('.chat-drawer .msg-assistant').waitFor();
    await page.locator('.chat-drawer [aria-label="Hide chat"]').click();
    await page.locator('nav[aria-label="Project sections"]').getByRole('button', { name: 'Chats' }).click();
    await page.locator('.proj-card .line').nth(1).waitFor();
  },

  async 'chat-reply'(page) {
    await startChat(page, 'Acme Heating', 'Summarise the call notes for me', '.msg-assistant');
  },

  async 'approval-card'(page) {
    await startChat(page, 'Acme Heating', 'approve the change to the call notes', '.approval');
  },

  async 'todos-drawer'(page) {
    // The change switch lives in Settings; the demo Brain has a stand-in todo skill so the button shows.
    await openSettingsTab(page, 'General');
    await page.locator('#set-direct').click();
    await page.locator('#set-direct[aria-checked="true"]').waitFor();
    await goHome(page);
    await openDrawer(page, 'Tasks');
    const seen = page.getByRole('button', { name: 'Mark all as seen' });
    if (await seen.count()) {
      await seen.click();
      // The drawer stays mounted, so "Marked as seen." would stay in the picture. Seen is saved, so a reload
      // brings back the plain list.
      await page.getByText('Marked as seen.').waitFor();
      await page.reload();
      // The shell remembers the open drawer, so after the reload Tasks may already be open.
      await page.locator('button.rail-item[data-dock-label="Tasks"]').waitFor();
      if (!(await page.locator('#drawer[aria-label="Tasks"]:not([inert])').count()))
        await openDrawer(page, 'Tasks');
    }
    await page.locator('#drawer .todo-add-btn, #drawer .todo-add-label').first().waitFor();
    // Working on last (a reload forgets it): Acme Heating narrows the list, and the urgent Northwind task still shows in its group.
    await page.locator('#working-on').click();
    await page.locator('#working-on-select').fill('Acme');
    await page
      .getByRole('option', { name: /Acme Heating/ })
      .first()
      .click();
    await page.locator('.wo[data-on]').waitFor();
    await sleep(300);
  },

  async 'skills-drawer'(page) {
    await openDrawer(page, 'Skills');
    await page.locator('#drawer .fold-head button').first().click();
    await page.locator('#drawer .star-btn').nth(1).click();
  },

  async 'files-grid'(page) {
    await openApp(page, 'Files');
    // Files opens on All work (Working on is off); this picture is one client's library, with Upload.
    const pick = page.getByRole('combobox', { name: 'Library' });
    await pick.click();
    await pick.fill('Acme Heating');
    await page
      .getByRole('option', { name: /^Acme Heating/ })
      .first()
      .click();
    await page
      .locator('.lib-filter')
      .getByRole('radio', { name: /^Images/ })
      .click();
    await page.locator('.img-tile img').first().waitFor();
    await thumbsLoaded(page);
    await page.locator('.img-tile .tick').first().check();
  },

  // Docs in the grid: the demo's Northwind proposal is a web page, so its tile shows a picture of the page.
  async 'files-pages'(page) {
    await openApp(page, 'Files');
    const pick = page.getByRole('combobox', { name: 'Library' });
    await pick.click();
    await pick.fill('Northwind');
    await page
      .getByRole('option', { name: /^Northwind/ })
      .first()
      .click();
    await page.locator('.lib-filter').getByRole('radio', { name: /^Docs/ }).click();
    await page.getByRole('radio', { name: /^Grid/ }).first().click();
    // The picture is drawn by a hidden Chrome the first time, which takes about a second.
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll<HTMLImageElement>('.doc-tile img')].some(
          (i) => i.complete && i.naturalWidth > 0,
        ),
      null,
      { timeout: 20000 },
    );
    await sleep(300);
  },

  // All work: the one picker set to every client's files, in cards by client, with the rail showing Files.
  async 'files-all'(page) {
    await openApp(page, 'Files');
    const pick = page.getByRole('combobox', { name: 'Library' });
    await pick.click();
    await pick.fill('All work');
    await page
      .getByRole('option', { name: /^All work/ })
      .first()
      .click();
    await page.locator('.lib-main .card').first().waitFor();
    await sleep(300);
  },

  // Share with client: the sheet for a file that is not shared yet. The demo's Northwind proposal starts shared,
  // so it is stopped first; Tom Reed is ticked and a short message is typed.
  async 'share-sheet'(page) {
    await openSharedFile(page, 'Northwind', '2026-11-proposal.html');
    await page.getByRole('button', { name: 'Stop sharing', exact: true }).click();
    await page.getByRole('button', { name: 'Stop sharing', exact: true }).last().click();
    await page.getByRole('button', { name: /^Share with client/ }).click();
    const sheet = page.locator('.share-sheet');
    await sheet.waitFor();
    await sheet.getByRole('checkbox', { name: /Tom Reed/ }).check();
    await sheet
      .getByLabel('Message (optional)')
      .fill('Hi Tom, here is the proposal we talked about. Shout if anything needs changing.');
    await sleep(300);
  },

  // The Shared with client section on a file Jo Bloggs has opened and approved.
  async 'share-section'(page) {
    await openSharedFile(page, 'Acme Heating', '2026-10-summary.pdf');
    await page.locator('.share-section').waitFor();
    await page.getByText('Approved by Jo Bloggs').waitFor();
    await sleep(300);
  },

  // -- Phase 2 scenes --------------------------------------------------------------------------------------------

  async 'attach-files'(page) {
    await goHome(page);
    await chooseClient(page, 'Acme Heating');
    await page
      .locator('.home-composer input[type="file"]')
      .setInputFiles([join(SEED_FILES, 'visit-notes.txt'), join(SEED_FILES, 'page-figures.csv')]);
    await page.locator('.home-composer .file-chip[data-status="ready"]').nth(1).waitFor();
    await sleep(300);
  },

  async 'level-line'(page) {
    await startChat(page, 'Acme Heating', 'Summarise the call notes for me', '.msg-assistant');
    await page.locator('.level-line').waitFor();
    // One idea per picture: the meter above is left out.
    await page.locator('.context-foot').evaluate((el) => ((el as HTMLElement).style.visibility = 'hidden'));
  },

  async 'context-meter'(page) {
    await startChat(page, 'Acme Heating', 'Summarise the call notes for me', '.msg-assistant');
    await page.locator('.context-meter').waitFor();
    await page.locator('.level-line').evaluate((el) => ((el as HTMLElement).style.visibility = 'hidden'));
  },

  async 'chat-details'(page) {
    await startChat(page, 'Acme Heating', 'Summarise the call notes for me', '.msg-assistant');
    await openThisChat(page);
    await page.getByRole('radio', { name: 'Details' }).click();
    await page.locator('.inspector dl.kv').waitFor();
    // Left out of the picture: when the chat started, how Approvals reads the real ~/.claude settings, and the
    // terminal line (it holds this run's chat id).
    await page.evaluate(() => {
      for (const dt of document.querySelectorAll('.inspector dl.kv dt')) {
        const label = dt.textContent ?? '';
        if (/^(Started|Approvals|Continue in the terminal)$/.test(label)) {
          dt.nextElementSibling?.remove();
          dt.remove();
        }
      }
    });
  },

  async 'chat-files'(page) {
    await startChat(page, 'Acme Heating', 'approve the change to the call notes', '.approval');
    await page.getByRole('button', { name: 'Allow', exact: true }).first().click();
    await page.locator('.msg-assistant').first().waitFor();
    await openThisChat(page);
    await page.getByRole('radio', { name: 'Files' }).click();
    await page.locator('.inspector .files-row').first().waitFor();
    await sleep(600);
  },

  async 'delete-chat'(page) {
    await openDrawer(page, 'Chats');
    await page.getByRole('radio', { name: 'Earlier' }).click();
    await page.locator('#drawer button[aria-label^="Delete chat:"]').first().click();
    await page.locator('#drawer .undo-line').waitFor();
  },

  async 'todo-add'(page) {
    await enableTodoChanges(page);
    await openDrawer(page, 'Tasks');
    await page.locator('#drawer .todo-add-btn, #drawer .todo-add-label').first().click();
    // The add form opens in the task panel, beside the drawer.
    const form = page.locator('.todo-panel form[aria-label="Add a task"]');
    await form
      .getByRole('textbox', { name: 'What needs doing?' })
      .fill('Call the office manager about the quote');
    await form.getByLabel('Due date (optional)').fill('2026-11-24');
    await form.getByLabel('Assigned to').selectOption({ label: 'Alex Morgan' });
    await sleep(300);
  },

  async 'todo-edit'(page) {
    await enableTodoChanges(page);
    await openDrawer(page, 'Tasks');
    // Most task sections start closed; open them so the first row shows.
    await page.getByRole('button', { name: 'Open all sections' }).click();
    // A row's title opens the task; Edit is in the panel's header band.
    await page.locator('#drawer .todo-open').first().click();
    await page.locator('.todo-panel .todo-head-edit').click();
    // Editing happens in the task panel, beside the drawer.
    await page.locator('.todo-panel form[aria-label^="Edit "]').waitFor();
    await sleep(300);
  },

  async 'todo-updated'(page) {
    await enableTodoChanges(page);
    await openDrawer(page, 'Tasks');
    // "New to you" stays in the picture: the page explains how the two sections differ. Both start closed now
    // (only Urgent and Today start open), so open them as a person would.
    await page.getByRole('button', { name: 'Open all sections' }).click();
    await page.locator('#drawer').getByText('Alex added an update', { exact: false }).first().waitFor();
    await sleep(300);
  },

  async 'todo-updates'(page) {
    await enableTodoChanges(page);
    await openDrawer(page, 'Tasks');
    // The task sits in "New to you", which starts closed.
    await page.getByRole('button', { name: 'Open all sections' }).click();
    await page
      .locator('#drawer')
      .getByRole('button', { name: 'Send the boiler quote to Acme Heating', exact: true })
      .click();
    // Reading happens in the task panel, beside the drawer: the Updates list sits under the files.
    await page.locator('.todo-panel .todo-updates li').first().waitFor();
    await sleep(300);
  },

  async 'settings-todos-switch'(page) {
    await openSettingsTab(page, 'General');
    await page.locator('#set-direct').waitFor();
  },

  async 'file-viewer'(page) {
    // A page Claude changed in a chat, opened large from the Files tab.
    await startChat(page, 'Acme Heating', 'approve the change to the call notes', '.approval');
    await page.getByRole('button', { name: 'Allow', exact: true }).first().click();
    await page.locator('.msg-assistant').first().waitFor();
    await openThisChat(page);
    await page.getByRole('radio', { name: 'Files' }).click();
    await page.locator('.inspector .files-row').first().click();
    await page.locator('.inspector .files-actions button[aria-label^="Open "]').click();
    await page.locator('.viewer-drawer .viewer-body').waitFor();
    await sleep(600);
  },

  async palette(page) {
    await page.keyboard.press('Control+k');
    const input = page.locator('.palette-input');
    await input.waitFor();
    await input.fill('october');
    await page.locator('.palette-list .opt').first().waitFor();
    await sleep(600);
  },

  async 'settings-prefs'(page) {
    await openSettingsTab(page, 'General');
    await page.locator('section[aria-labelledby="prefs-h"]').waitFor();
  },

  async 'approvals-setting'(page) {
    await openSettingsTab(page, 'Claude');
    await page.locator('section[aria-labelledby="approvals-h"]').scrollIntoViewIfNeeded();
  },

  async 'tokens-saved'(page) {
    await openSettingsTab(page, 'Claude');
    await page.locator('section[aria-labelledby="saved-h"] dl.kv').waitFor();
    await page.locator('section[aria-labelledby="saved-h"]').scrollIntoViewIfNeeded();
    // Today and the last 7 and 30 days follow the real date: only the total since the first day stays in.
    await page.evaluate(() => {
      for (const dt of document.querySelectorAll('section[aria-labelledby="saved-h"] dl.kv dt')) {
        if (/^(Today|Last \d+ days)$/.test(dt.textContent ?? '')) {
          dt.nextElementSibling?.remove();
          dt.remove();
        }
      }
    });
  },

  async profile(page) {
    await page.locator('button[aria-label$=": your profile"]').click();
    await page.locator('section[aria-labelledby="profile-h"]').waitFor();
  },

  async 'skill-levels'(page) {
    await openSettingsTab(page, 'Skill levels');
    await page.locator('section[aria-labelledby="levels-h"] .levels-row').first().waitFor();
    await page.locator('section[aria-labelledby="levels-h"]').scrollIntoViewIfNeeded();
  },

  // Demo mode serves a made-up report (server/performance/demo.ts), never this Mac's real logs.
  async performance(page) {
    await openSettingsTab(page, 'Performance');
    await page.locator('section[aria-labelledby="perf-summary-h"] dl').first().waitFor();
    await page.locator('section[aria-labelledby="perf-summary-h"]').scrollIntoViewIfNeeded();
  },

  // Demo mode serves a made-up day (server/time/demo.ts): Toolbox connected, four entries, Totals by work item.
  async 'my-day'(page) {
    await openMyDay(page);
  },

  // The same day's "Tasks with no time yet" card: the demo's one task record (server/time/demo.ts).
  async 'my-day-tasks'(page) {
    await openMyDay(page);
    const card = page.locator('section[aria-labelledby="myday-tasks-h"]');
    await card.locator('.myday-task').first().waitFor();
    await card.scrollIntoViewIfNeeded();
    await sleep(300);
  },

  // The same day with the retainer entry open: the Work item field, then the Task field under it.
  async 'my-day-entry'(page) {
    await openMyDay(page);
    await page.locator('.myday .lib-list li button', { hasText: 'Drafted the monthly SEO report' }).click();
    await page.locator('form.myday-form select[id$="-task"]').waitFor();
    await sleep(400);
  },

  // Start timer in My day asks what it is for, then the green timer slides in above the page. The server holds the real
  // start time and the browser clock is frozen, so the clock is set to exactly 23 minutes 41 seconds after it.
  async 'timer-bar'(page) {
    await openMyDay(page);
    await page.getByRole('button', { name: 'Start timer', exact: true }).click();
    await page.getByLabel('What is it for?').fill('Update the service pages');
    await page.getByLabel('Work item', { exact: true }).selectOption({ label: 'Northwind Heating: SEO' });
    await page.locator('form.timelog-form').getByRole('button', { name: 'Start timer', exact: true }).click();
    await page.locator('.timer-chip .timer-clock').waitFor();
    const startedAt = await page.evaluate(async () => {
      const res = await fetch('/api/time/timer');
      return ((await res.json()) as { startedAt: string }).startedAt;
    });
    await page.clock.setFixedTime(new Date(Date.parse(startedAt) + (23 * 60 + 41) * 1000));
    await sleep(1500);
  },

  // The connection strip: the demo's Toolbox is always connected, so the status answer is swapped for a lost one.
  async 'connection-strip'(page) {
    await page.route('**/api/time/status', (route) =>
      route.fulfill({
        json: {
          connection: { state: 'lost', origin: 'https://toolbox.example.com', reason: 'expired' },
          address: { url: 'https://toolbox.example.com', source: 'settings' },
          earliest: '2026-09-26',
          today: '2026-11-27',
        },
      }),
    );
    await page.locator('button.rail-item[aria-label="My day"]').click();
    await page.locator('.conn-strip .btn').waitFor();
    await page.mouse.move(700, 300);
    await sleep(600);
  },

  // Log time on a project page: the work item and its task, "Use this work item next time for this project", then Save.
  async 'log-time'(page) {
    await page.locator('button.rail-item[aria-label="Projects"]').click();
    await page
      .getByRole('button', { name: /^Boiler quote pack/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Log time', exact: true }).click();
    const form = page.locator('form.timelog-form');
    await form.waitFor();
    await form.getByLabel('Work item', { exact: true }).selectOption({ label: 'Brightside Dental' });
    await form.getByLabel('Sub-item (optional)').selectOption({ label: 'November SEO' });
    await form.getByLabel('Minutes').fill('45');
    await sleep(300);
  },

  // Log time on a project Cortex has no work item for yet (no demo work item carries a project's key, and nothing is
  // remembered): the quiet line and Add to Toolbox show until a work item is picked (plan 2026-12-09).
  async 'log-time-add'(page) {
    await page.locator('button.rail-item[aria-label="Projects"]').click();
    await page
      .getByRole('button', { name: /^Boiler quote pack/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Log time', exact: true }).click();
    const form = page.locator('form.timelog-form');
    await form.waitFor();
    await form.getByRole('button', { name: 'Add to Toolbox' }).waitFor();
    await sleep(300);
  },

  // Opened from the Tasks drawer's own Help button, so it shows the page for the screen you are on.
  async 'help-drawer'(page) {
    await openDrawer(page, 'Tasks');
    await page.locator('#drawer button[aria-label^="Help: "]').first().click();
    await page.locator('#drawer[aria-label="Help"]:not([inert]) .help-page').waitFor();
    await thumbsLoaded(page);
  },

  async 'guide-sheet'(page) {
    await openDrawer(page, 'Help');
    await page.getByRole('button', { name: 'Open the Cortex Guide' }).click();
    await page.locator('.guide .guide-contents').waitFor();
    await page.locator('.guide .guide-page').waitFor();
    await thumbsLoaded(page);
  },
};

// -- pictures --------------------------------------------------------------------------------------------------

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxOf(page: Page, selector: string): Promise<Box> {
  const loc = page.locator(selector).first();
  await loc.waitFor({ state: 'visible' });
  const box = await loc.boundingBox();
  if (!box) throw new Error(`"${selector}" has no size on the page.`);
  return box;
}

/** The person's real Brain folders, from the installed app's settings and the default (read only). */
function realBrains(home: string): string[] {
  const brains = new Set([join(home, 'agencybrain')]);
  const chosen = readSettings(defaultDataDir(home)).brainPath;
  if (chosen) brains.add(resolve(expandHomeFor(chosen, home)));
  return [...brains];
}

/**
 * Words that must never appear in a picture: the person's username and home folder, and, from each real
 * Brain (read only), its client folder names (also with - and _ as spaces) and client display names.
 */
function forbiddenWords(): string[] {
  const home = homedir();
  const words = new Set<string>();
  const add = (w: string) => {
    const t = w.trim();
    if (t.length < 3) return;
    words.add(t);
    words.add(t.replace(/[-_]+/g, ' '));
  };
  const name = userInfo().username;
  if (name) add(name);
  add(home);
  for (const brain of realBrains(home)) {
    const live = join(brain, 'clients');
    try {
      for (const f of readdirSync(live)) if (!f.startsWith('.') && !f.startsWith('_')) add(f);
    } catch {
      // no clients folder
    }
    try {
      const accounts = JSON.parse(readFileSync(join(brain, '.claude', 'accounts.json'), 'utf8')) as unknown;
      if (accounts && typeof accounts === 'object' && !Array.isArray(accounts)) {
        for (const [key, v] of Object.entries(accounts)) {
          add(key);
          const shown = v && typeof v === 'object' ? (v as { name?: unknown }).name : null;
          if (typeof shown === 'string') add(shown);
        }
      }
    } catch {
      // missing or unreadable
    }
  }
  return [...words];
}

/**
 * The text a reader could see in the picture: the crop element's own text, plus every text node, field value
 * and picture description anywhere on the page that overlaps the clip (menus, toasts and other overlays sit
 * outside the crop element). Over-inclusive on purpose: hidden-but-present text counts too.
 */
async function visibleText(page: Page, selector: string, clip: Box): Promise<string> {
  const inCrop = await page
    .locator(selector)
    .first()
    .evaluate((el) => {
      // biome-ignore lint/performance/useDomNodeTextContent: the rendered text is what a reader sees
      return (el as HTMLElement).innerText;
    });
  const inClip = await page.evaluate((c) => {
    const hits = (r: DOMRect) =>
      r.width > 0 &&
      r.height > 0 &&
      r.right > c.x &&
      r.left < c.x + c.width &&
      r.bottom > c.y &&
      r.top < c.y + c.height;
    const parts: string[] = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent ?? '';
      if (!text.trim()) continue;
      range.selectNodeContents(n);
      if ([...range.getClientRects()].some(hits)) parts.push(text);
    }
    const attrs = ['alt', 'title', 'aria-label', 'placeholder'];
    for (const el of document.querySelectorAll(
      'input, textarea, select, [alt], [title], [aria-label], [placeholder]',
    )) {
      if (!hits(el.getBoundingClientRect())) continue;
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      )
        parts.push(el.value);
      for (const a of attrs) parts.push(el.getAttribute(a) ?? '');
    }
    return parts.join('\n');
  }, clip);
  return `${inCrop}\n${inClip}`;
}

function assertClean(id: string, text: string, words: string[]): void {
  const lower = text.toLowerCase();
  for (const w of words) {
    if (lower.includes(w.toLowerCase())) {
      throw new Error(
        `Shot "${id}" shows text that looks real ("${w.length > 3 ? `${w.slice(0, 2)}...` : w}"). Nothing was saved.`,
      );
    }
  }
}

function calloutSvg(n: number, size: number): Buffer {
  const r = size / 2;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      `<circle cx="${r}" cy="${r}" r="${r - size * 0.045}" fill="${NAVY}" stroke="#ffffff" stroke-width="${size * 0.09}"/>` +
      `<text x="${r}" y="${r}" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="${size * 0.55}">${n}</text></svg>`,
  );
}

async function encode(png: Buffer): Promise<Buffer> {
  for (const quality of [92, 86, 80, 74, 68, 60, 50]) {
    const out = await sharp(png).webp({ quality, effort: 6, smartSubsample: true }).toBuffer();
    if (out.length <= MAX_BYTES) return out;
  }
  throw new Error('A picture would be larger than 150 KB even at low quality. Crop it tighter.');
}

async function samePixels(file: string, next: Buffer): Promise<boolean> {
  if (!existsSync(file)) return false;
  const [a, b] = await Promise.all([
    sharp(file).raw().toBuffer({ resolveWithObject: true }),
    sharp(next).raw().toBuffer({ resolveWithObject: true }),
  ]);
  return a.info.width === b.info.width && a.info.height === b.info.height && a.data.equals(b.data);
}

async function takeShot(browser: Browser, shot: HelpShot, words: string[]): Promise<'written' | 'unchanged'> {
  const scene = SCENES[shot.scene];
  if (!scene) throw new Error(`Shot "${shot.id}" names a scene that does not exist: "${shot.scene}".`);
  freshDemo();
  // The demo person has taken the tour and read every note, so neither covers a picture.
  await createAppStore(inDemo(DATA)).update({ tourSeen: TOUR_VERSION, whatsNewSeen: '9999.0.0' });
  await SEEDERS[shot.scene]?.();
  const { token } = await startServer();
  const context = await browser.newContext({
    viewport: VIEWPORTS[shot.id] ?? VIEWPORT,
    deviceScaleFactor: 2,
    colorScheme: 'light',
    timezoneId: 'Europe/London',
    locale: 'en-GB',
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    await page.clock.install({ time: new Date(FROZEN) });
    const code = await codeFromRunningServer(PORT, token);
    if (!code) throw new Error('The demo server would not give a sign-in code.');
    await page.goto(signInUrl(PORT, code));
    await page.locator('.home-composer').waitFor();
    await scene(page);
    await sleep(400);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.mouse.move(0, 0);
    if (shot.hover) {
      await page.locator(shot.hover).first().hover();
      await sleep(300);
    }

    await page.locator(shot.crop).first().scrollIntoViewIfNeeded();
    const pad = shot.pad ?? 16;
    const crop = await boxOf(page, shot.crop);
    const vp = page.viewportSize() ?? VIEWPORT;
    const x = Math.max(0, Math.floor(crop.x - pad));
    const y = Math.max(0, Math.floor(crop.y - pad));
    const clip = {
      x,
      y,
      width: Math.min(vp.width - x, Math.ceil(crop.x + crop.width + pad) - x),
      height: Math.min(vp.height - y, Math.ceil(crop.y + crop.height + pad) - y),
    };
    assertClean(shot.id, await visibleText(page, shot.crop, clip), words);
    let image = await page.screenshot({ clip, animations: 'disabled', caret: 'hide', type: 'png' });

    const dot = 22 * 2;
    const layers: OverlayOptions[] = [];
    for (const c of shot.callouts ?? []) {
      const box = await boxOf(page, c.target);
      // Sits on the target's top-left corner, just outside it, kept inside the picture.
      const left = Math.round(Math.min(Math.max((box.x - clip.x) * 2 - dot * 0.8, 0), clip.width * 2 - dot));
      const top = Math.round(Math.min(Math.max((box.y - clip.y) * 2 - dot * 0.8, 0), clip.height * 2 - dot));
      layers.push({ input: calloutSvg(c.n, dot), left, top });
    }
    if (layers.length > 0) image = await sharp(image).composite(layers).png().toBuffer();

    const webp = await encode(image);
    const file = join(IMAGES, `${shot.id}.webp`);
    if (await samePixels(file, webp)) return 'unchanged';
    mkdirSync(IMAGES, { recursive: true });
    writeFileSync(file, webp);
    log(`${shot.id}.webp ${(webp.length / 1024).toFixed(0)} KB`);
    return 'written';
  } finally {
    await context.close();
    await stopServer();
  }
}

// -- main ------------------------------------------------------------------------------------------------------

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const onlyAt = args.indexOf('--only');
  const only = onlyAt >= 0 ? args[onlyAt + 1] : null;
  if (onlyAt >= 0 && !only) {
    console.error('Give a shot id after --only.');
    return 1;
  }
  const shots = JSON.parse(readFileSync(SHOTS, 'utf8')) as HelpShot[];
  const chosen = only ? shots.filter((s) => s.id === only) : shots;
  if (chosen.length === 0) {
    console.error(`No shot named "${only}" in help/shots.json.`);
    return 1;
  }
  const words = forbiddenWords();

  log('Building the client.');
  execFileSync('pnpm', ['build'], { cwd: ROOT, stdio: 'ignore' });

  let browser: Browser | null = null;
  const counts = { written: 0, unchanged: 0 };
  try {
    // Chrome as installed, driven with a brand-new profile: never the person's own.
    browser = await chromium.launch({ channel: 'chrome' });
    for (const shot of chosen) counts[await takeShot(browser, shot, words)]++;
    log(`Done: ${counts.written} changed, ${counts.unchanged} unchanged.`);
    return 0;
  } catch (err) {
    console.error(`[help:shots] ${redact(err instanceof Error ? err.message : String(err))}`);
    return 1;
  } finally {
    await browser?.close().catch(() => {});
    await stopServer();
  }
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void stopServer().then(() => process.exit(1));
  });
}
process.exitCode = await main();
