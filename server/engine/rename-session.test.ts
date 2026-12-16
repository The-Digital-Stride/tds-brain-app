import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRenameSession } from './rename-session.ts';
import { projectDirName } from './trash-session.ts';

const ID = '11111111-2222-4333-8444-555555555555';
const OLD = new Date('2026-11-01T10:00:00Z');
let tmp: string;
let brain: string;
let file: string;

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'rename-session-')));
  brain = join(tmp, 'brain');
  mkdirSync(brain);
  const dir = join(tmp, 'config', 'projects', projectDirName(brain));
  mkdirSync(dir, { recursive: true });
  file = join(dir, `${ID}.jsonl`);
  writeFileSync(file, '{}\n');
  utimesSync(file, OLD, OLD);
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const make = () =>
  createRenameSession({
    configDir: join(tmp, 'config'),
    env: {},
    rename: async (_id, title) => writeFileSync(file, `${title}\n`, { flag: 'a' }),
  });

describe('createRenameSession', () => {
  it('saves the name and puts the old date back for an earlier chat', async () => {
    await make()(ID, 'New name', { dir: brain, keepDate: true });
    expect(readFileSync(file, 'utf8')).toContain('New name');
    expect(statSync(file).mtime).toEqual(OLD);
  });

  it('leaves the date alone for a chat in use', async () => {
    await make()(ID, 'New name', { dir: brain, keepDate: false });
    expect(statSync(file).mtimeMs).toBeGreaterThan(OLD.getTime());
  });

  it('still saves the name when the file is somewhere else, and passes a failure on', async () => {
    const rename = vi.fn(async () => {});
    await createRenameSession({ rename, configDir: join(tmp, 'nowhere'), env: {} })(ID, 'N', {
      dir: brain,
      keepDate: true,
    });
    expect(rename).toHaveBeenCalledWith(ID, 'N', { dir: brain });
    rename.mockRejectedValueOnce(new Error('missing'));
    await expect(
      createRenameSession({ rename, env: {} })(ID, 'N', { dir: brain, keepDate: true }),
    ).rejects.toThrow('missing');
  });
});
