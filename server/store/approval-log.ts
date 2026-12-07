import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { AppPermissionMode } from '../../shared/contract.ts';
import type { ApprovalPlace } from '../engine/approval-subject.ts';

/**
 * A list of the approval cards this Mac's chats showed and what the person chose, in the app's own data
 * folder (never the brain). It is there so the Brain's allow rules can be widened where people keep being
 * asked the same thing. Only the request's shape is kept (see server/engine/approval-subject.ts): no message
 * text, no file contents, no full commands. Chats cannot read it: the engine is refused the data folder's
 * .json files. Writes are queued one at a time and a failed write is dropped quietly: the log must never get
 * in the way of an answer.
 */
export const APPROVAL_LOG_FILE = 'approval-log.json';
/** The newest entries kept; older ones are dropped. */
export const APPROVAL_LOG_KEEP = 1000;

export type ApprovalChoice = 'allowed' | 'allowed-for-chat' | 'denied' | 'cancelled' | 'refused';

export interface ApprovalEntry {
  /** When the card was answered (ISO). */
  at: string;
  /** The tool's name, e.g. `Bash`, `Edit`, `mcp__claude_ai_Gmail__create_draft`. */
  tool: string;
  what: string;
  where: ApprovalPlace | null;
  /** The main chat, or a helper it started. */
  by: 'chat' | 'helper';
  /** The approval mode the chat started in. */
  mode: AppPermissionMode;
  card: 'approval' | 'merge-or-push';
  /** `refused`: the app said no itself (a command too long to show). `cancelled`: the turn ended first. */
  choice: ApprovalChoice;
}

export interface ApprovalLogFile {
  version: 1;
  /** Oldest first. */
  entries: ApprovalEntry[];
}

export interface ApprovalLog {
  record(entry: Omit<ApprovalEntry, 'at'>): void;
  read(): Promise<ApprovalLogFile>;
}

const CHOICES: readonly string[] = ['allowed', 'allowed-for-chat', 'denied', 'cancelled', 'refused'];
const PLACES: readonly string[] = ['brain', 'brain-settings', 'attachment', 'outside'];
const MODES: readonly string[] = ['default', 'acceptEdits', 'auto'];
const MAX_TOOL_CHARS = 120;
const MAX_WHAT_CHARS = 240;

function cleanEntry(raw: unknown): ApprovalEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.at !== 'string' || Number.isNaN(Date.parse(e.at))) return null;
  if (typeof e.tool !== 'string' || !e.tool || typeof e.what !== 'string') return null;
  if (!CHOICES.includes(e.choice as string) || !MODES.includes(e.mode as string)) return null;
  if (e.where !== null && !PLACES.includes(e.where as string)) return null;
  if (e.by !== 'chat' && e.by !== 'helper') return null;
  if (e.card !== 'approval' && e.card !== 'merge-or-push') return null;
  return {
    at: e.at,
    tool: e.tool.slice(0, MAX_TOOL_CHARS),
    what: e.what.slice(0, MAX_WHAT_CHARS),
    where: e.where as ApprovalPlace | null,
    by: e.by,
    mode: e.mode as AppPermissionMode,
    card: e.card,
    choice: e.choice as ApprovalChoice,
  };
}

function clean(raw: unknown): ApprovalLogFile {
  const entries = (raw as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return { version: 1, entries: [] };
  const kept = entries.map(cleanEntry).filter((e): e is ApprovalEntry => e !== null);
  return { version: 1, entries: kept.slice(-APPROVAL_LOG_KEEP) };
}

export function createApprovalLog(dataDir: string | null, now: () => Date = () => new Date()): ApprovalLog {
  const file = dataDir ? join(dataDir, APPROVAL_LOG_FILE) : null;
  let memory: ApprovalLogFile | null = file ? null : { version: 1, entries: [] };
  let queue: Promise<void> = Promise.resolve();

  async function load(): Promise<ApprovalLogFile> {
    if (memory) return memory;
    try {
      memory = clean(JSON.parse(await fs.readFile(file as string, 'utf8')));
    } catch {
      memory = { version: 1, entries: [] };
    }
    return memory;
  }

  async function save(data: ApprovalLogFile): Promise<void> {
    if (!file || !dataDir) return;
    await fs.mkdir(dataDir, { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.writeFile(tmp, `${JSON.stringify(data, null, 1)}\n`, { mode: 0o600 });
      await fs.rename(tmp, file);
    } catch (err) {
      await fs.rm(tmp, { force: true });
      throw err;
    }
  }

  return {
    record(entry) {
      // When it happened, not when the queued write gets to run.
      const made = cleanEntry({ ...entry, at: now().toISOString() });
      if (!made) return;
      queue = queue
        .then(async () => {
          const data = await load();
          data.entries.push(made);
          if (data.entries.length > APPROVAL_LOG_KEEP)
            data.entries.splice(0, data.entries.length - APPROVAL_LOG_KEEP);
          await save(data);
        })
        .catch(() => {});
    },
    async read() {
      await queue;
      return structuredClone(await load());
    },
  };
}
