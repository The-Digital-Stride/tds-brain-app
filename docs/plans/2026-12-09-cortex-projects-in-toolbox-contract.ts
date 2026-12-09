/**
 * Contract for "Cortex projects in Toolbox" (plan docs/plans/2026-12-09-cortex-projects-in-toolbox.md), as agreed
 * at the overseer's pre-review. Types only. Parts 2 and 3 are also in shared/time-contract.ts, which the code
 * imports; part 1 is mirrored in Toolbox. Change it only through the plan.
 */
import type { ProjectKey } from '../../shared/projects-contract.ts';
import type { ToolboxCall, WireWorkItem, WorkItemsAnswer } from '../../shared/time-contract.ts';

// ─── 1. Toolbox wire: POST /api/time/cortex-projects ────────────────────────────────────────────────────
// Token only (Authorization: Bearer tds_time_…): a session is refused. The caller must pass canUseTimeTool;
// one restricted from the Time admin page gets 403 { error: 'forbidden', message }, never 404, so Cortex
// doesn't read it as "this Toolbox has no such route". Per-person limit: the time-writes bucket. Body at most
// 4 KB, JSON, these keys only. Create only: there is no link and no unlink.

/** client/project, the same rule as Toolbox's CORTEX_KEY in lib/time/work-item-input.ts. */
export type CortexKey = string;

export interface WireCortexProjectRequest {
  cortexKey: CortexKey;
  /** The project's title, 1 to 200 characters, no control characters. */
  name: string;
  /** `internal` for the agency's own projects (not billable by default), else `project`. */
  kind: 'project' | 'internal';
  /** The client's name as the brain has it. Used only when exactly one active Toolbox client has that name (any case). */
  clientName?: string | null;
}

/**
 * 200. Safe to repeat: when an open item already has the key, that item comes back with `created: false`
 * (its name, kind and client are left as they are). `item.clientName` is null when no client matched.
 */
export interface WireCortexProjectAnswer {
  item: WireWorkItem;
  created: boolean;
}

/**
 * Other answers:
 * 400 { error: 'invalid', problems: [{ path, message }] }  malformed body, or a key it doesn't allow
 * 403 { error: 'forbidden', message }                       not allowed (role, scope or the Time page restriction)
 * 404 { error: 'Not found' }                                the time tool is off (or an older Toolbox: no route)
 * 409 { error: 'refused', message }                         the item that has this key is closed or merged
 * 401 / 413 / 429                                           as every other time route
 */

/** Toolbox model additions (optional, no index): who set an item's Cortex key, and when. */
export interface TimeWorkItemCortexAudit {
  cortexKeySetBy?: string | null;
  cortexKeySetAt?: string | null;
}

// ─── 2. Cortex server ────────────────────────────────────────────────────────────────────────────────────

/** What ToolboxClient.cortexProject answers: a 409 refusal comes back in band, like a DayResult. */
export type CortexProjectResult =
  | { ok: true; item: WireWorkItem; created: boolean }
  | { ok: false; message: string };

export interface ToolboxClientAdditions {
  /** POST /api/time/cortex-projects. A 404 is `off`; a 403 is `forbidden`. */
  cortexProject(req: WireCortexProjectRequest): Promise<ToolboxCall<CortexProjectResult>>;
}

/** `POST /api/time/project-item` (Cortex's own route; owners and scouts, like every time route). */
export interface ProjectItemRequest {
  project: ProjectKey;
}

export interface ProjectItemAnswer {
  /** The project's work item in Toolbox. */
  workItemId: string;
  /** The list, fetched again after the change. */
  workItems: WorkItemsAnswer;
  /** One or two plain sentences to show, e.g. "Added Website rebuild to Toolbox." */
  message: string;
}

/**
 * TimeService addition. Throws TimeServiceError `bad-request` with a plain message when the project is unknown,
 * personal or restricted (failing closed), when Toolbox refuses (its message), when this Toolbox has no such
 * route (`off`), when the account isn't allowed (`forbidden`), or when Toolbox can't be reached. The name, kind
 * and client name are worked out by the server from the brain (deps.projectTitle, deps.clientNames,
 * INTERNAL_CLIENT): the browser sends only the project key.
 */
export interface TimeServiceAdditions {
  projectItem(req: ProjectItemRequest): Promise<ProjectItemAnswer>;
}

// ─── 3. What the screen gets ─────────────────────────────────────────────────────────────────────────────

/** Added to DayEntryView. */
export interface DayEntryViewAdditions {
  /** The entry's Cortex project (from its place), or null. Null for a personal project. */
  project: ProjectKey | null;
  /**
   * "Add to Toolbox" is offered: the entry has a project that is not personal or restricted (failing closed),
   * the entry has no work item, no listed work item carries the project's key, this Mac remembers no work item
   * for it, and Toolbox is connected.
   */
  projectAddable: boolean;
}

/**
 * Entries made by the timer and by Log time keep their place (client and project), as chat entries do
 * (DraftEntry.place, already in the draft file). addEntry takes it as a fifth argument, default null.
 */
export type AddEntryPlace = { client: string | null; project: ProjectKey | null } | null;
