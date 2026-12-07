/**
 * What an approval card was about, cut down for the approval log (server/store/approval-log.ts).
 *
 * The log exists to show which cards people keep getting, so the Brain's allow rules can be widened with
 * care. It needs the shape of the request, never its content: a command keeps only the program, its plain
 * flags and one sub-command or Brain path; everything else (quoted text, values, web addresses, anything
 * after that) is dropped. A file keeps its place in the Brain, or only its folder when it is outside.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { brainRoots } from './permissions.ts';

export type ApprovalPlace = 'brain' | 'brain-settings' | 'attachment' | 'outside';

export interface ApprovalSubject {
  /** Short and rule-shaped, e.g. `node .claude/skills/gads-proxy/scripts/query.cjs …`. May be empty. */
  what: string;
  /** Where the file is, for file tools; null for anything else. */
  where: ApprovalPlace | null;
}

export interface SubjectContext {
  brainRoot: string;
  uploadsRoot?: string | null;
  /** Test only. */
  home?: string;
  /** Test only: whether a path is really there. */
  exists?: (path: string) => boolean;
}

export const MAX_WHAT_CHARS = 240;
const MAX_COMMANDS = 5;
const DROPPED = '…';

type Rec = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

interface Located {
  where: ApprovalPlace;
  /** Brain-relative for a Brain file ('.' for the Brain itself); a folder for one outside; '' for an attachment. */
  shown: string;
}

function inside(full: string, root: string): boolean {
  return full === root || full.startsWith(root + sep);
}

/** The full path for `/…`, `~` and `~/…`; null for a relative path or another person's `~name`. */
function absolute(p: string, home: string): string | null {
  if (p === '~') return home;
  if (p.startsWith('~/')) return join(home, p.slice(2));
  if (p.startsWith('~')) return null;
  return isAbsolute(p) ? resolve(p) : null;
}

function locate(full: string, ctx: SubjectContext, roots: string[]): Located {
  const home = ctx.home ?? homedir();
  if (ctx.uploadsRoot) {
    for (const root of brainRoots(ctx.uploadsRoot))
      if (inside(full, root)) return { where: 'attachment', shown: '' };
  }
  for (const root of roots) {
    if (!inside(full, root)) continue;
    const rel = relative(root, full) || '.';
    const settings = rel === '.claude' || rel.startsWith(`.claude${sep}`);
    return { where: settings ? 'brain-settings' : 'brain', shown: rel };
  }
  // Outside the Brain: the folder it is in, never its own name, with the home folder written as ~.
  const folder = dirname(full);
  const fromHome = inside(folder, home);
  const parts = (fromHome ? relative(home, folder) : folder).split(sep).filter(Boolean);
  const keep = fromHome ? 2 : 3;
  const kept = parts.slice(0, keep).join('/');
  const more = parts.length > keep ? `/${DROPPED}` : '';
  return { where: 'outside', shown: `${fromHome ? (kept ? '~/' : '~') : '/'}${kept}${more}` };
}

/** A file tool's path. A relative one is read from the Brain folder, as the card does. */
function locateFile(p: string, ctx: SubjectContext, roots: string[]): Located {
  if (p.startsWith('~') && p !== '~' && !p.startsWith('~/')) return { where: 'outside', shown: '' };
  const full = absolute(p, ctx.home ?? homedir()) ?? resolve(roots[0] ?? '/', p);
  return locate(full, ctx, roots);
}

interface Word {
  text: string;
  /** Any part of it was inside quotes. */
  quoted: boolean;
  /** It uses $, a backtick, a backslash, brackets or a redirect: never shown. */
  special: boolean;
}

interface Line {
  commands: Word[][];
  /** Reading stopped early (a heredoc): whatever followed is not read at all. */
  cut: boolean;
}

/** Splits a shell line into commands (at && || ; | & and new lines) and words, minding quotes. */
function readLine(line: string): Line {
  const out: Word[][] = [];
  let words: Word[] = [];
  let text = '';
  let quoted = false;
  let special = false;
  let started = false;
  let quote: '"' | "'" | null = null;
  let cut = false;
  const endWord = () => {
    if (started) words.push({ text, quoted, special });
    text = '';
    quoted = false;
    special = false;
    started = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) out.push(words);
    words = [];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < line.length) {
        // An escaped character inside double quotes (\" does not end them).
        text += line[++i];
        special = true;
      } else {
        if (c === '$' || c === '`') special = true;
        text += c;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      quoted = true;
      started = true;
    } else if (c === '\\') {
      // A backslash before a new line joins the two lines; before anything else it hides that character.
      const next = line[i + 1];
      i++;
      if (next === '\n') {
        endWord();
        continue;
      }
      if (next !== undefined) text += next;
      special = true;
      started = true;
    } else if (c === '<' && line[i + 1] === '<') {
      // A heredoc or here-string: its body is text, not commands. Read no further.
      cut = true;
      break;
    } else if (c === '\n' || c === ';' || c === '|' || c === '&') {
      endCommand();
    } else if (c === ' ' || c === '\t') {
      endWord();
    } else {
      if ('\\$`(){}<>*?[]!#'.includes(c)) special = true;
      text += c;
      started = true;
    }
  }
  endCommand();
  return { commands: out, cut };
}

const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=/;
const PROGRAM = /^[A-Za-z0-9_.+-]{1,40}$/;
const FLAG = /^(-[A-Za-z]{1,3}|--[a-z][a-z0-9-]{1,24})$/;
const SUBCOMMAND = /^[a-z][a-z-]{1,19}$/;
const SCRIPT = /\.(cjs|mjs|js|ts|py|sh|json|md)$/;
/** Nothing a web address, a `host:path` or a `name=value` needs. A space only ever comes from quotes. */
const PATH_CHARS = /^[A-Za-z0-9_./~+@ -]+$/;
/** Programs whose first plain word is a sub-command (`git status`). For any other, that word may be anything. */
const HAS_SUBCOMMANDS = new Set([
  'git',
  'gh',
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'npx',
  'brew',
  'docker',
  'pip',
  'pip3',
  'cargo',
  'go',
  'vercel',
  'wrangler',
  'claude',
]);
/** Folders that hold installed programs: only there does a program outside the Brain keep its name. */
const PROGRAM_FOLDERS = new Set(['bin', 'sbin', '.bin']);
const RELATIVE = '(relative path)';
const OUTSIDE = '(outside the brain)';

const pathLike = (w: string) => w.includes('/') || w.startsWith('.') || w.startsWith('~') || SCRIPT.test(w);

interface ShellState {
  /** A `cd` earlier in the line went somewhere other than the Brain folder, so relative paths mean nothing here. */
  movedAway: boolean;
}

/**
 * A path written in a command, or null when the word must not be shown at all. A full path is placed for
 * certain. A relative one is shown only when it names something that is really in the Brain: the shell may be
 * in another folder, and then the word is a name from somewhere else.
 */
function shellPath(w: Word, ctx: SubjectContext, roots: string[], state: ShellState): string | null {
  if (w.special || !PATH_CHARS.test(w.text)) return null;
  const home = ctx.home ?? homedir();
  if (w.text.startsWith('~') && w.text !== '~' && !w.text.startsWith('~/')) return null;
  const full = absolute(w.text, home);
  if (full) {
    const at = locate(full, ctx, roots);
    return at.where === 'outside' ? OUTSIDE : at.where === 'attachment' ? '(attached file)' : at.shown;
  }
  // Quotes around a relative word hide too much to trust it.
  if (w.quoted || state.movedAway) return RELATIVE;
  const root = roots[0] ?? '/';
  const there = resolve(root, w.text);
  if (!inside(there, root)) return RELATIVE;
  const exists = ctx.exists ?? existsSync;
  let found = false;
  try {
    found = exists(there);
  } catch {
    found = false;
  }
  return found ? locate(there, ctx, roots).shown : RELATIVE;
}

function commandShape(words: Word[], ctx: SubjectContext, roots: string[], state: ShellState): string {
  const shown: string[] = [];
  let i = 0;
  // Leading NAME=value: the name only.
  while (i < words.length) {
    const m = ASSIGNMENT.exec((words[i] as Word).text);
    if (!m) break;
    if (shown.length < 2) shown.push(`${m[1]}=${DROPPED}`);
    i++;
  }
  const program = words[i++];
  if (!program) return shown.join(' ');
  let name = DROPPED;
  if (program.text.includes('/')) {
    const at = shellPath(program, ctx, roots, state);
    const parts = program.text.split('/');
    const base = parts.at(-1) ?? '';
    // An installed program outside the Brain keeps its own name (`/usr/bin/python3` is `python3`). Any other
    // file out there (a script on the Desktop) is only "outside": its name is private.
    if (at === OUTSIDE) name = PROGRAM_FOLDERS.has(parts.at(-2) ?? '') && PROGRAM.test(base) ? base : OUTSIDE;
    else if (at !== null) name = at;
  } else if (!program.quoted && !program.special && PROGRAM.test(program.text)) name = program.text;
  shown.push(name);
  // An unreadable program says nothing about what follows it, so nothing after it is kept.
  if (name === DROPPED) return shown.join(' ');
  const moves = name === 'cd' || name === 'pushd';
  if (moves) state.movedAway = true;
  // Then plain flags, and one sub-command or path. Nothing after that.
  let flags = 0;
  for (; i < words.length; i++) {
    const w = words[i] as Word;
    const plain = !w.quoted && !w.special;
    if (plain && FLAG.test(w.text) && flags < 3) {
      shown.push(w.text);
      flags++;
      continue;
    }
    if (pathLike(w.text)) {
      const at = shellPath(w, ctx, roots, state);
      if (at !== null) {
        shown.push(at);
        i++;
        // Only a move to the Brain folder itself keeps relative paths readable.
        if (moves && at === '.') state.movedAway = false;
      }
    } else if (plain && flags === 0 && HAS_SUBCOMMANDS.has(name) && SUBCOMMAND.test(w.text)) {
      // Straight after a program known to take one: elsewhere a plain word may be a value (`echo letmein`).
      shown.push(w.text);
      i++;
    }
    break;
  }
  if (i < words.length) shown.push(DROPPED);
  return shown.join(' ');
}

function bashShape(command: string, ctx: SubjectContext, roots: string[]): string {
  const line = readLine(command);
  const state: ShellState = { movedAway: false };
  const shapes = line.commands.slice(0, MAX_COMMANDS).map((w) => commandShape(w, ctx, roots, state));
  if (line.commands.length > MAX_COMMANDS) shapes.push(DROPPED);
  else if (line.cut && shapes.at(-1)?.endsWith(DROPPED) !== true) {
    if (shapes.length > 0) shapes[shapes.length - 1] = `${shapes.at(-1)} ${DROPPED}`;
    else shapes.push(DROPPED);
  }
  return shapes.join(' && ');
}

function host(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

const NAME = /^[A-Za-z0-9_:.-]{1,80}$/;

/** Never throws: anything it cannot read safely becomes an empty `what`. */
export function approvalSubject(toolName: string, input: Rec, ctx: SubjectContext): ApprovalSubject {
  try {
    const roots = brainRoots(ctx.brainRoot);
    const cut = (what: string) =>
      what.length > MAX_WHAT_CHARS ? `${what.slice(0, MAX_WHAT_CHARS - 1)}${DROPPED}` : what;
    switch (toolName) {
      case 'Bash': {
        const command = str(input.command);
        return { what: command ? cut(bashShape(command, ctx, roots)) : '', where: null };
      }
      case 'Write':
      case 'Edit':
      case 'MultiEdit':
      case 'NotebookEdit':
      case 'Read': {
        const p = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
        if (!p) return { what: '', where: null };
        const at = locateFile(p, ctx, roots);
        return { what: cut(at.shown), where: at.where };
      }
      case 'Glob':
      case 'Grep': {
        const p = str(input.path);
        if (!p) return { what: '', where: null };
        const at = locateFile(p, ctx, roots);
        return { what: cut(at.shown), where: at.where };
      }
      case 'WebFetch':
        return { what: cut(host(str(input.url) ?? '')), where: null };
      case 'Skill': {
        const name = str(input.skill)?.replace(/^\//, '') ?? '';
        return { what: NAME.test(name) ? name : '', where: null };
      }
      case 'Agent':
      case 'Task': {
        const type = str(input.subagent_type) ?? '';
        return { what: NAME.test(type) ? type : '', where: null };
      }
      default:
        // Connectors and anything else: the tool's name says enough, and its input may hold anything.
        return { what: '', where: null };
    }
  } catch {
    return { what: '', where: null };
  }
}
