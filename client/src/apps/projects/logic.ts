import type { TeamMember } from '../../../../shared/contract.ts';
import { foldRef, nearRefs, refCandidates } from '../../../../shared/project-refs.ts';
import type { ProjectUpdateItem } from '../../../../shared/project-updates-contract.ts';
import {
  canTakeTask,
  type ProjectVisibility,
  RESTRICTED_WHO,
} from '../../../../shared/project-visibility.ts';
import { matchedKey } from '../../../../shared/projects.ts';
import {
  INTERNAL_CLIENT,
  type Light,
  PROJECT_BRIEF_MAX,
  PROJECT_BUDGET_MAX_HOURS,
  PROJECT_SLUG_MAX,
  PROJECT_SLUG_PATTERN,
  PROJECT_STAGE_MAX,
  PROJECT_STAGES_MAX,
  PROJECT_TEAM_MAX,
  PROJECT_TITLE_MAX,
  type ProjectCard,
  type ProjectFields,
  type ProjectStatus,
  type ProjectsErrorCode,
  type TodoProjectMatch,
} from '../../../../shared/projects-contract.ts';

/** Pure rules for the Projects app, kept out of the components so they are tested on their own. */

export const READ_ONLY_NOTICE = "Update the brain's skills to change projects.";

export const STATUS_WORDS: Record<ProjectStatus, string> = {
  planned: 'Planned',
  active: 'Active',
  'on-hold': 'On hold',
  done: 'Done',
};
export const STATUSES = Object.keys(STATUS_WORDS) as ProjectStatus[];
/** The status filter's extra choice: only archived projects. */
export const ARCHIVED = 'archived';

export const LIGHT_WORDS: Record<Light, string> = { green: 'On track', amber: 'At risk', red: 'Off track' };

export const SERVICE_WORDS: Record<string, string> = {
  ppc: 'PPC',
  seo: 'SEO',
  'social-email': 'Social and email',
  hosting: 'Hosting',
  'website-development': 'Website Development',
};
export const KNOWN_SERVICES = Object.keys(SERVICE_WORDS);

export const serviceWords = (s: string): string => SERVICE_WORDS[s] ?? s;

/** A team slug as a name: the roster's name, else the slug tidied up. */
export function personName(slug: string, team: readonly TeamMember[] | undefined): string {
  const hit = team?.find((m) => m.slug === slug);
  if (hit) return hit.name;
  return slug
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** The status shown for a card: archived projects always read as done. */
export function statusOf(card: Pick<ProjectCard, 'status' | 'archived'>): ProjectStatus {
  return card.archived ? 'done' : card.status;
}

/** Decision 12: "Mine" = I am the owner, in `team`, or in `teamFromTodos`. */
export function isMine(card: ProjectCard, me: string): boolean {
  if (!me) return false;
  return card.owner === me || card.team.includes(me) || card.teamFromTodos.some((t) => t.person === me);
}

export interface Filters {
  mine: boolean;
  status: ProjectStatus | typeof ARCHIVED | '';
  owner: string;
  service: string;
  /** Only projects whose card is missing or unreadable. */
  noCard: boolean;
  /** Typed in the search box: matches a title, folder name or project code. */
  query: string;
}
export const NO_FILTERS: Filters = {
  mine: false,
  status: '',
  owner: '',
  service: '',
  noCard: false,
  query: '',
};

/** The typed text without brackets or spaces, compared as a project code (any case, O and 0 alike in the client part). */
const codeText = (q: string): string => foldRef(q.replace(/[[\]\s]/g, ''));

/** True when the search text is a card's code (decision 7's folding), or part of its title or folder name. */
export function matchesQuery(c: ProjectCard, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (c.title.toLowerCase().includes(q) || c.slug.replace(/-/g, ' ').includes(q) || c.slug.includes(q))
    return true;
  return c.ref ? foldRef(c.ref) === codeText(query) : false;
}

/** "Did you mean AST4K7?": the live codes one slip from what was typed, only when it is shaped like a code. */
export function didYouMean(query: string, cards: readonly ProjectCard[]): string[] {
  const words = refCandidates(query.replace(/[[\]]/g, ' '));
  if (words.length !== 1 || query.replace(/[[\]\s]/g, '').length !== words[0]?.length) return [];
  const refs = cards.filter((c) => c.refState === 'ok' && c.ref && !c.archived).map((c) => c.ref as string);
  return nearRefs(words[0], refs);
}

/** True when the project has no usable card. */
export const needsCard = (c: ProjectCard): boolean => c.card !== 'ok';

export function filterProjects(cards: readonly ProjectCard[], f: Filters, me: string): ProjectCard[] {
  return cards.filter((c) => {
    if (f.mine && !isMine(c, me)) return false;
    if (f.noCard && !needsCard(c)) return false;
    // Decision 12: archived projects only show under the Archived filter, never under Done or Any.
    if (f.status === ARCHIVED) {
      if (!c.archived) return false;
    } else if (c.archived) return false;
    else if (f.status && c.status !== f.status) return false;
    if (f.owner && c.owner !== f.owner) return false;
    if (f.service && !c.service.includes(f.service)) return false;
    if (!matchesQuery(c, f.query)) return false;
    return true;
  });
}

export interface ProjectGroup {
  /** Client slug, or 'personal'. */
  id: string;
  title: string;
  items: ProjectCard[];
}

/** Grouped by client name (A to Z), personal last; inside a group, open projects first, then by title. */
export function groupProjects(
  cards: readonly ProjectCard[],
  clients: readonly { slug: string; name: string }[],
): ProjectGroup[] {
  const byId = new Map<string, ProjectGroup>();
  for (const c of cards) {
    const id = c.space === 'personal' || c.client === null ? 'personal' : c.client;
    let g = byId.get(id);
    if (!g) {
      const name =
        id === 'personal'
          ? 'Personal'
          : (clients.find((x) => x.slug === id)?.name ??
            (id === INTERNAL_CLIENT ? 'The Digital Stride' : id));
      g = { id, title: name, items: [] };
      byId.set(id, g);
    }
    g.items.push(c);
  }
  const rank = (c: ProjectCard) => (statusOf(c) === 'done' ? 1 : 0);
  for (const g of byId.values())
    g.items.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, 'en-GB'));
  return [...byId.values()].sort((a, b) => {
    if (a.id === 'personal') return 1;
    if (b.id === 'personal') return -1;
    return a.title.localeCompare(b.title, 'en-GB');
  });
}

/** Everyone who owns a project in the list, for the Account Owner filter. */
export function ownersIn(cards: readonly ProjectCard[]): string[] {
  return [...new Set(cards.map((c) => c.owner).filter((o): o is string => !!o))].sort();
}

/** Every service named on some card, known ones first. */
export function servicesIn(cards: readonly ProjectCard[]): string[] {
  const all = new Set(cards.flatMap((c) => c.service));
  const known = KNOWN_SERVICES.filter((s) => all.has(s));
  const other = [...all].filter((s) => !KNOWN_SERVICES.includes(s)).sort();
  return [...known, ...other];
}

/** "28 Feb 2027" from YYYY-MM-DD (or an ISO time); the text as written when it can't be read. */
export function dateWords(iso: string | null): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export const todoWords = (n: number): string =>
  n === 0 ? 'No open tasks' : `${n} open task${n === 1 ? '' : 's'}`;

/** The label that goes under a row's title. */
export function rowMeta(card: ProjectCard): string {
  if (card.card === 'none') return `No card yet · ${todoWords(card.openTodos).toLowerCase()}`;
  if (card.card === 'unreadable') return `Card can't be read · ${todoWords(card.openTodos).toLowerCase()}`;
  const bits = [card.archived ? 'Archived' : STATUS_WORDS[statusOf(card)]];
  if (card.end) bits.push(`ends ${dateWords(card.end)}`);
  bits.push(todoWords(card.openTodos).toLowerCase());
  bits.push(card.health ? `Health: ${LIGHT_WORDS[card.health].toLowerCase()}` : 'Health: not set');
  return bits.join(' · ');
}

/** The health light's colour as the app's `.dot` state (red is a problem; no light is idle). */
export function dotState(light: Light | null): 'ok' | 'warn' | 'bad' | 'idle' {
  if (light === 'green') return 'ok';
  if (light === 'amber') return 'warn';
  if (light === 'red') return 'bad';
  return 'idle';
}

/** True when the card can be edited: a real card, not archived. */
export function isEditable(card: ProjectCard): boolean {
  return card.card === 'ok' && !card.archived;
}

/** Move plan: what the edit form and Overview say about moving this project. */
export type MoveState = 'yes' | 'no-skill' | 'legacy' | 'none';

export const MOVE_NO_SKILL = "Update the brain's skills to move projects.";
export const MOVE_LEGACY = "This project is in the old projects folder, so it can't be moved.";

/** 'yes' shows Move…; the others say why not ('none': nothing to say, e.g. archived or card-less). */
export function moveState(card: ProjectCard, list: { canMove?: boolean }): MoveState {
  if (!isEditable(card)) return 'none';
  if (!list.canMove) return 'no-skill';
  if (card.space === 'legacy') return 'legacy';
  return 'yes';
}

/** A size in plain words: "512 bytes", "3.4 MB". */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return plural(bytes, 'byte');
  const units = ['KB', 'MB', 'GB'];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10} ${units[i]}`;
}

/** "1 file" / "3 files". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

// ─── Team (decision 26) ───────────────────────────────────────────────────────────────────────────

export interface TeamRow {
  person: string;
  role: 'owner' | 'team' | 'from-todos';
  openTodos?: number;
}

/** Owner first, then the team, then people from their to-dos (tagged "from to-dos"). */
export function teamRows(card: ProjectCard): TeamRow[] {
  const rows: TeamRow[] = [];
  if (card.owner) rows.push({ person: card.owner, role: 'owner' });
  for (const p of card.team) if (p !== card.owner) rows.push({ person: p, role: 'team' });
  for (const t of card.teamFromTodos)
    if (!rows.some((r) => r.person === t.person))
      rows.push({ person: t.person, role: 'from-todos', openTodos: t.openTodos });
  return rows;
}

// ─── To-dos ───────────────────────────────────────────────────────────────────────────────────────

export interface StageGroup<T> {
  /** The stage name; '' for to-dos with no stage (or one the card does not list). */
  stage: string;
  title: string;
  items: T[];
}

/** To-dos whose `projectMatch` resolves to this key. */
export function todosForProject<T extends { projectMatch?: TodoProjectMatch }>(
  todos: readonly T[],
  key: string,
): T[] {
  return todos.filter((t) => matchedKey(t.projectMatch) === key);
}

/** In the card's stage order; stages the card does not list, and no stage, go last as "No stage". */
export function groupByStage<T extends { stage?: string | null }>(
  todos: readonly T[],
  stages: readonly string[],
): StageGroup<T>[] {
  const out: StageGroup<T>[] = stages.map((s) => ({ stage: s, title: s, items: [] }));
  const none: StageGroup<T> = { stage: '', title: 'No stage', items: [] };
  for (const t of todos) {
    const g = out.find((x) => x.stage === t.stage);
    (g ?? none).items.push(t);
  }
  return [...out.filter((g) => g.items.length > 0), ...(none.items.length > 0 ? [none] : [])];
}

// ─── Errors ───────────────────────────────────────────────────────────────────────────────────────

/** Plain words for each error code (UK English). `message` is the server's own wording, used for bad-request. */
export function errorWords(code: string, message?: string): string {
  switch (code as ProjectsErrorCode) {
    case 'bad-request':
      return message || "Something in this isn't right. Check the details and try again.";
    case 'not-found':
      return "That project can't be found. It may have been moved or removed.";
    case 'exists':
      return 'A project with that folder name already exists. Choose another folder name.';
    case 'changed':
      return 'Someone changed this project while you were looking at it. Reload to see the latest version.';
    case 'not-allowed':
      return message || "You can't make that change. A shared project can't use your personal files.";
    case 'internal':
      return 'Something went wrong on our side. Try again in a moment.';
    default:
      return message || 'Something went wrong. Please try again.';
  }
}

/** A refusal in the server's own words (it names who can, or what changed), else the plain words for its code. */
export function refusalWords(code: string, message?: string): string {
  if (code === 'internal' || !message) return errorWords(code, message);
  return message;
}

// ─── The form ─────────────────────────────────────────────────────────────────────────────────────

/** A folder name made from a title: lower case, dashes, at most PROJECT_SLUG_MAX. */
export function slugFromTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PROJECT_SLUG_MAX)
    .replace(/-+$/g, '');
}

/** Stages typed one per line or separated by commas. */
export function parseStages(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface FormValues {
  title: string;
  slug: string;
  /** Client slug, or 'personal'. Only used when creating. */
  client: string;
  kind: 'one-off' | 'ongoing' | '';
  status: ProjectStatus;
  health: Light | '';
  comms: Light | '';
  owner: string;
  team: string[];
  service: string[];
  start: string;
  end: string;
  budget: string;
  /** null: the card never set it, and the person has not touched the box. */
  billable: boolean | null;
  stages: string;
  brief: string;
  /** Who can see it (decision 10): the card's line, 'everyone' when it has none. */
  visibility: ProjectVisibility;
}

export function valuesFromCard(card: ProjectCard): FormValues {
  return {
    title: card.title,
    slug: card.slug,
    client: card.space === 'personal' ? 'personal' : (card.client ?? ''),
    kind: card.kind ?? '',
    status: card.status,
    health: card.health ?? '',
    comms: card.comms ?? '',
    owner: card.owner ?? '',
    team: card.team,
    service: card.service,
    start: card.start ?? '',
    end: card.end ?? '',
    budget: card.budgetHours === null ? '' : String(card.budgetHours),
    billable: card.billable,
    stages: card.stages.join('\n'),
    brief: card.brief,
    visibility: card.visibility === 'restricted' ? 'restricted' : 'everyone',
  };
}

export const EMPTY_VALUES: FormValues = {
  title: '',
  slug: '',
  client: '',
  kind: 'one-off',
  status: 'planned',
  health: '',
  comms: '',
  owner: '',
  team: [],
  service: [],
  start: '',
  end: '',
  budget: '',
  billable: null,
  stages: '',
  brief: '',
  visibility: 'everyone',
};

export type FormErrors = Partial<Record<keyof FormValues, string>>;

/** What is wrong with the form, in plain words, keyed by field. {} means it can be sent. */
export function validate(v: FormValues, mode: 'create' | 'edit' | 'card'): FormErrors {
  const e: FormErrors = {};
  const title = v.title.trim();
  if (!title) e.title = 'Give the project a title.';
  else if (title.length > PROJECT_TITLE_MAX) e.title = `Keep the title to ${PROJECT_TITLE_MAX} characters.`;
  if (mode === 'create') {
    if (!v.client) e.client = 'Choose a client.';
    if (!v.slug) e.slug = 'Give the project a folder name.';
    else if (v.slug.length > PROJECT_SLUG_MAX)
      e.slug = `Keep the folder name to ${PROJECT_SLUG_MAX} characters.`;
    else if (!PROJECT_SLUG_PATTERN.test(v.slug))
      e.slug = 'Use lower-case letters and numbers, with single dashes between words.';
  }
  if (v.start && v.end && v.end < v.start) e.end = 'The end date must not be before the start date.';
  if (v.budget.trim()) {
    const n = Number(v.budget);
    if (!Number.isFinite(n) || n < 0) e.budget = 'Enter hours as a number, such as 40.';
    else if (n > PROJECT_BUDGET_MAX_HOURS)
      e.budget = `Keep the hours to ${PROJECT_BUDGET_MAX_HOURS.toLocaleString('en-GB')} or fewer.`;
  }
  const stages = parseStages(v.stages);
  if (stages.length > PROJECT_STAGES_MAX) e.stages = `Use ${PROJECT_STAGES_MAX} stages or fewer.`;
  else if (stages.some((s) => s.length > PROJECT_STAGE_MAX))
    e.stages = `Keep each stage to ${PROJECT_STAGE_MAX} characters.`;
  else if (new Set(stages.map((s) => s.toLowerCase())).size !== stages.length)
    e.stages = 'Each stage needs a different name.';
  if (v.team.length > PROJECT_TEAM_MAX) e.team = `Keep the team to ${PROJECT_TEAM_MAX} people or fewer.`;
  if (v.brief.length > PROJECT_BRIEF_MAX) e.brief = 'The brief is too long.';
  return e;
}

/** All the form's fields as ProjectFields (empty ones left out, or null where a clear is meant). */
export function fieldsFromValues(v: FormValues): ProjectFields & { title: string } {
  const ongoing = v.kind === 'ongoing';
  return {
    title: v.title.trim(),
    kind: v.kind || null,
    status: v.status,
    health: v.health || null,
    comms: v.comms || null,
    owner: v.owner || null,
    team: v.team,
    service: v.service,
    start: v.start || null,
    // `end` belongs to one-off projects only.
    end: ongoing ? null : v.end || null,
    budgetHours: v.budget.trim() ? Number(v.budget) : null,
    billable: v.billable,
    stages: parseStages(v.stages),
    brief: v.brief.trim(),
    // Only a restricted choice is sent on create; 'everyone' is the absence of the line.
    ...(v.visibility === 'restricted' ? { visibility: 'restricted' as const } : {}),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Only what differs from the card, so an edit changes nothing else. {} means nothing changed. */
export function changedFields(card: ProjectCard, v: FormValues): ProjectFields {
  const next = fieldsFromValues(v);
  const was: ProjectFields = {
    title: card.title,
    kind: card.kind,
    status: card.status,
    health: card.health,
    comms: card.comms,
    owner: card.owner,
    team: card.team,
    service: card.service,
    start: card.start,
    end: card.end,
    budgetHours: card.budgetHours,
    billable: card.billable,
    stages: card.stages,
    brief: card.brief,
  };
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(next) as (keyof ProjectFields)[]) {
    if (k !== 'visibility' && !same(next[k], was[k])) out[k] = next[k];
  }
  // Sent only when changed; 'everyone' is sent as such, so the card's line is removed.
  if (v.visibility !== (card.visibility === 'restricted' ? 'restricted' : 'everyone')) {
    out.visibility = v.visibility;
  }
  return out as ProjectFields;
}

/** The fields a teammate changed between two versions of a card, in words ("Status and Health"). */
export function changedFieldWords(a: ProjectCard, b: ProjectCard): string[] {
  const labels: [keyof ProjectFields, string][] = [
    ['title', 'Title'],
    ['kind', 'Kind'],
    ['status', 'Status'],
    ['health', 'Health'],
    ['comms', 'Client comms'],
    ['owner', 'Account Owner'],
    ['team', 'Team'],
    ['service', 'Service'],
    ['start', 'Start date'],
    ['end', 'End date'],
    ['budgetHours', 'Budget hours'],
    ['billable', 'Billable'],
    ['stages', 'Stages'],
    ['brief', 'Brief'],
    ['visibility', 'Who can see it'],
  ];
  return labels
    .filter(([k]) => !same(a[k as keyof ProjectCard], b[k as keyof ProjectCard]))
    .map(([, l]) => l);
}

/** "Status and Health", "Status, Health and Brief". */
export function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/**
 * After a "changed" refusal: the person's edits laid over the latest card. A field the person did not
 * touch (equal to the old card) takes the teammate's value; a field they did touch keeps theirs.
 */
export function mergeOntoLatest(old: ProjectCard, mine: FormValues, latest: ProjectCard): FormValues {
  const was = valuesFromCard(old);
  const now = valuesFromCard(latest);
  const out = { ...now } as Record<string, unknown>;
  for (const k of Object.keys(mine) as (keyof FormValues)[]) {
    if (!same(mine[k], was[k])) out[k] = mine[k];
  }
  return out as unknown as FormValues;
}

// ─── Updates: one row per email conversation ─────────────────────────────────────────────────────

/** One row of the Updates list: a single entry, or every saved part of one email conversation (newest first). */
export interface UpdateRow {
  /** True when the entries share `emailThread`; a lone entry is a plain row. */
  thread: boolean;
  parts: ProjectUpdateItem[];
}

const sentTime = (u: ProjectUpdateItem): number => {
  const t = Date.parse(u.emailSentAt ?? u.at);
  return Number.isNaN(t) ? 0 : t;
};

/**
 * Groups email entries that share `emailThread` into one row, placed where the first of them is in the list
 * (the server already puts a conversation together). Inside a row the newest sent part comes first. With
 * `keep`, only passing entries count: a row shows when any part passes, and only those parts show.
 */
export function groupUpdates(
  updates: readonly ProjectUpdateItem[],
  keep?: (u: ProjectUpdateItem) => boolean,
): UpdateRow[] {
  const rows: UpdateRow[] = [];
  const byThread = new Map<string, UpdateRow>();
  for (const u of updates) {
    if (keep && !keep(u)) continue;
    if (u.kind === 'email' && u.emailThread) {
      const row = byThread.get(u.emailThread);
      if (row) {
        row.parts.push(u);
        continue;
      }
      const made: UpdateRow = { thread: true, parts: [u] };
      byThread.set(u.emailThread, made);
      rows.push(made);
    } else rows.push({ thread: false, parts: [u] });
  }
  for (const row of rows) if (row.thread) row.parts.sort((a, b) => sentTime(b) - sentTime(a));
  return rows;
}

/** "3 updates · latest 24 Nov 2026" for a conversation row. */
export const threadLine = (n: number, latestSentAt: string): string =>
  `${n} ${n === 1 ? 'update' : 'updates'} · latest ${dateWords(latestSentAt)}`;

// ─── Restricted projects: the confirm that says who will stop seeing it (decision 9) ──────────────────────

/** Said on every restricted-project confirm: the app hides it, and an older Cortex doesn't know how. */
export const OLDER_CORTEX_NOTE = 'People on an older Cortex still see it until they update.';
/** Said when a task stays with someone who can no longer see its project. */
export const TASKS_STAY_NOTE = 'Their tasks stay with them, shown as a restricted project.';

/**
 * The people with open tasks in a project who would stop seeing it once it is restricted to this team: not its
 * Account Owner, not on its team, not an owner or scout (`seesAll`). Named in order, once each. Without `seesAll`
 * nobody is left out for being an owner or scout (a longer warning is safer than a shorter one).
 */
export function whoStopsSeeing(
  assignees: readonly (string | null)[],
  project: { owner: string | null; team: readonly string[] },
  seesAll: readonly string[] | undefined,
  team: readonly TeamMember[] | undefined,
): string[] {
  const names: string[] = [];
  const asRestricted = {
    space: 'client' as const,
    visibility: 'restricted' as const,
    owner: project.owner,
    team: [...project.team],
  };
  for (const slug of new Set(assignees)) {
    if (!slug) continue;
    const name = personName(slug, team);
    if (!canTakeTask(asRestricted, { slug, name }, seesAll ?? [])) names.push(name);
  }
  return names;
}

/** What restricting does, said in the question before anyone agrees to it. */
export const RESTRICT_MEANS = `${RESTRICTED_WHO.replace('can see it', 'will see it in Cortex')}.`;

/**
 * The question itself, named for the consequence (design system, Confirm): restricting `title`, or taking `person`
 * off a project that is already restricted.
 */
export function restrictHeading(title: string, person?: string): string {
  return person
    ? `Take ${person} off this restricted project?`
    : `Restrict ${title.trim() || 'this project'}?`;
}

/**
 * The question when the project's tasks couldn't be read: nobody was checked, so it says so and never reassures.
 * `person` is the name of who is being taken off the team; without one the project is being restricted.
 */
export function restrictUncheckedQuestion(person?: string): string {
  const lead = person
    ? `Cortex couldn't check whether ${person} has open tasks here. If they do, they will stop seeing this project. ${TASKS_STAY_NOTE}`
    : "Cortex couldn't check who has open tasks here. Anyone not on the project team will stop seeing it.";
  return `${lead} ${OLDER_CORTEX_NOTE}`;
}

/** The question's text. `names` is who stops seeing it; `switching` is turning it on (else removing from a team). */
export function restrictQuestion(names: readonly string[], switching: boolean): string {
  const who = joinWords(names);
  const lead =
    names.length > 0
      ? `${who} ${names.length === 1 ? 'has' : 'have'} open tasks here and will stop seeing this project. ${TASKS_STAY_NOTE}`
      : switching
        ? 'Nobody with open tasks here will lose sight of it.'
        : '';
  return [lead, OLDER_CORTEX_NOTE].filter(Boolean).join(' ');
}
