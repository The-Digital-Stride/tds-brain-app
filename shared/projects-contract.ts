/**
 * Contract for the projects system (plan docs/plans/2026-11-20-projects-system.md), release 1.
 * The app (server/brain/projects.ts, server/brain/projects-skill.ts, client/src/apps/projects/*) and the
 * brain skill script (brain-skills/tdsapp-projects) build against this file; a test checks the script's
 * constants match. The app never writes brain files itself: every change is a ProjectAction run by the
 * `tdsapp-projects` script, or a TodoProjectAction run by `tdsapp-todo`.
 *
 * NOT BUILT YET (reserved so phase one stores what they need): TimeEntry (phase 2).
 */

import type { LibraryItem } from './contract.ts';
import type { LinkType } from './links.ts';
import type { ProjectRefState, RefAction } from './project-refs-contract.ts';
import type { ProjectUpdateAction, ProjectUpdateRemoveAction } from './project-updates-contract.ts';
import type { ProjectVisibility } from './project-visibility.ts';

// ─── Where projects live (decision 1) ─────────────────────────────────────────────────────────────

/** A project's permanent folder name. Never changes after `create`; the title can. */
export const PROJECT_SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const PROJECT_SLUG_MAX = 60;

/** The card file inside every project folder. */
export const PROJECT_CARD_FILE = 'project.md';

/** Brain-relative folders, `<client>` and `<slug>` filled in. */
export const CLIENT_PROJECTS_DIR = 'clients/<client>/projects/<slug>';
export const PERSONAL_PROJECTS_DIR = 'personal/projects/<slug>';
/** Legacy folders, read in place as internal TDS projects (decision 4). Never moved by R1. */
export const LEGACY_PROJECTS_DIR = 'projects/<slug>';
/** Archived locations, read only (decision 4b). Keys still resolve, so old to-dos and later time entries never orphan. */
export const LEGACY_ARCHIVE_DIR = 'projects-archive/<slug>';
export const ARCHIVED_CLIENT_PROJECTS_DIR = 'clients/_archive/<client>/projects/<slug>';
/**
 * Archive plan (docs/plans/2026-11-21-project-archive-delete.md, decision 1): where `archive` puts a
 * project, beside its live folder and at the same depth (so the card's relative links still work).
 * Read as archived (read only); keys unchanged. Legacy `projects/<slug>` archives to LEGACY_ARCHIVE_DIR.
 */
export const CLIENT_PROJECTS_ARCHIVE_DIR = 'clients/<client>/projects-archive/<slug>';
export const PERSONAL_PROJECTS_ARCHIVE_DIR = 'personal/projects-archive/<slug>';
/**
 * Reader precedence for INTERNAL_CLIENT keys (overseer B4): the first folder found wins; any later
 * folder with the same slug is reported in ProjectList.duplicates and never shown as a second project.
 * `create` refuses a slug found in ANY of these.
 */
export const INTERNAL_PRECEDENCE = [
  'clients/the-digital-stride/projects/<slug>',
  'projects/<slug>',
  'clients/the-digital-stride/projects-archive/<slug>',
  'projects-archive/<slug>',
] as const;
// Any other client: the live folder, then `clients/<client>/projects-archive/<slug>`, then
// `clients/_archive/<client>/projects/<slug>`. Personal: `personal/projects`, then `personal/projects-archive`.
/** The client legacy and internal projects belong to. */
export const INTERNAL_CLIENT = 'the-digital-stride';

/**
 * Where a project lives. 'legacy' = a folder in `projects/`, reported under INTERNAL_CLIENT.
 * A slug is unique per client, and INTERNAL_CLIENT's slugs are unique across `clients/the-digital-stride/projects/`
 * AND `projects/` together (the script refuses a clash), so a key never points at two folders.
 */
export type ProjectSpace = 'client' | 'personal' | 'legacy';
/**
 * Every folder in a projects location is a project in all three spaces (overseer B3), card or not.
 * 'none': no `project.md` (title from README's first heading, else the folder name tidied up).
 * 'unreadable': `project.md` exists but its frontmatter can't be parsed (merge markers, hand edits):
 * still a project, shown with a warning, read-only until fixed; its key keeps resolving.
 */
export type CardState = 'ok' | 'none' | 'unreadable';

/**
 * The one string every link uses: `<client>/<slug>` for client and legacy projects
 * (legacy: `the-digital-stride/<slug>`), `personal/<slug>` for personal ones.
 * Written to to-do frontmatter as `project:` (decision 5) and, in phase 2, to time entries.
 * `personal` is never a client slug (the script refuses to treat it as one).
 */
export type ProjectKey = string;
export const PROJECT_KEY_PATTERN = /^(personal|[a-z0-9]+(-[a-z0-9]+)*)\/[a-z0-9]+(-[a-z0-9]+)*$/;
/** Each side of the slash at most this long (checked separately from the pattern). */
export const PROJECT_KEY_SEGMENT_MAX = 60;
// Legacy folder names that fail PROJECT_SLUG_PATTERN are skipped and counted (ProjectList.skippedFolders).

// ─── The card (decision 2) ─────────────────────────────────────────────────────────────────────────

export type ProjectKind = 'one-off' | 'ongoing';
export type ProjectStatus = 'planned' | 'active' | 'on-hold' | 'done';
export type Light = 'green' | 'amber' | 'red';
/** Mirrors Monday's TDS Projects "Type" column. More may be added; readers keep unknown values as text. */
export type ProjectService = 'ppc' | 'seo' | 'social-email' | 'hosting' | 'website-development';

export const PROJECT_TITLE_MAX = 120;
export const PROJECT_BRIEF_MAX = 20_000;
export const PROJECT_STAGES_MAX = 12;
export const PROJECT_STAGE_MAX = 40;
export const PROJECT_TEAM_MAX = 20;
export const PROJECT_BUDGET_MAX_HOURS = 100_000;
export const PROJECT_LINKS_MAX = 200;

/**
 * `project.md` frontmatter, as written by the script (snake_case on disk, keys in this order).
 * Every field but `v`, `title` and `status` is optional on disk; readers treat missing as null/[].
 * Unknown keys are kept byte-for-byte by every edit (decision 9).
 *
 *   v: 1
 *   title: "Website rebuild"
 *   client: skyseal               # absent for personal; INTERNAL_CLIENT for internal
 *   kind: one-off
 *   status: active
 *   health: green
 *   comms: amber
 *   owner: steve-blassberg        # the Account Owner (team slug)
 *   team: [simon-jones, ian-hancock]
 *   service: [ppc, seo]
 *   start: 2026-11-20
 *   end: 2027-02-28               # one-off only; the script refuses `end` before `start`
 *   budget_hours: 40            # whole project for one-off; per calendar month for ongoing
 *   billable: true
 *   stages: [Discovery, Build, Launch]
 *   monday_id: 1234567890         # reserved for the switch-over import (decision 16); omitted when empty
 *   created: 2026-11-20           # written once by `create`/`card`, never changed
 *   created_by: ian-hancock
 *
 * No `updated`/`updated_by` stamps (overseer S2): two edits between syncs would then always clash
 * textually and stall the brain's sync. "Last changed by/when" comes from git on read (lastChanged).
 * Empty fields are omitted, not written as null.
 *
 * Body: the brief (markdown), then an optional `## Linked files` section of `- [name](relative path)`
 * lines, the same format and parser as to-do attachments (shared/todo-files.ts).
 */
export interface ProjectCard {
  key: ProjectKey;
  space: ProjectSpace;
  slug: string;
  /** Null for personal projects. INTERNAL_CLIENT for legacy and internal ones. */
  client: string | null;
  /** Brain-relative folder, e.g. "clients/skyseal/projects/website-rebuild". */
  folder: string;
  /** See CardState. 'none' and 'unreadable' are read-only until "Add a card" (`card` action) or a fix. */
  card: CardState;
  /** True for archive locations (projects-archive/, clients/_archive/): status forced 'done', no actions. */
  archived: boolean;
  title: string;
  kind: ProjectKind | null;
  status: ProjectStatus;
  health: Light | null;
  comms: Light | null;
  owner: string | null;
  team: string[];
  /**
   * Restricted projects (plan 2026-11-27): the card's `visibility:` line. 'restricted' = seen in the app only
   * by its Account Owner, its team, and every owner and scout (shared/project-visibility.ts). Always set by
   * this server; absent (an older server) reads as 'everyone'. Never 'restricted' on a personal project.
   */
  visibility?: ProjectVisibility;
  /** Known values typed; anything else kept as written. */
  service: (ProjectService | string)[];
  start: string | null;
  end: string | null;
  budgetHours: number | null;
  billable: boolean | null;
  stages: string[];
  mondayId: string | null;
  created: string | null;
  createdBy: string | null;
  /** From `git log -1` on the folder: who (team slug, else git name) and when (ISO). Null outside git or when unknown. */
  lastChanged: { by: string; at: string } | null;
  /**
   * ISO time of this person's newest change (git authorship, or an uncommitted file) under `folder`; null when
   * they have none. Filled when the list is served, never stored. Absent for personal projects, when the history
   * couldn't be read, and from older servers.
   */
  lastMine?: string | null;
  /** The body without the `## Linked files` section, trimmed. */
  brief: string;
  /** Brain-relative paths from `## Linked files`, in written order. */
  links: string[];
  /** SHA-256 hex of `project.md`'s bytes ('' when card !== 'ok'). Sent back as `expect`. */
  version: string;
  /** Counted from all open TDS to-dos (and this person's personal ones) whose projectMatch points here. */
  openTodos: number;
  /** Decision 26: people on the team because of their to-dos, worked out on read. Never written to the card. */
  teamFromTodos: TeamFromTodo[];
  /**
   * Brain path of a legacy `todo.md` checklist in the folder, else null. Linked from Overview, never
   * counted as to-dos (six legacy folders have one).
   */
  checklist: string | null;
  /**
   * Brain compat decision 10: the unticked `- [ ]` items in that checklist's `## Active` section (the ones
   * the Workbench shows), at most PROJECT_CHECKLIST_MAX, each at most PROJECT_CHECKLIST_ITEM_MAX
   * characters. Shown, never counted. Absent when there's no checklist, and from older readers.
   */
  checklistOpen?: string[];
  /**
   * Move plan decision 4: keys this project had before it was moved (frontmatter `moved_from:`, oldest
   * first, at most PROJECT_MOVED_FROM_MAX). Old keys resolve here (decision 5). Absent from older readers.
   */
  movedFrom?: ProjectKey[];
  /**
   * R2 phase 4b (shared/project-refs-contract.ts): the project code as written on the card (upper-cased), null
   * when none or invalid. Absent from older readers.
   */
  ref?: string | null;
  refState?: ProjectRefState;
  /** Other cards holding the same (folded) ref, when refState is 'duplicate'. */
  refDuplicateOf?: ProjectKey[];
}

/**
 * Decision 26. Assignees of TDS to-dos matched to the project that are open, or done (`todo/done/`,
 * by `completed_at`) within TEAM_FROM_TODOS_DAYS, minus anyone already `owner` or in `team`.
 * Personal to-dos never count. Sorted by `openTodos` desc, then `lastActive` desc.
 */
export interface TeamFromTodo {
  /** Team slug. */
  person: string;
  openTodos: number;
  /** ISO date of their latest matched to-do activity (created, assigned or completed). */
  lastActive: string;
}
export const TEAM_FROM_TODOS_DAYS = 30;

// ─── Reading (decision 10) ─────────────────────────────────────────────────────────────────────────

/** `GET /api/projects` → ProjectList. Personal projects are only this Mac's (they never sync). */
export interface ProjectList {
  projects: ProjectCard[];
  /** The script answered `capabilities` with PROJECTS_CAPABILITY; false → the app is read-only with a notice. */
  canChange: boolean;
  /**
   * Tidy rows still waiting (overseer B1): distinct old labels on open TDS and own personal to-dos
   * (never `todo/done/`) whose match is 'legacy', 'client' or 'loose', minus labels skipped on this Mac.
   * 0 hides the tidy-up.
   */
  looseLabels: number;
  /** Same-slug folders shadowed by INTERNAL_PRECEDENCE, e.g. ["projects/client-portal"]. Shown as a notice. */
  duplicates: string[];
  /** Folders whose names fail PROJECT_SLUG_PATTERN, skipped. */
  skippedFolders: number;
  /**
   * Move plan: the script answers PROJECTS_MOVE_CAPABILITY and tdsapp-todo answers TODO_PROJECT_CAPABILITY.
   * False (or absent, older servers) → no Move button; the client shows read-only.
   */
  canMove?: boolean;
  /** Archive plan: the script answers PROJECTS_ARCHIVE_CAPABILITY. False/absent → no Archive, Unarchive or Delete. */
  canArchive?: boolean;
  /** Move plan B1: card-less folders left behind by a move (their key is in a live card's movedFrom). Not in `projects`. */
  leftovers?: string[];
  /**
   * Claude artifacts in projects (decision 8): "Add a claude.ai page" is offered. True only when changes would be
   * allowed (`canChange`), `tdsapp-files` reports 'files-artifact-v1' and this person may add files. Absent = false.
   */
  canAddArtifact?: boolean;
  /**
   * Project links (plan 2026-12-01-project-links): "Add link" is offered. True only when changes would be allowed
   * (`canChange`), `tdsapp-files` reports 'files-link-v1' and this person may add files. Absent = false.
   */
  canAddWebLink?: boolean;
  /**
   * Edit project links (plan 2026-12-02-edit-project-links): Edit on a Links row. True only when changes would be
   * allowed (`canChange`), `tdsapp-files` reports 'files-link-edit-v1' and this person may add files. Absent = false.
   */
  canEditLink?: boolean;
  /**
   * File uploads (plan 2026-11-26-file-types-and-uploads): "Upload" is offered on a project's Files tab. True only
   * when changes would be allowed (`canChange`), `tdsapp-files` reports 'files-add-v1' and this person may add
   * files. Absent = false. Per card the client also needs it not archived, `card === 'ok'` and `space !== 'legacy'`.
   */
  canUploadFiles?: boolean;
  /** R2 phase 4b: canChange && the script answers PROJECTS_REFS_CAPABILITY. False/absent → no code buttons. */
  canRef?: boolean;
  /** R2 phase 4b: canRef && identity.role 'owner' or 'scout'. Gates "Give projects codes". */
  canRefAll?: boolean;
  /**
   * Chat summaries: canChange && the script answers PROJECTS_CHAT_SUMMARY_CAPABILITY (shared/chat-summary-contract.ts).
   * False/absent → no Save to project anywhere.
   */
  canSaveChat?: boolean;
  /**
   * Restricted projects: canChange && the script answers PROJECTS_VISIBILITY_CAPABILITY. False/absent → no
   * "Who can see it" control. Per card the client also needs `mayRestrict(card, identity)`.
   */
  canRestrict?: boolean;
  /**
   * Restricted projects: every slug form (`personSlugs`) of each owner and scout on the roster. They see
   * every project, so they can take a task in a restricted one (`canTakeTask`). Absent on an older server:
   * the client then blocks nobody itself (the server still refuses).
   */
  seesAll?: string[];
}

/** `POST ROUTES.projectArtifact` (decision 8). JSON only; the server builds the target path and files a link card. */
export interface ProjectArtifactRequest {
  key: ProjectKey;
  /** A claude.ai artifact address; query and fragment are dropped. */
  url: string;
  /** 1-200 characters, no control characters. */
  title: string;
  /** At most 300 characters. */
  description?: string;
}

/** `POST ROUTES.projectWebLink` (plan 2026-12-01-project-links). JSON only; the server builds the target path and files a link page. */
export interface ProjectWebLinkRequest {
  key: ProjectKey;
  /** An ordinary web address; it passes `cleanLinkUrl` (a claude.ai page goes to `projectArtifact` instead). */
  url: string;
  /** 1-200 characters, no control characters. */
  title: string;
  /** Default `guessLinkType(url)`. */
  type?: LinkType;
  /** At most 300 characters. */
  note?: string;
}

export interface ProjectWebLinkResponse {
  /** Brain-relative path the skill saved it at (a number added when the name was taken). */
  path: string;
  /** The cleaned address that was saved. */
  url: string;
}

/**
 * `POST ROUTES.projectLinkEdit` (plan 2026-12-02-edit-project-links). Changes a saved web link or a claude.ai link
 * card in place, through `tdsapp-files edit-link`. The kind can't change: a web link keeps an ordinary address,
 * a card a claude.ai one.
 */
export interface ProjectLinkEditRequest {
  key: ProjectKey;
  /** The link file, exactly `<card folder>/files/<name>.html` (the item's `path`). */
  path: string;
  /** The item's `version`: a file changed since it was listed is refused (409 `changed`). */
  expect: string;
  url: string;
  /** 1-200 characters, no control characters. */
  title: string;
  /** Web links only. Absent keeps the saved type. */
  type?: LinkType;
  /** A web link's note or a card's description, at most 300 characters. Absent or '' clears it. */
  note?: string;
}

export interface ProjectLinkEditResponse {
  /** The same path: the file name never changes. */
  path: string;
  url: string;
  kind: 'web' | 'card';
}

export interface ProjectArtifactResponse {
  /** Brain-relative path the skill saved it at (a number added when the name was taken). */
  path: string;
  kind: 'copy' | 'link';
}

// ─── Changing (decisions 8, 9) ─────────────────────────────────────────────────────────────────────

export const PROJECTS_CAPABILITY = 'projects-v1';
export const PROJECTS_SCRIPT_TIMEOUT_MS = 10_000;

/** Fields a create or edit may set. `null` clears; absent leaves as is (edit). */
export interface ProjectFields {
  title?: string;
  kind?: ProjectKind | null;
  status?: ProjectStatus;
  health?: Light | null;
  comms?: Light | null;
  owner?: string | null;
  team?: string[];
  /** Restricted projects: 'restricted' writes the card's line, 'everyone' removes it; absent leaves it. */
  visibility?: ProjectVisibility;
  service?: string[];
  start?: string | null;
  end?: string | null;
  budgetHours?: number | null;
  billable?: boolean | null;
  stages?: string[];
  brief?: string;
}

/**
 * `POST /api/projects/change` body, passed to the script as one JSON object on stdin (camelCase → the
 * script maps to snake_case). Every action but `create` and `card` carries `expect` = ProjectCard.version.
 * The script answers one line: `{ok:true, key, version}` or `{ok:false, error: ProjectsErrorCode, message}`.
 * Who did it always comes from this Mac's git identity matched against the team (as tdsapp-files).
 */
export type ProjectAction =
  | {
      kind: 'create';
      space: 'client' | 'personal';
      client?: string;
      slug: string;
      fields: ProjectFields & { title: string };
    }
  /**
   * Adds `project.md` to ANY card-less project folder (legacy, client or personal; not archived). Title
   * defaults to the README heading or folder name. Refused with `exists` if a card appeared meanwhile.
   * Never moves or edits anything else.
   */
  | { kind: 'card'; key: ProjectKey; fields: ProjectFields }
  | { kind: 'edit'; key: ProjectKey; fields: ProjectFields; expect: string }
  /** Adds a `- [name](path)` line to `## Linked files`. Refused when a shared project would link a `personal/` file. */
  | { kind: 'link'; key: ProjectKey; path: string; expect: string }
  | { kind: 'unlink'; key: ProjectKey; path: string; expect: string }
  /**
   * Move plan (docs/plans/2026-11-21-project-move.md): moves the folder to `clients/<client>/projects/<slug>`.
   * `client` is never 'personal'. `check: true` writes nothing and answers `{ok:true, check: ProjectMoveCheck}`
   * or the refusal the move would get. Otherwise answers `{ok:true, key: <new key>, version}`.
   * `filesExpect` (a check's `filesVersion`): refused with `changed` when the folder's files differ.
   */
  | {
      kind: 'move';
      key: ProjectKey;
      client: string;
      expect: string;
      dropPersonal?: true;
      check?: true;
      filesExpect?: string;
    }
  /**
   * Archive plan decision 2: moves a live project's folder to its archive location (same slug, never
   * renamed). Card-less folders too. `check: true` writes nothing and answers `{ok:true, check: ProjectRemoveCheck}`.
   * `expect` is required when the folder has a card. Answers `{ok:true, key, version: ''}`.
   */
  | { kind: 'archive'; key: ProjectKey; expect?: string; check?: true; filesExpect?: string }
  /** Decision 3: the reverse of `archive`, back to the live location. Refused with `exists` if one is there. */
  | { kind: 'unarchive'; key: ProjectKey; expect?: string; check?: true; filesExpect?: string }
  /**
   * Decision 4: removes the folder and everything in it. Only an archived project, or a live one holding
   * nothing but its card. Shared projects: the card's Account Owner or the brain's Owner (role 'owner');
   * card-less: the brain's Owner. `filesExpect` is required (not with `check`).
   */
  | {
      kind: 'delete';
      key: ProjectKey;
      expect?: string;
      check?: true;
      filesExpect?: string;
      /** Deletes the stray live folder (ProjectList.leftovers), not the archive the key reads. */
      leftover?: true;
    }
  /** R2 phase 2: adds one entry to the project's updates log (shared/project-updates-contract.ts). */
  | ProjectUpdateAction
  | ProjectUpdateRemoveAction
  /** R2 phase 4b: give a card (or, brain Owner only, every card lacking one) a project code. */
  | RefAction
  | { kind: 'capabilities' };

/** The script answers `capabilities` with this too once it can `archive`, `unarchive` and `delete` (0.3). */
export const PROJECTS_ARCHIVE_CAPABILITY = 'projects-archive-v1';

/** The script answers `capabilities` with this too once it can `move` (tdsapp-projects 0.2). */
export const PROJECTS_MOVE_CAPABILITY = 'projects-move-v1';
/** At most this many old keys are kept in `moved_from:`; the oldest drop off. */
export const PROJECT_MOVED_FROM_MAX = 10;
/** Most open items read from a legacy `todo.md` checklist (brain compat decision 10). */
export const PROJECT_CHECKLIST_MAX = 20;
/** Longest checklist item kept, in characters. */
export const PROJECT_CHECKLIST_ITEM_MAX = 200;

/** What a move would do, for the confirm panel (`check: true`). Paths are brain-relative. */
export interface ProjectMoveCheck {
  /** The new key, `<client>/<slug>`. */
  key: ProjectKey;
  /** Files in the folder that will move (git would sync them for a shared destination), sorted, at most 50. */
  files: string[];
  fileCount: number;
  /** Files in the folder git ignores at the destination: they move but stay on this Mac. */
  ignoredCount: number;
  /** `personal/` files the card links from outside its own folder: unlinked by `dropPersonal`. */
  personalLinks: string[];
  /**
   * Security review: a fingerprint of the folder's files, so a file saved into it after the check can't
   * move unlisted. Hex SHA-256 of every file the walk sees (ignored ones included), folder-relative,
   * sorted, joined with "\n". Sent back as the move's `filesExpect`.
   */
  filesVersion: string;
}

/** `POST /api/projects/move`: exactly these fields. */
export interface ProjectMoveRequest {
  key: ProjectKey;
  client: string;
  expect: string;
  dropPersonal?: true;
  check?: true;
  /** The check's `filesVersion`. Optional on the wire (older apps); the current app always sends it with a move. */
  filesExpect?: string;
}

/** Answer to a check. */
export interface ProjectMoveCheckResponse {
  check: ProjectMoveCheck;
  /** Open to-dos (TDS and this person's personal ones) that will be re-pointed. */
  todos: number;
}

/** Answer to a move. */
export interface ProjectMoveResult {
  list: ProjectList;
  key: ProjectKey;
  /** Open to-dos re-pointed to the new key, and those that couldn't be (they still resolve by alias). */
  todosMoved: number;
  todosLeft: number;
}

/** What archive, unarchive or delete would touch (`check: true`). Paths are brain-relative. */
export interface ProjectRemoveCheck {
  key: ProjectKey;
  /** Where the folder is now, and where it would go (null for delete). */
  from: string;
  to: string | null;
  /** Every file in the folder, the card included, sorted, at most 50 listed. */
  files: string[];
  fileCount: number;
  /** By kind, from the extension (LIBRARY image and document types; anything else is 'other'). */
  images: number;
  documents: number;
  other: number;
  bytes: number;
  /** Files git ignores (they never synced: only this Mac has them). */
  ignoredCount: number;
  /**
   * Overseer B3: files no other Mac and no git history has (ignored ones, or every file of a personal
   * project). Delete can't be undone for these; the panel says so.
   */
  localOnlyCount: number;
  /**
   * Decision 8: brain files OUTSIDE the folder that name its path (cards' Linked files, to-do `## Files`,
   * skills, rules), at most 20, so the person sees what will break. Text files only; never todo/done/.
   */
  references: string[];
  /** At least this many (the grep stops early; overseer S4). */
  referenceCount: number;
  /** As ProjectMoveCheck.filesVersion. Sent back as `filesExpect`. */
  filesVersion: string;
  /** Delete only: the folder holds nothing but its card (a live project may then be deleted). */
  empty: boolean;
  /**
   * Overseer S1: decided by the script alone (its `identity()` and roles). For archive and unarchive,
   * whether this person may; for delete, whether this person may delete it.
   */
  allowed: boolean;
  /** When not allowed, who can, in words ("Ian Hancock (the Account Owner) or the brain's Owner"). */
  allowedWho: string;
}

/**
 * An OPEN to-do linked to the project (key or moved-from alias), for the archive and delete panels.
 * Done to-dos are never listed or changed (overseer S3: `todo/done/` is the record); only counted.
 */
export interface ProjectRemoveTodo {
  id: string;
  title: string;
  scope: 'tds' | 'personal';
  /** Assignee slug, or null for nobody. */
  assignee: string | null;
  version: string;
}

/**
 * `POST /api/projects/archive` and `/api/projects/delete`, exactly these fields.
 * `todos` (not with `check`): what happens to each listed to-do. Archive: 'done' | 'keep'.
 * Delete: 'delete' | 'unlink'. A to-do not listed is left as it is.
 */
export interface ProjectRemoveRequest {
  key: ProjectKey;
  /** 'unarchive' only on the archive route. */
  action: 'archive' | 'unarchive' | 'delete';
  expect?: string;
  check?: true;
  filesExpect?: string;
  todos?: {
    id: string;
    scope: 'tds' | 'personal';
    version: string;
    do: 'done' | 'keep' | 'delete' | 'unlink';
  }[];
}

export interface ProjectRemoveCheckResponse {
  check: ProjectRemoveCheck;
  todos: ProjectRemoveTodo[];
  /** Done to-dos linked to the project: kept as they are, counted for the panel. */
  doneTodos: number;
}

export interface ProjectRemoveResult {
  list: ProjectList;
  key: ProjectKey;
  /** To-do changes that worked, and the ids of those that didn't (the folder change happened, or threw). */
  todosChanged: number;
  todosFailed: string[];
  /**
   * Correctness review: delete only. The project is gone (renamed out of sight) but removing the hidden
   * folder failed part-way; it stays on this Mac, git-ignored. Brain-relative path. To-do choices still apply.
   */
  leftBehind?: string;
}

export type ProjectsErrorCode =
  | 'bad-request'
  | 'not-found'
  | 'exists'
  | 'changed'
  | 'not-allowed'
  | 'internal';

/** HTTP status per code (routes): 400, 404, 409, 409, 403, 500. */
export const PROJECTS_ERROR_STATUS: Record<ProjectsErrorCode, number> = {
  'bad-request': 400,
  'not-found': 404,
  exists: 409,
  changed: 409,
  'not-allowed': 403,
  internal: 500,
};

/** Thrown by the projects readers and the tidy-up. `message` is plain UK English, fit to show the user. */
export class ProjectsError extends Error {
  readonly code: ProjectsErrorCode;
  constructor(code: ProjectsErrorCode, message: string) {
    super(message);
    this.name = 'ProjectsError';
    this.code = code;
  }
}

// ─── To-dos (decisions 5, 6) ───────────────────────────────────────────────────────────────────────

/** Capability `tdsapp-todo` v0.6 answers; the app shows Project/Stage fields only with it (TodoList.canProject). */
export const TODO_PROJECT_CAPABILITY = 'todo-project-v1';

/**
 * v0.6 `add` gains optional `client`, `project`, `stage` (one write, overseer S5). Same checks as
 * TodoProjectAction. A save that changes several fields sends them in the order edit → due → project →
 * assignee.
 */
export interface TodoAddProjectFields {
  client?: string | null;
  project?: ProjectKey | null;
  stage?: string | null;
}

/**
 * v0.6 `move` (overseer B2): moving a personal to-do to TDS whose `project:` is a `personal/` key is
 * refused with `not-allowed` unless the request carries `dropProject: true`, in which case the script
 * removes the `project:` and `stage:` lines in the moved copy. The app asks first ("This to-do is in a
 * private project. Moving it to the team removes it from that project.").
 */
export interface TodoMoveProjectFields {
  dropProject?: true;
}

/**
 * New `tdsapp-todo` action (script v0.6, capability 'todo-project-v1'): sets a to-do's client, project
 * and stage together. `project` is a ProjectKey or null; when set, `client` must equal the key's client
 * (null for personal). A TDS (shared) to-do may not take a `personal/` key: `not-allowed`.
 * Writes `client:`, `project:`, `stage:` in frontmatter; null removes the line. Other bytes unchanged.
 */
export interface TodoProjectAction {
  kind: 'project';
  id: string;
  scope?: 'tds' | 'personal';
  client: string | null;
  project: ProjectKey | null;
  stage: string | null;
  expect?: string;
}

/**
 * How a to-do's `project:` value is read: pure function
 * `resolveTodoProject(value, todoClient, scope, projects, clients)` in shared/projects.ts.
 * A TDS to-do resolves ONLY against shared projects (never `personal/`), so it reads the same on every
 * Mac (overseer B2). A personal to-do may resolve against either.
 * Precedence (overseer S3):
 * 1. Well-formed ProjectKey: folder exists (any space, archive included) → 'key'; else → 'missing'.
 *    The key's client wins if `client:` disagrees; `client:` absent → derived from the key.
 * 2. Slash-less label equal to a client slug → 'client' ("harvey-nash").
 * 3. Slash-less label equal to a project slug: within the to-do's `client:` when it has one; else
 *    exactly one match among eligible projects → 'legacy'. Several matches → 'loose'.
 * 4. Anything else → 'loose' (shown as text, as today).
 * 'missing' is never offered in the tidy-up and never fuzzy-merged: the folder may arrive with a sync.
 */
export type TodoProjectMatch =
  | { how: 'key' | 'legacy'; key: ProjectKey }
  | { how: 'missing'; key: ProjectKey }
  | { how: 'client'; client: string }
  | { how: 'loose'; label: string }
  /**
   * Restricted projects: the label names a project this person can't see. No key, title or label; the row's
   * own `project` and `stage` are sent as null. Shown as RESTRICTED_LABEL, linking nowhere.
   */
  | { how: 'restricted' }
  | { how: 'none' };

/** Added to TodoItem (shared/contract.ts) in R1. Old servers send neither; the client treats absent as null / none. */
export interface TodoProjectFields {
  stage: string | null;
  projectMatch: TodoProjectMatch;
}

// ─── Files (decision 7) ────────────────────────────────────────────────────────────────────────────

/**
 * Added to LibraryItem in R1: the keys of every project the file belongs to, by folder (inside a project
 * folder) or by link (listed in a card's `## Linked files`). [] when none. Absent from older servers.
 * Computed when serving, never cached with the item (overseer B5): a card edit in one scope changes
 * items cached in another.
 */
export interface LibraryProjectFields {
  projects: ProjectKey[];
}

/** The library scope for legacy `projects/` folders. Read-only in R1: no delete, own watch folder. */
export const LEGACY_PROJECTS_SCOPE = 'shared:projects';

/**
 * `GET /api/projects/files?key=<ProjectKey>&kind=image|document` → { items: LibraryItem[] }: every file
 * in the project's folder (whatever scope it sits in) plus each `## Linked files` path that resolves to a
 * listable library item (via the library's `itemForPath`). A link the person can't see (another's
 * personal file) or that is gone is left out, and counted in `hidden`. The picker's project choice and the
 * project page's Files tab both use this, because a project's files can span scopes.
 */
export interface ProjectFilesResponse {
  items: LibraryItem[];
  hidden: number;
}

// ─── A project's to-dos, every assignee (review fix, UX B2) ──────────────────────────────────────

/**
 * `GET /api/projects/todos?key=<ProjectKey>` → ProjectTodosResponse: every OPEN to-do whose projectMatch
 * points at the project — all TDS to-dos whoever they are assigned to, plus this person's own personal
 * ones (never anyone else's). Read-only rows; `mine` rows can be opened in the to-do panel by `key`.
 * `count` always equals ProjectCard.openTodos for the same read.
 */
export interface ProjectTodoRow {
  /** TodoItem.key: `id` for TDS, `personal/<id>` for personal. */
  key: string;
  id: string;
  scope: 'tds' | 'personal';
  title: string;
  assignee: string | null;
  due: string | null;
  stage: string | null;
  /** True when the to-do is in this person's TodoList (`mine` or `open`), so the panel can open it. */
  mine: boolean;
}
/** A finished to-do in the project (done-todos plan, decision 7). */
export interface ProjectDoneRow {
  /** DoneTodo.key: `done:todo/done/<id>` or `done:personal/todo/done/<id>`. */
  key: string;
  id: string;
  scope: 'tds' | 'personal';
  title: string;
  assignee: string | null;
  stage: string | null;
  /** YYYY-MM-DD it was ticked (stamp, else git), or null when not known. */
  doneDate: string | null;
  /** Who ticked it (DoneTodo.done.name), or null when not known. Not the assignee. */
  doneBy: string | null;
}
export interface ProjectTodosResponse {
  todos: ProjectTodoRow[];
  count: number;
  /** Most recently finished first. Absent from older servers: no Done section. */
  done?: ProjectDoneRow[];
  doneCount?: number;
}

// ─── The picker (decision 11) ──────────────────────────────────────────────────────────────────────

/**
 * The app-wide choice grows a project: client choice stays as today ("client:<slug>", "personal",
 * NO_CLIENT, ''); project choice is a ProjectKey or ''. Setting a different client clears the project.
 * A project choice always implies its client choice (personal → "personal").
 */
export type ProjectChoice = ProjectKey | '';

// ─── Tidy-up (decision 13) ─────────────────────────────────────────────────────────────────────────

export type TidySuggestion =
  | { do: 'link'; key: ProjectKey; why: 'same-slug' }
  | { do: 'client-only'; client: string; why: 'is-a-client' }
  | { do: 'merge'; into: string; why: 'near-spelling' }
  | { do: 'clear'; why: 'placeholder' }
  | { do: 'new-project'; client: string | null; slug: string; why: 'no-match' }
  | { do: 'skip'; why: 'no-match' };

/**
 * Suggestion rules (`suggestTidy`, server/brain/tidy.ts; overseer S4):
 * - 'legacy' match → link to that key. 'client' match → client only (sets `client:` only when absent;
 *   a to-do whose `client:` already names a DIFFERENT client is left out of the row and listed apart).
 * - near spelling → merge only on a plural (`s`/`es`), hyphen difference, or edit distance 1 with
 *   both labels at least 6 characters. Never for short labels (`os`).
 * - the template placeholders `optional-project-slug` and `optional-project-key` → clear.
 * - otherwise → new project under the to-do's `client:`, else INTERNAL_CLIENT (never personal for a
 *   TDS to-do), or skip.
 */
/** One row of the tidy-up screen: one old label and every to-do carrying it. Nothing changes until approved. */
export interface TidyRow {
  label: string;
  todos: {
    id: string;
    scope: 'tds' | 'personal';
    title: string;
    client: string | null;
    assignee: string | null;
    version: string;
  }[];
  /** To-dos with this label left out because their `client:` names another client. Shown, not changed. */
  conflicts: { id: string; scope: 'tds' | 'personal'; title: string; client: string }[];
  suggestion: TidySuggestion;
}

/**
 * `GET /api/projects/tidy` → TidyList. `POST /api/projects/tidy` with TidyApply → TidyList (re-read from
 * disk after every apply, so a partial failure just shows what's left; an `exists` on create becomes a link).
 * Unlike /api/todos/change, the tidy route may change ANY open TDS to-do, a teammate's included (overseer
 * B1), but only the `client:`/`project:`/`stage:` lines, each with its own `expect`. Personal to-dos: own only.
 * Skips are kept in the app's own data folder (`tidy-skips.json`), per Mac, never in the brain.
 */
export interface TidyList {
  rows: TidyRow[];
  skipped: string[];
}

export type TidyApply =
  | { label: string; do: 'approve'; suggestion: TidySuggestion }
  | { label: string; do: 'skip' }
  | { label: string; do: 'unskip' };

/** Per-to-do outcome of an approve: the row is re-read either way. */
export interface TidyApplyOutcome {
  changed: number;
  failed: { id: string; error: 'changed' | 'not-found' | 'not-allowed' | 'internal' }[];
}

// ─── Phase 2 (reserved, NOT BUILT) ─────────────────────────────────────────────────────────────────

/**
 * One time entry. Phase 2 stores them one file per person per Mac per month (so no two Macs ever write
 * one file, as `tdsapp-deleted/log/`), e.g. `time/<person>.<machine-id>/<YYYY-MM>.jsonl`. Suggestions never count in a report until approved.
 * Listed here so R1 keeps every id an entry needs stable: client slug, ProjectKey, to-do key, person slug.
 */
export interface TimeEntry {
  v: 1;
  id: string;
  person: string;
  date: string;
  minutes: number;
  client: string | null;
  project: ProjectKey | null;
  todo: string | null;
  stage: string | null;
  source: 'timer' | 'manual' | 'session' | 'suggested' | 'tracket';
  status: 'suggested' | 'approved' | 'rejected';
  billable: boolean;
  note: string;
  /** Client-safe notes are the only ones a client-facing report may show. */
  clientSafe: boolean;
}

// ─── Reserved names inside a project folder (decision 27) ──────────────────────────────────────────

/** Reserved in every project folder. R1 never lets `tdsapp-files` delete PROTECTED ones. */
export const PROJECT_RESERVED_NAMES = [
  'project.md',
  'retainer.md',
  'summary.md',
  'updates/',
  'months/',
  'reports/',
] as const;
/** Hidden from Documents and Images (library rules) and refused by `tdsapp-files` delete, from R1. */
export const PROJECT_PROTECTED_NAMES = ['project.md', 'retainer.md', 'updates/', 'months/'] as const;
// Every reserved layout is FLAT (overseer S2): frontmatter values are text or lists of text only
// (server/brain/frontmatter.ts), lists as quoted `- ` items, anything tabular as a markdown body table.

// ─── Release 2 (reserved, NOT BUILT): updates and email entries (decisions 21, 30, 31) ─────────────

/**
 * One file per entry: `<project folder>/updates/<YYYY-MM-DD>-<HHmm>-<person>-<random6>.md` (a random
 * suffix, so one person's two Macs never collide). Flat frontmatter on disk:
 *
 *   v: 1
 *   kind: email                    # note | call | status | owner | email | digest | contract
 *   by: ian-hancock                # from this Mac's git identity, never the request
 *   at: 2026-11-21T10:04:00Z
 *   client_safe: false
 *   email_subject: "Budget for December"         # email only, from here down
 *   email_from: "Alex Smith <alex@example.com>"
 *   email_people:
 *     - "Simon Jones <simon@example.com>"          # to and cc as shown; never bcc
 *   email_sent_at: 2026-11-20T16:30:00Z
 *   email_thread_id: "18c2f..."                  # "Open in Gmail" works only for the inbox owner
 *   email_message_id: "<abc@mail.example.com>"   # de-duplicates two inboxes linking one thread
 *   email_inbox_owner: ian-hancock
 *
 * Body: the summary. An `email` entry is written only on the inbox owner's approval of the whole entry
 * (decision 30); the draft is never a brain file and the email's own text is never saved.
 */
export interface ProjectUpdate {
  v: 1;
  kind: 'note' | 'call' | 'chat' | 'status' | 'owner' | 'email' | 'digest' | 'contract';
  by: string;
  at: string;
  clientSafe: boolean;
  summary: string;
  emailSubject?: string;
  emailFrom?: string;
  emailPeople?: string[];
  emailSentAt?: string;
  emailThreadId?: string;
  emailMessageId?: string;
  emailInboxOwner?: string;
}

// ─── Release 3 (reserved, NOT BUILT): retainers (decisions 32–35) ──────────────────────────────────

/**
 * `<project folder>/retainer.md`, flat frontmatter (snake_case on disk), beside `project.md` so term
 * edits and card edits never clash. Hours a month default to the card's `budget_hours` (decision 2);
 * a fee-tier table, when present, sets each month's budget instead. The one home for the numbers;
 * `context/business.md` keeps the story.
 * Body: `## Objectives`, optional `## Fee tiers` table, `## KPIs` table with one row per `Kpi`:
 *   | id | name | unit | target | better | source | client safe |
 */
export interface RetainerTerms {
  v: 1;
  /** Brain path of the signed PDF in `clients/<client>/contracts/`. */
  contractFile: string | null;
  feeMonthly: number | null;
  currency: 'GBP';
  hourlyRate: number | null;
  start: string | null;
  initialEnd: string | null;
  rollingAfter: boolean | null;
  /** As the contract words it, e.g. "3 months". */
  noticeText: string | null;
  /** Null means not recorded; the Overview warns. */
  noticeDays: number | null;
  reviewDate: string | null;
}

export interface Kpi {
  /** Stable slug: month rows refer to it. */
  id: string;
  name: string;
  unit: 'count' | 'gbp' | 'percent' | 'ratio' | 'position' | string;
  target: number | null;
  better: 'higher' | 'lower';
  source: 'google-ads' | 'ga4' | 'search-console' | 'semrush' | 'manual' | string;
  clientSafe: boolean;
}

/**
 * `<project folder>/months/<YYYY-MM>.md`, corrections `<YYYY-MM>.r2.md`, `.r3`… (readers take the
 * highest). Written once, create-only, on the Account Owner's approval (overseer B1); no action edits
 * or deletes it. Drafts live only in the app's data folder on the drafter's Mac. Flat frontmatter:
 *
 *   v: 1
 *   month: 2026-11
 *   revision: 1
 *   approved_by: steve-blassberg   # from this Mac's git identity; must equal the card's owner
 *   approved_at: 2026-12-03T09:12:00Z
 *   hours_budget: 15
 *   hours_used: 13.5               # total only, never per person
 *   hours_source: typed            # tracket | cortex | typed
 *   health: green
 *
 * Body: `## KPIs` table, each row a snapshot so later edits to retainer.md never change it:
 *   | id | name | unit | better | target | value |
 * then `## Work done`, `## Internal notes`, `## Client summary`, `## Next month`.
 */
export interface RetainerMonth {
  v: 1;
  month: string;
  revision: number;
  approvedBy: string;
  approvedAt: string;
  hoursBudget: number | null;
  hoursUsed: number | null;
  hoursSource: 'tracket' | 'cortex' | 'typed' | null;
  health: Light | null;
  kpis: {
    id: string;
    name: string;
    unit: string;
    better: 'higher' | 'lower';
    target: number | null;
    value: number | null;
  }[];
}
