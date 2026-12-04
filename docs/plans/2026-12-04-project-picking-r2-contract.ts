/**
 * Release 2 contract: project picking (plan docs/plans/2026-12-04-project-picking-r2.md).
 * Builders build against these shapes; the real declarations go where the comment says.
 */
import type { ProjectKey } from '../../shared/projects-contract.ts';

// ---- Urgent flag (Builder A) → shared/contract.ts ------------------------------------------------------------------

/** Added to TodoItem: frontmatter `urgent: true` (exact, case-insensitive "true"); otherwise false. Absent from older servers = false. */
export interface TodoUrgentField {
  urgent?: boolean;
}
/** Added to TodoList: the script reports feature 'urgent' (tdsapp-todo 0.8+). Absent = false. */
export interface TodoListUrgentField {
  canUrgent?: boolean;
}
/** New TodoAction member. Sets (`urgent: true` line) or removes the line, and appends one `## Updates` entry ("marked it urgent" / "removed the urgent mark") via writeLogged. `add` also takes `urgent?: true` (only with canUrgent). */
export interface TodoUrgentAction {
  kind: 'urgent';
  id: string;
  urgent: boolean;
  expect?: string;
  scope?: 'tds' | 'personal';
}

// ---- Working on (Builder B) → client/src/state/working-on.ts --------------------------------------------------------

/** Working on: '' client = off. client is a library scope id ("client:acme", "personal") as today; project '' = client alone. */
export interface WorkingOn {
  client: string;
  project: ProjectKey | '';
}

/** Why a task row shows under Working on. 'urgent-outside' = shown only because it is urgent. */
export type WorkingOnFit = 'all' | 'in' | 'urgent-outside' | 'out';

/** Pure: does an open task pass Working on? Done tasks never get 'urgent-outside'. */
export type TaskFit = (
  task: { client: string | null; project: string | null; urgent?: boolean; done?: boolean },
  on: WorkingOn,
  cards: readonly { key: string; client?: string | null; space?: string }[] | undefined,
) => WorkingOnFit;

/** The chip's words: "All work", "Acme", "Acme · Site rebuild" (chatPlaceWords rules). */
export type WorkingOnLabel = (on: WorkingOn) => string;

// ---- One chat picker (Builder D) → client/src/state/chat-project.ts -------------------------------------------------

/**
 * The single "Chat for" value: AUTO ('@auto'), NONE ('@none'), `client:<slug>` (client, no project) or
 * `project:<key>` (a project; its client follows from the card, NONE for personal).
 */
export type ChatPlaceValue = '@auto' | '@none' | `client:${string}` | `project:${string}`;

// ---- DOM ids fixed by the contract --------------------------------------------------------------------------------
/** The chip's button: id="working-on" (tour step anchors here). The chat picker keeps id="client-select". */
export const WORKING_ON_ID = 'working-on';
