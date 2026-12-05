import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LIBRARY_ALL_MAX } from '../../shared/contract.ts';
import { listClients } from './clients.ts';
import { createLibrary, type LibraryOptions } from './library.ts';
import type { ProjectsIndex } from './projects.ts';

const temps: string[] = [];
afterAll(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

function brain(files: Record<string, number>): string {
  const root = mkdtempSync(join(tmpdir(), 'tba-all-'));
  temps.push(root);
  mkdirSync(join(root, 'clients'), { recursive: true });
  for (const [rel, at] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, rel.endsWith('.md') ? `# ${rel}` : 'x');
    utimesSync(p, at, at);
  }
  return root;
}

function lib(root: string, over: Partial<LibraryOptions> = {}) {
  return createLibrary(root, { clients: () => listClients(root), ...over });
}

const names = (r: { files: { item: { name: string } }[] }) => r.files.map((f) => f.item.name);

describe('library all (Files area, All clients)', () => {
  it('lists client and shared files, images and documents, newest first, never personal', async () => {
    const l = lib(
      brain({
        'clients/acme/old.md': 1000,
        'clients/northwind/pic.png': 4000,
        'templates/tpl.md': 3000,
        'clients/acme/mid.md': 2000,
        'personal/me/diary.md': 9000,
        'personal/me/me.png': 9500,
      }),
    );
    const r = await l.all();
    expect(names(r)).toEqual(['pic.png', 'tpl.md', 'mid.md', 'old.md']);
    expect(r.files.map((f) => f.scope.kind)).toEqual(['client', 'shared', 'client', 'client']);
    expect(r.files.some((f) => f.scope.kind === 'personal')).toBe(false);
    expect(r.total).toBe(4);
    expect(r.truncated).toBe(false);
    expect(r.partial).toBe(false);
  });

  it('breaks ties by title', async () => {
    const l = lib(brain({ 'clients/acme/b.md': 1000, 'clients/acme/a.md': 1000 }));
    expect(names(await l.all())).toEqual(['a.md', 'b.md']);
  });

  it(`caps at ${LIBRARY_ALL_MAX} and says so`, async () => {
    const files: Record<string, number> = {};
    for (let i = 0; i < LIBRARY_ALL_MAX + 5; i++) files[`clients/acme/f${i}.md`] = 1000 + i;
    const r = await lib(brain(files)).all();
    expect(r.files).toHaveLength(LIBRARY_ALL_MAX);
    expect(r.total).toBe(LIBRARY_ALL_MAX + 5);
    expect(r.truncated).toBe(true);
    expect(r.files[0]?.item.name).toBe(`f${LIBRARY_ALL_MAX + 4}.md`);
  });

  it('never builds personal, and a cold scope past the budget is partial without sinking the rest', async () => {
    const root = brain({
      'personal/me/diary.md': 9000,
      'clients/acme/a.md': 1000,
      'clients/northwind/b.md': 2000,
    });
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const walked: string[] = [];
    const l = lib(root, {
      search: { budgetMs: 30, concurrency: 3 },
      afterWalk: (s) => {
        walked.push(s);
        return s === 'client:northwind' ? gate : undefined;
      },
    });
    const first = await l.all();
    expect(first.partial).toBe(true);
    expect(names(first)).toEqual(['a.md']);
    expect(walked.some((s) => s.startsWith('personal'))).toBe(false);
    release();
    await new Promise((d) => setTimeout(d, 50));
    const second = await l.all();
    expect(second.partial).toBe(false);
    expect(names(second)).toEqual(['b.md', 'a.md']);
  });

  it("leaves out a restricted project's files (plan 2026-11-27, decision 5)", async () => {
    const SECRET = 'clients/acme/projects/secret';
    const hiding: () => Promise<ProjectsIndex> = async () => ({
      cards: [],
      byKey: () => null,
      keysForPath: (rel: string) => (rel.startsWith(`${SECRET}/`) ? ['acme/secret'] : []),
      resolve: () => ({ how: 'none' }),
      hiddenPath: (rel) => rel.startsWith(`${SECRET}/`),
      hiddenKey: (key) => key === 'acme/secret',
      hiddenCount: 1,
    });
    const root = brain({ [`${SECRET}/plan.md`]: 3000, 'clients/acme/open.md': 1000 });
    const r = await lib(root, { projects: hiding }).all();
    expect(names(r)).toEqual(['open.md']);
    expect(r.total).toBe(1);
  });

  it('answers an empty list for an empty brain', async () => {
    expect(await lib(brain({})).all()).toEqual({ files: [], total: 0, truncated: false, partial: false });
  });
});
