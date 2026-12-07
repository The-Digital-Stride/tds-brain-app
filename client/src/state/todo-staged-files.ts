import type {
  LibrarySearchHit,
  TodoAction,
  TodoList,
  TodoScope,
  TodoUploadRequest,
  TodoWritten,
} from '../../../shared/contract.ts';
import type { ChangeTodosResult, UploadTodoFileResult } from '../store.tsx';

/** What the Add form holds until the task exists (plan 2026-12-07-task-files-anywhere, decision 3). */
export interface StagedTodoFiles {
  /** Library files to link. */
  picks: LibrarySearchHit[];
  /** Files from the Mac, still to upload. */
  uploads: File[];
  /** Web links; `name` may be ''. */
  links: { url: string; name: string }[];
}

export const NO_STAGED: StagedTodoFiles = { picks: [], uploads: [], links: [] };

export function stagedCount(s: StagedTodoFiles): number {
  return s.picks.length + s.uploads.length + s.links.length;
}

/** How far a run got: `failure` is the first thing that could not be added (null when all went on). */
export interface StagedOutcome {
  added: number;
  total: number;
  failure: { name: string; message: string } | null;
}

/** The store's and api's own functions, so a test can stand in for them. */
export interface StagedDeps {
  changeTodos: (actions: TodoAction[]) => Promise<ChangeTodosResult>;
  uploadTodoFile: (req: TodoUploadRequest) => Promise<UploadTodoFileResult>;
  uploadFile: (file: File, name: string) => Promise<{ id: string }>;
  discardUpload: (id: string) => unknown;
}

/** The task files go to: its file name, where it lives and the version to send first. */
export interface StagedTarget {
  id: string;
  scope: TodoScope;
  version: string;
}

export const NO_LIST_MESSAGE = 'This task is no longer in your list, so the rest were not added.';

/** The host of a web address, without a leading "www.": "drive.google.com". '' when it can't be read. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

const keyOf = (t: { id: string; scope: TodoScope }) => (t.scope === 'personal' ? `personal/${t.id}` : t.id);

/** The task's version in a list the server returned, by key (a task passed on is in neither list). */
export function versionInList(list: TodoList | undefined, key: string): string | undefined {
  return list ? [...list.mine, ...list.open].find((t) => t.key === key)?.version : undefined;
}

/** The version a change left: from the list when the task is in it, else from what the reply said it wrote. */
export function versionAfter(
  target: { id: string; scope: TodoScope },
  list: TodoList | undefined,
  written: TodoWritten | undefined,
): string | undefined {
  return (
    versionInList(list, keyOf(target)) ??
    (written && written.id === target.id && written.scope === target.scope ? written.version : undefined)
  );
}

export interface UploadRun {
  /** The files that went on, in order. */
  saved: { path: string; personal: boolean }[];
  failure: { name: string; message: string } | null;
  /** The task's version after the last file; undefined when it could not be found (or nothing went on). */
  version: string | undefined;
  /** The newest list a reply carried. */
  list: TodoList | undefined;
}

/**
 * Uploads files one at a time, each linked to the task before the next goes up, so each carries the version
 * the one before left. Stops at the first that fails (and discards its upload). `onEach` runs before each file.
 */
export async function uploadFilesInOrder(
  target: StagedTarget,
  files: File[],
  deps: Pick<StagedDeps, 'uploadTodoFile' | 'uploadFile' | 'discardUpload'>,
  onEach?: (index: number, file: File) => void,
): Promise<UploadRun> {
  const scope = target.scope === 'personal' ? { scope: 'personal' as const } : {};
  const saved: UploadRun['saved'] = [];
  let version: string | undefined = target.version;
  let list: TodoList | undefined;
  for (const [i, file] of files.entries()) {
    onEach?.(i, file);
    let uploadId: string | null = null;
    try {
      const info = await deps.uploadFile(file, file.name);
      uploadId = info.id;
      const res = await deps.uploadTodoFile({
        upload: info.id,
        id: target.id,
        ...scope,
        expect: version ?? '',
      });
      if (!res.ok) {
        void deps.discardUpload(info.id);
        return { saved, failure: { name: file.name, message: res.error.message }, version, list };
      }
      saved.push({ path: res.path, personal: res.personal });
      list = res.todos;
      version = versionInList(res.todos, keyOf(target)) ?? res.version;
      const next = files[i + 1];
      if (!version && next) {
        return { saved, failure: { name: next.name, message: NO_LIST_MESSAGE }, version, list };
      }
    } catch (err) {
      if (uploadId) void deps.discardUpload(uploadId);
      return {
        saved,
        failure: {
          name: file.name,
          message: err instanceof Error ? err.message : 'The file could not be sent.',
        },
        version,
        list,
      };
    }
  }
  return { saved, failure: null, version, list };
}

/**
 * Adds what the Add form held to the task just made: library picks (one batch), then files from the Mac (one at
 * a time), then links (one batch). Each step carries the version the one before left. Stops at the first
 * failure and says how many went on; the task itself is never rolled back.
 */
export async function applyStagedFiles(
  target: StagedTarget,
  staged: StagedTodoFiles,
  deps: StagedDeps,
  onProgress?: (text: string) => void,
): Promise<StagedOutcome> {
  const total = stagedCount(staged);
  const names = [
    ...staged.picks.map((h) => h.item.name),
    ...staged.uploads.map((f) => f.name),
    ...staged.links.map((l) => l.name || hostOf(l.url) || l.url),
  ];
  const scope = target.scope === 'personal' ? { scope: 'personal' as const } : {};
  let added = 0;
  let version: string | undefined = target.version;
  const say = () => onProgress?.(`Adding ${Math.min(added + 1, total)} of ${total}…`);
  const stop = (message: string, name = names[added] ?? ''): StagedOutcome => ({
    added,
    total,
    failure: { name, message },
  });
  /** The first step of a batch carries the version; the store chains the rest. */
  const first = (i: number) => (i === 0 && version ? { expect: version } : {});
  /** Runs a batch of steps on the task; returns the stop (if any) or null with `version` moved on. */
  const batch = async (actions: TodoAction[]): Promise<StagedOutcome | null> => {
    say();
    const r = await deps.changeTodos(actions);
    added += r.done;
    if (r.error) return stop(r.error.message);
    version = versionAfter(target, r.todos, r.written);
    return !version && added < total ? stop(NO_LIST_MESSAGE) : null;
  };

  if (staged.picks.length > 0) {
    const stopped = await batch(
      staged.picks.map((h, i) => ({
        kind: 'attach' as const,
        id: target.id,
        path: h.item.path,
        ...first(i),
        ...scope,
      })),
    );
    if (stopped) return stopped;
  }
  if (staged.uploads.length > 0) {
    const run = await uploadFilesInOrder({ ...target, version: version ?? '' }, staged.uploads, deps, (i) =>
      onProgress?.(`Adding ${added + i + 1} of ${total}…`),
    );
    added += run.saved.length;
    if (run.failure) return { added, total, failure: run.failure };
    version = run.version;
    if (!version && added < total) return stop(NO_LIST_MESSAGE);
  }
  if (staged.links.length > 0) {
    const stopped = await batch(
      staged.links.map((l, i) => ({
        kind: 'link' as const,
        id: target.id,
        url: l.url,
        ...(l.name ? { name: l.name } : {}),
        ...first(i),
        ...scope,
      })),
    );
    if (stopped) return stopped;
  }
  return { added, total, failure: null };
}
