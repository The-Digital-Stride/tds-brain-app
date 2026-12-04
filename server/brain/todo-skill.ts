/**
 * Runs the brain's own `todo` skill script for one to-do change (Workbench to-dos plan, decision 2).
 * The app never writes these changes itself: it hands the Workbench route body to the script and
 * reads its one-line JSON reply. See the command line above TODO_SCRIPT_TIMEOUT_MS in the contract.
 */
import { promises as fs } from 'node:fs';
import {
  TODO_SCRIPT_MAX_OUTPUT_BYTES,
  TODO_SCRIPT_TIMEOUT_MS,
  TODO_SKILLS,
  type TodoAction,
  TodoChangeError,
  type TodoChangeErrorCode,
  type TodoScope,
} from '../../shared/contract.ts';
import {
  createCapabilityProbe,
  createQueue,
  locateScript,
  type Outcome,
  parseReply,
  runScript,
  type ScriptOptions,
  type ScriptSpawner,
  withDefaults,
} from './skill-runner.ts';

/** The tool name the app records on to-dos it finishes or deletes. */
export const APP_VIA = 'TDS Cortex';

/**
 * The script refuses with status 403 only for the privacy rule (v0.6, plan 2026-11-20-projects-system,
 * decision 8): a personal project on a team to-do, or a move to TDS that would carry one.
 */
export const TODO_PRIVATE_PROJECT_MESSAGE =
  "A team task can't be in a personal project, so nothing was changed. Take it out of the project first.";
/** The same rule for files: a team to-do can't link a file kept in a personal project's folder. */
export const TODO_PRIVATE_FILE_MESSAGE =
  "A team task can't link a file from a personal project, so nothing was changed. Take the link off first, or keep the task personal.";

/** The app's own words for each failure. The script's error texts are for developers and never shown. */
export const TODO_CHANGE_MESSAGES = {
  'bad-request': "That change couldn't be saved. Try again, or make it in a chat instead.",
  'not-found': 'That task could not be found. It may have been finished, deleted or passed on.',
  'not-allowed': "Changing tasks isn't available to you in the app yet.",
  changed: "Someone else changed this task since you opened it, so your change wasn't made.",
  internal: 'The change could not be made. Try again.',
} as const satisfies Record<TodoChangeErrorCode, string>;

export function todoChangeError(code: TodoChangeErrorCode): TodoChangeError {
  return new TodoChangeError(code, TODO_CHANGE_MESSAGES[code]);
}

/** Starts a child process. Tests inject one to see the arguments or to fail the start. */
export type TodoSpawner = ScriptSpawner;

/**
 * A tick of a personal to-do, run by the script's `tick` (v0.4). Not a route action: the complete
 * route builds it. `scope` is always given; the app's own direct tick for `todo/` stays `completeTodo`.
 */
export interface TodoTickAction {
  kind: 'tick';
  id: string;
  scope: TodoScope;
  expect?: string;
  /** 0.7: an update written in the same file write as the tick (needs TodoList.canUpdate). */
  note?: string;
}

/** Everything the runner can send to the script. */
export type TodoRunAction = TodoAction | TodoTickAction;

/** A fixed map, so nothing from the request ever becomes part of the command line. */
const COMMAND: Record<TodoRunAction['kind'], string> = {
  add: 'add',
  edit: 'edit',
  due: 'due',
  assignee: 'assignee',
  delete: 'delete',
  move: 'move',
  tick: 'tick',
  attach: 'attach',
  detach: 'detach',
  project: 'project',
  update: 'update',
  link: 'link',
  unlink: 'unlink',
  urgent: 'urgent',
};

/** The script's `capabilities` feature for `attach` / `detach`, `add` with a body and `edit` with `keep_files` (v0.5). */
export const TODO_ATTACH_CAPABILITY = 'attach';
export { TODO_LINKS_CAPABILITY, TODO_UPDATES_CAPABILITY } from '../../shared/todo-updates-contract.ts';

/** How a change is sent beyond the action itself. */
export interface TodoRunOptions {
  /**
   * `edit` only: the body is the details alone and the script carries the on-disk `## Files` section
   * across (release 3, overseer B1). The server sets it whenever TodoList.canAttach.
   */
  keepFiles?: boolean;
}

/** Who a change is for, as the app knows them (the same identity its tick records use). */
export interface TodoActor {
  name: string;
  slug: string;
}

/**
 * The Workbench route's request body for an action, with the Workbench's field names. `scope` is sent
 * only for 'personal' (and always for `move`), so every v0.3 payload stays byte-identical.
 */
export function scriptPayload(
  action: TodoRunAction,
  by?: TodoActor,
  options: TodoRunOptions = {},
): Record<string, string | boolean> {
  const expect: Record<string, string> =
    'expect' in action && action.expect !== undefined ? { expect: action.expect } : {};
  const scope: Record<string, string> =
    'scope' in action && action.scope === 'personal' ? { scope: 'personal' } : {};
  const actor: Record<string, string> = by ? { by: by.slug, by_name: by.name } : {};
  // 0.7: every command that writes a log line reads `by`, `by_name` and `via` (else the git user and "todo skill").
  const via: Record<string, string> = { via: APP_VIA };
  switch (action.kind) {
    case 'project':
      // v0.6: the three lines are set together; '' clears one (the script reads '' as none).
      return {
        file: action.id,
        client: action.client ?? '',
        project: action.project ?? '',
        stage: action.stage ?? '',
        ...via,
        ...actor,
        ...expect,
        ...scope,
      };
    case 'add': {
      // `via` names this app as the tool; an open to-do sends `open` and no assignee. An older script
      // ignores both and the server only offers open adds when the newer skill is there. `body` (v0.5)
      // is only here when the server kept `details`, which it does only when canAttach.
      const body: Record<string, string> =
        action.details !== undefined && action.details !== '' ? { body: action.details } : {};
      // v0.6: only the project fields that are set, so an add without them stays byte-identical.
      for (const key of ['client', 'project', 'stage'] as const) {
        const value = action[key];
        if (typeof value === 'string' && value !== '') body[key] = value;
      }
      // R2: only when true (the server sends it only with canUrgent), so an add without it stays byte-identical.
      const urgent: Record<string, boolean> = action.urgent === true ? { urgent: true } : {};
      return action.assignee === null
        ? {
            title: action.title,
            due: action.due ?? '',
            open: true,
            via: APP_VIA,
            ...body,
            ...urgent,
            ...actor,
            ...scope,
          }
        : {
            title: action.title,
            due: action.due ?? '',
            assignee: action.assignee,
            via: APP_VIA,
            ...body,
            ...urgent,
            ...actor,
            ...scope,
          };
    }
    case 'edit': {
      const keep: Record<string, boolean> = options.keepFiles ? { keep_files: true } : {};
      return action.details === undefined
        ? { file: action.id, title: action.title, ...keep, ...via, ...actor, ...expect, ...scope }
        : {
            file: action.id,
            title: action.title,
            body: action.details,
            ...keep,
            ...via,
            ...actor,
            ...expect,
            ...scope,
          };
    }
    case 'attach':
    case 'detach':
      // `by` is the holder written on a personal file's line ("only on <slug>'s Mac").
      return { file: action.id, path: action.path, via: APP_VIA, ...actor, ...expect, ...scope };
    case 'due':
      return { file: action.id, due: action.due ?? '', ...via, ...actor, ...expect, ...scope };
    case 'assignee':
      // Who passed it on and through which tool goes into the handover stamp; without them the
      // script would use the machine's git user, which need not be the person the app knows.
      return {
        file: action.id,
        assignee: action.assignee ?? '',
        via: APP_VIA,
        ...(action.note !== undefined ? { note: action.note } : {}),
        ...(action.back === true ? { back: true } : {}),
        ...actor,
        ...expect,
        ...scope,
      };
    case 'delete':
      // The skill keeps the file in todo/deleted/, recording who, when and this app as the tool.
      // Who is the app's own identity, so deletes and ticks name a person the same way.
      return by
        ? { file: action.id, via: APP_VIA, by: by.slug, by_name: by.name, ...expect, ...scope }
        : { file: action.id, via: APP_VIA, ...expect, ...scope };
    case 'tick':
      return {
        file: action.id,
        via: APP_VIA,
        ...(action.note !== undefined ? { note: action.note } : {}),
        ...actor,
        ...expect,
        ...scope,
      };
    case 'update':
      return { file: action.id, text: action.text, ...via, ...actor, ...expect, ...scope };
    case 'link':
      return {
        file: action.id,
        url: action.url,
        ...(action.name !== undefined ? { name: action.name } : {}),
        ...via,
        ...actor,
        ...expect,
        ...scope,
      };
    case 'unlink':
      return { file: action.id, url: action.url, ...via, ...actor, ...expect, ...scope };
    case 'urgent':
      // 0.8 (project picking R2): sets or removes the `urgent: true` line and logs it.
      return { file: action.id, urgent: action.urgent, ...via, ...actor, ...expect, ...scope };
    case 'move':
      // v0.6: `dropProject` only when the person agreed to leave a personal project (overseer B2).
      return {
        file: action.id,
        scope: action.scope,
        to: action.to,
        ...expect,
        ...actor,
        via: APP_VIA,
        ...(action.dropProject === true ? { dropProject: true } : {}),
      };
  }
}

/** The skill the app uses: its name (for the roles check) and its script's real path, null if unusable. */
export interface TodoSkillFound {
  skill: string;
  script: string | null;
}

/**
 * The first skill in TODO_SKILLS whose folder exists (presence, not access), or null when none does.
 * `script` is its real path when it is a regular file inside the brain's real path, else null. There
 * is no fallback to the next skill once a folder is found.
 */
export async function findTodoSkill(root: string): Promise<TodoSkillFound | null> {
  for (const entry of TODO_SKILLS) {
    const found = await locateScript(root, entry.skill, entry.script);
    if (found.folder) return { skill: entry.skill, script: found.script };
  }
  return null;
}

/** The real path of the script of the skill found, or null. */
export async function findTodoScript(root: string): Promise<string | null> {
  return (await findTodoSkill(root))?.script ?? null;
}

export type TodoSkillOptions = ScriptOptions;

/** What the script answered to a change that worked. `file` is its reply's `file` (a `move` can rename). */
export interface TodoRunResult {
  file: string | null;
}

export interface TodoSkillRunner {
  /** Runs one change. Resolves when the script says it worked; otherwise rejects with TodoChangeError. */
  run(action: TodoRunAction, by?: TodoActor, options?: TodoRunOptions): Promise<TodoRunResult>;
  /**
   * The script's `capabilities` features (v0.4), cached per script real path and mtime. A script
   * that doesn't know the command (v0.3) or fails gives none.
   */
  capabilities(): Promise<readonly string[]>;
}

/** What the script's exit code and reply mean for the app. 'private' is a 403: the privacy rule. */
function judge(outcome: Outcome): TodoChangeErrorCode | 'private' | 'private-file' | null {
  if (outcome.failed) return 'internal';
  const reply = parseReply(outcome.stdout);
  if (reply === null) return 'internal';
  if (outcome.code === 0) return null;
  if (outcome.code === 2) {
    if (reply.status === 400) return 'bad-request';
    if (reply.status === 404) return 'not-found';
    if (reply.status === 409) return 'changed';
    // The script's words are never shown, but they say whether a project or a file broke the rule.
    if (reply.status === 403)
      return typeof reply.error === 'string' && /\bfile\b/.test(reply.error) ? 'private-file' : 'private';
  }
  return 'internal';
}

/** One runner per brain: changes run one at a time, in the order they were asked for. */
export function createTodoSkillRunner(root: string, options: TodoSkillOptions = {}): TodoSkillRunner {
  const opts = withDefaults(options, TODO_SCRIPT_TIMEOUT_MS, TODO_SCRIPT_MAX_OUTPUT_BYTES);
  const queue = createQueue();

  const runOnce = async (
    action: TodoRunAction,
    by?: TodoActor,
    options?: TodoRunOptions,
  ): Promise<TodoRunResult> => {
    const script = await findTodoScript(root);
    if (!script) throw todoChangeError('internal');
    let realRoot: string;
    try {
      realRoot = await fs.realpath(root);
    } catch {
      throw todoChangeError('internal');
    }
    const outcome = await runScript(
      script,
      realRoot,
      COMMAND[action.kind],
      JSON.stringify(scriptPayload(action, by, options)),
      opts,
    );
    const code = judge(outcome);
    if (code === 'private') throw new TodoChangeError('not-allowed', TODO_PRIVATE_PROJECT_MESSAGE);
    if (code === 'private-file') throw new TodoChangeError('not-allowed', TODO_PRIVATE_FILE_MESSAGE);
    if (code) throw todoChangeError(code);
    const file = parseReply(outcome.stdout)?.file;
    return { file: typeof file === 'string' ? file : null };
  };

  // A v0.3 script answers `unknown command` (400): that is a settled answer, so it is cached too.
  const probe = createCapabilityProbe(
    root,
    () => findTodoScript(root),
    opts,
    (r) => r.status === 400,
  );

  return {
    run: (action, by, options) => queue(() => runOnce(action, by, options)),
    capabilities: probe,
  };
}
