import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { historyDir } from './trash-session.ts';

export interface RenameDeps {
  /** The Claude Agent SDK's `renameSession`: adds a custom title to the chat's history file. */
  rename: (sessionId: string, title: string, opts: { dir: string }) => Promise<void>;
  configDir?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Names a chat in Claude Code's own history, so the name lasts and shows in the terminal too. Writing the name changes
 * the file's date, which is the chat's "last used"; with `keepDate` the old date is put back, so an earlier chat stays
 * where it was in the list. Putting it back is best effort: a chat that moves up the list still has its name.
 */
export function createRenameSession(deps: RenameDeps) {
  return async function renameSession(
    id: string,
    title: string,
    opts: { dir: string; keepDate: boolean },
  ): Promise<void> {
    const folder = opts.keepDate ? await historyDir(opts.dir, deps) : null;
    const file = folder ? join(folder, `${id}.jsonl`) : null;
    const before = file ? await fsp.lstat(file).catch(() => null) : null;
    await deps.rename(id, title, { dir: opts.dir });
    if (file && before?.isFile()) await fsp.utimes(file, before.atime, before.mtime).catch(() => {});
  };
}
