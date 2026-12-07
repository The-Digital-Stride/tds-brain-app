import { lazy, Suspense, useEffect, useId, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  type AskedTodo,
  ATTENTION_LABEL,
  attentionFor,
  type DoneTodo,
  type TeamTodo,
  type TodoAction,
  type TodoItem,
  type TodoList,
} from '../../../shared/contract.ts';
import {
  type ChangeSubject,
  entryKey,
  type TodoLookedMark,
  todoChange,
} from '../../../shared/todo-changes.ts';
import { discardUpload, uploadFile } from '../api.ts';
import { dueInWords, isOverdue, todayIso } from '../format.ts';
import { chatForTodo } from '../state/attention.ts';
import { projectPageRequest } from '../state/client-choice.ts';
import { useShowAll } from '../state/place-fit.ts';
import { labelForKey, todoPlaceParts, todoProjectChip, useProjects } from '../state/projects.ts';
import { useTeamTodo } from '../state/team-todo.ts';
import { changedTodos } from '../state/todo-changed.ts';
import { doneStore, filterDone, groupDone, searchDone, useDoneTodos } from '../state/todo-done.ts';
import { splitFavouriteTodos } from '../state/todo-favourites.ts';
import {
  EMPTY_FILTER,
  filterActive,
  filterAsked,
  filterTodos,
  isUrgent,
  narrowToWorkingOn,
  todoFit,
} from '../state/todo-filter.ts';
import { groupTodos } from '../state/todo-groups.ts';
import { newToYou } from '../state/todo-new.ts';
import {
  applyStagedFiles,
  NO_STAGED,
  type StagedOutcome,
  type StagedTodoFiles,
  stagedCount,
} from '../state/todo-staged-files.ts';
import { useWorkingOn, WORKING_ON_OFF, workOnClient } from '../state/working-on.ts';
import { type ChangeTodosResult, type HeldTodo, useStore } from '../store.tsx';
import { AskedList, askedOrder } from './AskedList.tsx';
import type { TodoFilter, TodoPanelState } from './contract.ts';
import { DoneList, type DoneState, doneOrder } from './DoneList.tsx';
import { Fold } from './Fold.tsx';
import { Icon } from './Icon.tsx';
import { ProjectChip } from './ProjectChip.tsx';
import { SearchSelect } from './SearchSelect.tsx';
import { Seg } from './Seg.tsx';
import { useShell } from './ShellProvider.tsx';
import { NO_FAVOURITES, StarButton, useStarFocus } from './StarButton.tsx';
import { StateNote } from './StateNote.tsx';
import { TodoChatButton } from './TodoChatButton.tsx';
import {
  buildEditActions,
  detailsText,
  type EditDraft,
  todoProjectValue,
  useTypedDrafts,
} from './TodoForms.tsx';
import type { TodoPanelProps } from './TodoPanel.tsx';
import { todoOpener } from './todo-opener.ts';
import { pressedByKeyboard, UNDO_MS, UndoLine } from './UndoLine.tsx';
import { UrgentBadge } from './UrgentBadge.tsx';
import { WorkingOnLine } from './WorkingOnLine.tsx';
import { cap, changeLine, firstName, handoverMeta, updateWhen } from './words.ts';

// The panel, its editor and the converter load as one chunk the first time a to-do is opened (plan decision 19).
const TodoPanel = lazy(() => import('./TodoPanel.tsx'));

type Tab = 'mine' | 'open' | 'asked' | 'done';

/** A stable empty client list, so Working on's label isn't worked out again on every render. */
const NO_CLIENTS: readonly { slug: string; name: string }[] = [];

/**
 * Which sections the person opened or closed (Collapse all / Open all included), kept while the drawer closes and
 * opens again. A new Working on, or a global-search reveal, starts them over: then only Urgent and Today are open
 * (Ian, 2026-12-04). Choices are kept per tab, and apart while a search or filter is on.
 */
let keptFolds: { key: string; byScope: Record<string, Record<string, boolean>>; said?: string } = {
  key: '',
  byScope: {},
};

/** For tests: forget every kept section choice, as a reload does. */
export function resetTodoFolds(): void {
  keptFolds = { key: '', byScope: {} };
}

/** Opens sections of Mine, with or without a filter on ("Show" on the news line). */
function openMineFolds(ids: string[]): void {
  const byScope = { ...keptFolds.byScope };
  for (const scope of ['mine-true', 'mine-false']) {
    const next = { ...(byScope[scope] ?? {}) };
    for (const id of ids) next[id] = true;
    byScope[scope] = next;
  }
  keptFolds = { ...keptFolds, byScope, said: '' };
}

/** What a row needs to open the panel: set by the drawer for every to-do (reading needs no permission). */
interface RowControls {
  /** May edit (changes are on). The title opens the task in the panel either way; Edit is in the panel. */
  canEdit: boolean;
  /** Changes are on and the list knows the Urgent flag (TodoList.canUrgent): the row has an Urgent button. */
  canUrgent: boolean;
  /** Marks the task urgent, or takes the mark off, at once. */
  onUrgent: (todo: TodoItem) => void;
  /**
   * The task open in the editor, if any: its Urgent button waits (the form has its own Urgent box, and a change
   * from the row would put the form's version out of date, so its Save would be refused once).
   */
  editingKey: string | null;
  /** The keys of the open panel, to mark its row. */
  openKey: string | null;
  busy: boolean;
  open: (todo: TodoItem, mode: 'read' | 'edit') => void;
  /** The revealed task that sits outside Working on: its row points at the note that says so. */
  noteKey?: string | null;
  /** Whether the person may do anything but read (change or tick off); with `canUrgent`, shows the Urgent button. */
  actionable: boolean;
}

type DraftFields = EditDraft['base'];

/** What the steps of a save that went through wrote, as draft fields (the title as sent, trimmed). */
function landedBy(steps: TodoAction[]): Partial<DraftFields> {
  const out: Partial<DraftFields> = {};
  for (const a of steps) {
    if (a.kind === 'edit') {
      out.title = a.title;
      if (a.details !== undefined) out.details = a.details;
    } else if (a.kind === 'due') out.due = a.due ?? '';
    else if (a.kind === 'move') out.scope = a.to;
  }
  return out;
}

/**
 * Moves a draft onto the version now in the brain: fields the person didn't touch take the fresh value,
 * fields they edited stay as typed. Functional, so text typed while a save was in flight survives. `landed`:
 * what the steps that did go through wrote. A field still as it was sent is saved, so it takes the fresh value
 * too: the script may have added to it (a title change adds "## Title history" to the details), and keeping
 * the typed text would drop that on the next Save. Exported for its test.
 */
export function rebase(
  d: EditDraft,
  fresh: TodoItem,
  conflict: boolean,
  canAttach: boolean,
  landed: Partial<DraftFields> = {},
  canUpdate = false,
): EditDraft {
  const now = {
    title: fresh.title,
    details: detailsText(fresh, canAttach, canUpdate),
    due: fresh.due ?? '',
    assignee: fresh.assignee ?? '',
    scope: fresh.scope,
  };
  const sent = <K extends keyof typeof now>(k: K) =>
    landed[k] !== undefined && (k === 'title' ? d.title.trim() : d[k]) === landed[k];
  const keep = <K extends keyof typeof now>(k: K) => (d[k] === d.base[k] || sent(k) ? now[k] : d[k]);
  return {
    title: keep('title'),
    details: keep('details'),
    due: keep('due'),
    assignee: keep('assignee'),
    scope: keep('scope'),
    // A note typed for the person it is passed to stays as typed.
    ...(d.note !== undefined ? { note: d.note } : {}),
    // A ticked or cleared Urgent box stays while it still differs from the task as it is now.
    ...(d.urgent !== undefined && d.urgent !== isUrgent(fresh) ? { urgent: d.urgent } : {}),
    // A project or stage picked and not yet saved stays too, unless the task already has it (a file added
    // while editing must not undo it).
    ...(d.project !== undefined && d.project !== todoProjectValue(fresh) ? { project: d.project } : {}),
    ...(d.stage !== undefined && d.stage !== (fresh.stage ?? '') ? { stage: d.stage } : {}),
    version: fresh.version,
    base: now,
    ...(conflict ? { theirs: now } : {}),
  };
}

const UNDO_VERB: Record<HeldTodo['kind'], string> = {
  tick: 'marking as done',
  delete: 'deleting',
  assignee: 'passing on',
};

/** "2 files and 1 link": what the Add form held, only the parts that exist. */
function stagedWords(s: StagedTodoFiles): string {
  const files = s.picks.length + s.uploads.length;
  return [
    files > 0 ? `${files} ${files === 1 ? 'file' : 'files'}` : '',
    s.links.length > 0 ? `${s.links.length} ${s.links.length === 1 ? 'link' : 'links'}` : '',
  ]
    .filter(Boolean)
    .join(' and ');
}

/** "Marked as done" → "marked as done": the label follows the title in the Undo line's sentence. */
const NO_LOOKED: Readonly<Record<string, TodoLookedMark>> = {};

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * A to-do whose tick, delete or pass-on is waiting out its undo time: the shared Undo line in its place. Nothing
 * is in the brain yet. `focus` only after a keyboard press (plan 2026-11-22-ux-consistency, R1).
 */
function HeldRow({
  held,
  focus,
  onUndo,
  onPause,
  onResume,
}: {
  held: HeldTodo;
  focus: boolean;
  onUndo: () => void;
  onPause: () => void;
  onResume: () => void;
}) {
  return (
    <UndoLine
      as="row"
      text={`"${held.title}" ${lowerFirst(held.label)}.`}
      undoLabel={`Undo ${held.action?.kind === 'assignee' && held.action.back ? 'handing back' : UNDO_VERB[held.kind]} "${held.title}"`}
      sending={held.sending === true}
      focusOnMount={focus}
      onUndo={onUndo}
      onPause={onPause}
      onResume={onResume}
    />
  );
}

function TodoRow({
  todo,
  controls,
  fresh,
  update,
  updateSeen,
  showScope,
  onOpened,
  favourite,
  onStar,
  onProject,
  showPlace = true,
  outside = null,
}: {
  todo: TodoItem;
  controls: RowControls;
  /** Opens the project's page; absent while Working on holds a project the row is in, so nothing names it. */
  onProject?: (key: string) => void;
  /** False while Working on holds a project the row is in: the chip in the top bar already says it. */
  showPlace?: boolean;
  /** Shown only because it is urgent: the Working on label it is outside of (said to screen readers). */
  outside?: string | null;
  /** In "New to you": a dot, and opening it marks it seen. */
  fresh: boolean;
  /** In "Updated" (or starred and updated): the same dot, and a line saying the newest change. */
  update?: { text: string; at: string; more: number };
  /** Opened this visit and nothing newer since: the row stays in Updated, without the dot (the rail agrees). */
  updateSeen?: boolean;
  /** The scope filter is All: a personal row says so. */
  showScope: boolean;
  /** The row was opened (chat or editor): "New to you" marks it seen. */
  onOpened: (todo: TodoItem) => void;
  /** Starred: it sits in Favourites, at the top. */
  favourite: boolean;
  onStar: (todo: TodoItem, button: HTMLElement) => void;
}) {
  const { boot, sessions, activeChat, view } = useStore();
  // The chat button is named by its action and title; "New to you" and the details line describe it, so a keyboard or
  // screen-reader user who lands on it hears them too.
  const newId = useId();
  const metaId = useId();
  const whereId = useId();
  const urgentId = useId();
  const urgent = isUrgent(todo);
  const { list: projectList } = useProjects();
  const chat = sessions ? chatForTodo(todo.key, sessions.live) : null;
  const attention = chat ? attentionFor(chat.state) : null;
  const current =
    chat !== null && view === 'chat' && activeChat.kind === 'live' && activeChat.sessionId === chat.id;
  const due = todo.due ? dueInWords(todo.due) : '';
  const overdue = todo.due ? isOverdue(todo.due) : false;

  const parts: { text: string; late?: boolean; icon?: 'lock'; dot?: string }[] = [];
  if (due) parts.push({ text: cap(due), late: overdue });
  const from = handoverMeta(todo, boot?.identity.slug ?? '');
  if (from) parts.push({ text: cap(from) });
  if (showScope && todo.scope === 'personal') parts.push({ text: 'Personal', icon: 'lock' });
  if (chat)
    parts.push({
      text: cap(`open chat${attention ? `, ${ATTENTION_LABEL[attention].toLowerCase()}` : ''}`),
      ...(attention ? { dot: attention } : {}),
    });
  // A known project is a chip that opens its page; anything else stays text. Either way it sits on the bottom line.
  const chip = onProject ? todoProjectChip(todo, projectList?.projects, boot?.clients ?? []) : null;
  const whereText =
    !chip && showPlace ? todoPlaceParts(todo, projectList?.projects, boot?.clients ?? []).join(' · ') : '';
  const hasWhere = Boolean(chip) || whereText !== '';
  const marked = fresh || (update !== undefined && !updateSeen);
  const when = update ? updateWhen(update.at) : '';
  const describedBy = [
    marked ? newId : '',
    urgent ? urgentId : '',
    parts.length > 0 ? metaId : '',
    hasWhere ? whereId : '',
  ]
    .filter(Boolean)
    .join(' ');

  const titleDescribedBy = [
    marked ? newId : '',
    urgent ? urgentId : '',
    controls.noteKey === todo.key ? 'todo-outside-note' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <li
      className="todo"
      data-editable={controls.actionable ? 'true' : undefined}
      data-panel-open={controls.openKey === todo.key ? 'true' : undefined}
      data-attention={attention ?? undefined}
      aria-current={current ? 'true' : undefined}
    >
      {/* The row itself is not a button (Ian, 2026-11-14): only the chat button starts or opens the chat. The title
          has the row's whole width; its details and buttons share the line below (Ian, 2026-11-14). */}
      <div className="todo-main">
        {marked ? <span className="dot todo-new" data-new="true" aria-hidden="true" /> : null}
        <span className="line-text">
          {marked ? (
            <span className="visually-hidden" id={newId}>
              {fresh ? 'New to you.' : 'Updated.'}
            </span>
          ) : null}
          {/* The title opens the to-do in the panel, for everyone: reading needs no permission. */}
          <button
            type="button"
            className="line-title todo-open"
            data-panel-for={todo.key}
            aria-haspopup="dialog"
            aria-describedby={titleDescribedBy || undefined}
            onClick={() => {
              onOpened(todo);
              controls.open(todo, 'read');
            }}
          >
            <span className="todo-title-text">{todo.title}</span>
          </button>
        </span>
      </div>
      {update ? (
        <p className="line-meta todo-changed">
          {update.text}
          {when ? ` · ${when}` : ''}
          {update.more > 0 ? ` and ${update.more} more` : ''}
        </p>
      ) : null}
      <div className="todo-foot">
        {urgent ? <UrgentBadge id={urgentId} outside={outside} /> : null}
        {parts.length > 0 ? (
          <span className="line-meta todo-meta" id={metaId}>
            {parts.map((part, i) => (
              <span key={part.text} className="todo-meta-item">
                {i > 0 ? <span className="todo-sep"> · </span> : null}
                {part.dot ? <span className="dot" data-attention={part.dot} aria-hidden="true" /> : null}
                {part.icon ? (
                  <span className="todo-lock">
                    <Icon name={part.icon} size={12} />
                  </span>
                ) : null}
                <span className={part.late ? 'late' : undefined}>{part.text}</span>
              </span>
            ))}
          </span>
        ) : null}
        <div className="todo-end">
          {hasWhere ? (
            <span className="todo-where" id={whereId}>
              {chip && onProject ? (
                <ProjectChip label={chip.label} short={chip.short} onPick={() => onProject(chip.key)} />
              ) : (
                <span className="line-meta todo-where-text">{whereText}</span>
              )}
            </span>
          ) : null}
          <div className="todo-btns">
            {/* The star changes no to-do (it lives in the app's own settings), so it shows whether or not changes are on. */}
            <StarButton
              id={todo.key}
              title={todo.title}
              on={favourite}
              onPress={(_, button) => onStar(todo, button)}
            />
            {/* Urgent, on or off at once (Ian, 2026-12-07: it took the row's Edit button's place; Edit is in the
                panel's header band). The label stays the same and `aria-pressed` says whether it is on, as Pin's. */}
            {controls.actionable && controls.canUrgent ? (
              <button
                type="button"
                className="icon-btn todo-flag"
                data-urgent-for={todo.key}
                aria-pressed={urgent}
                aria-label={`Urgent: ${todo.title}`}
                data-tip={
                  controls.editingKey === todo.key
                    ? 'Finish editing this task first'
                    : urgent
                      ? 'Remove the urgent mark'
                      : 'Mark as urgent'
                }
                // aria-disabled, not disabled: a disabled button drops focus to the page (Actions rule 12).
                aria-disabled={controls.busy || controls.editingKey === todo.key || undefined}
                onClick={() => {
                  if (controls.busy || controls.editingKey === todo.key) return;
                  controls.onUrgent(todo);
                }}
              >
                <Icon name="flag" size={16} />
              </button>
            ) : null}
            <TodoChatButton todo={todo} onOpened={() => onOpened(todo)} describedBy={describedBy} />
          </div>
        </div>
      </div>
    </li>
  );
}

/** Tells screen readers how many to-dos match, a moment after the person stops typing. Silent unless filtering. */
function ResultsAnnouncer({ filtering, count }: { filtering: boolean; count: number }) {
  const text = filtering
    ? count === 0
      ? 'No tasks match'
      : `${count} ${count === 1 ? 'task matches' : 'tasks match'}`
    : '';
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (text === '') return setSaid('');
    const t = setTimeout(() => setSaid(text), 500);
    return () => clearTimeout(t);
  }, [text]);
  return (
    <p className="visually-hidden" role="status">
      {said}
    </p>
  );
}

/** How long the panel waits for a to-do it was opened on to reach the drawer's lists before it closes. */
export const PANEL_WAIT_MS = 4000;

/** What `PanelHost` adds to the panel's own props: where it is open and what the drawer holds for it. */
type HostProps = Omit<
  TodoPanelProps,
  'todo' | 'asked' | 'done' | 'teamTodo' | 'mode' | 'dirtyAsk' | 'order'
> & {
  panel: TodoPanelState;
  todo: TodoItem | null;
  asked: AskedTodo | null;
  done: DoneTodo | null;
  /** The finished to-dos are still on their way (not loaded, no failure yet): a `done:` key waits for them. */
  doneLoading: boolean;
  /** A teammate's open to-do, loaded for a `team:` key. */
  teamTodo: TeamTodo | null;
  /** Its load is still on its way (no answer or failure yet): a `team:` key waits for it. */
  teamLoading: boolean;
  order: string[];
};

/**
 * Mounts the to-do panel beside the dock (`#todo-panel-slot` in App.tsx: the dock clips what is inside it) and
 * keeps the shell's list of what previous and next walk through. The controller (drafts, saves, holds) stays
 * in the drawer, which is why the panel is rendered from here and not from App.
 */
function PanelHost({
  panel,
  todo,
  asked,
  done,
  doneLoading,
  teamTodo,
  teamLoading,
  order,
  ...rest
}: HostProps) {
  const { dispatch } = useShell();
  const orderKey = order.join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `orderKey` stands for `order`.
  useEffect(() => {
    dispatch({ type: 'set-todo-order', order });
  }, [orderKey, dispatch]);
  // A to-do that has gone since it was opened (passed on, done by someone else) closes the panel; one that
  // has not shown up in the list yet (just added) is waited for, but only for PANEL_WAIT_MS: a key that never
  // shows up (a teammate's to-do, one already done) would otherwise leave an empty panel over a locked sheet.
  const seen = useRef<string | null>(null);
  // A teammate's to-do that has been passed to this person since it opened is theirs now: show it as their own.
  const passedToMe =
    panel.key?.startsWith('team:') === true && teamTodo !== null && teamTodo.assignee === rest.me;
  useEffect(() => {
    if (passedToMe && teamTodo) dispatch({ type: 'open-todo', key: teamTodo.id, mode: 'read', force: true });
  }, [passedToMe, teamTodo, dispatch]);
  useEffect(() => {
    if (panel.key === null) return;
    if (todo || asked || done || teamTodo) {
      seen.current = panel.key;
      return;
    }
    // A finished to-do is found in the shared done store: while that is still loading there is nothing to
    // give up on yet (it can be big, and may be slow).
    if (panel.key.startsWith('done:') && doneLoading) return;
    // A teammate's to-do loads on its own: wait for it however long it takes, and close the moment it is
    // known to be missing (finished or moved) or can't be read.
    if (panel.key.startsWith('team:')) {
      if (!teamLoading) dispatch({ type: 'close-todo', force: true });
      return;
    }
    if (seen.current === panel.key) {
      dispatch({ type: 'close-todo', force: true });
      return;
    }
    const giveUp = setTimeout(() => dispatch({ type: 'close-todo', force: true }), PANEL_WAIT_MS);
    return () => clearTimeout(giveUp);
  }, [panel.key, todo, asked, done, doneLoading, teamTodo, teamLoading, dispatch]);
  if (panel.mode !== 'add' && !todo && !asked && !done && !teamTodo) return null;
  const node = (
    <Suspense fallback={null}>
      <TodoPanel todo={todo} asked={asked} done={done} teamTodo={teamTodo} mode={panel.mode} {...rest} />
    </Suspense>
  );
  const slot = typeof document === 'undefined' ? null : document.getElementById('todo-panel-slot');
  return slot ? createPortal(node, slot) : node;
}

export function TodosDrawer() {
  // The header's actions slot (App's dock), where Collapse all / Open all sections is portalled.
  const [foldSlot, setFoldSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setFoldSlot(document.getElementById('todo-dock-actions')), []);
  const {
    todos,
    boot,
    changeTodos,
    openSettings,
    view,
    heldTodos,
    failedHeld,
    holdTodo,
    undoHeld,
    pauseHeld,
    resumeHeld,
    markTodosSeen,
    markTodosLooked,
    asked,
    askedState,
    reloadAsked,
    reveal,
    clearReveal,
    doneReveal,
    clearDoneReveal,
    toggleFavouriteTodo,
    openView,
    uploadTodoFile,
  } = useStore();
  const { list: projectCards, refresh: refreshProjects } = useProjects();
  // Working on is the drawer's one project filter (a client alone narrows to that client). Its "Clear" is the chip's.
  const w = useWorkingOn(boot?.clients ?? NO_CLIENTS);
  const [showAllTasks, setShowAllTasks] = useShowAll('todos');
  const workingKey = `${w.on.client}|${w.on.project}`;
  const favs = boot?.prefs.favouriteTodos ?? NO_FAVOURITES;
  // The held to-do whose Undo takes focus: only after a keyboard press. After a pointer press focus goes to the
  // neighbouring row's title (`afterHold`), so nothing holds the clock and the change is sent on time.
  const [focusUndo, setFocusUndo] = useState<string | null>(null);
  const afterHold = useRef<{ id: string; next: string | null } | null>(null);
  // The to-do the status line's "You can undo this" is about, so it can be cleared once that's sent.
  const [undoMessageFor, setUndoMessageFor] = useState<string | null>(null);
  const [tab, setTabState] = useState<Tab>('mine');
  // To-dos opened this visit: they stay in "New to you" (without the dot) until the tab changes, so a row
  // doesn't jump away under the person's hands.
  const [visitSeen, setVisitSeen] = useState<ReadonlySet<string>>(new Set());
  // The same for "Updated": a task opened this visit keeps the marker it had when it was opened, so its row stays
  // where it is (and keeps its line) until the tab changes. An undefined marker means it had never been looked at.
  const [visitLooked, setVisitLooked] = useState<ReadonlyMap<string, TodoLookedMark | undefined>>(new Map());
  // The marker the open panel's task had when the panel opened: what its "New" tags are worked out from.
  const [panelMark, setPanelMark] = useState<{ id: string; mark: TodoLookedMark | undefined } | null>(null);
  // A to-do the global search sent us to: its group is held open and it opens in the panel.
  // `n` counts requests, so asking again remounts the groups (a group closed by hand opens again).
  const [revealed, setRevealed] = useState<{ key: string; n: number } | null>(null);
  // A reveal lasts only while it is useful: the drawer closing, the revealed task's panel closing or Working on
  // changing ends it (the drawer stays mounted while closed, so nothing else would).
  const revealedPanelSeen = useRef(false);
  const setTab = (t: Tab) => {
    setVisitSeen(new Set());
    setVisitLooked(new Map());
    setRevealed(null);
    setTabState(t);
  };
  // Redraws after a section is opened or closed (the choices live in `keptFolds`, outside the drawer).
  const [, redrawFolds] = useReducer((n: number) => n + 1, 0);
  // "Show" on the news line: the sections that hold the news open, then the first of those rows takes the
  // keyboard. `n` counts presses, so a second press does it again.
  const [jump, setJump] = useState<{ key: string; folds: string[]; n: number } | null>(null);
  const [askedShow, setAskedShow] = useState(0);
  const jumpTo = useRef<string | null>(null);
  useEffect(() => {
    if (!jump) return;
    if (jump.folds.length > 0) {
      openMineFolds(jump.folds);
      redrawFolds();
    }
    // The sections open on the next draw, so the row is found by the effect below, once it is on screen. If it
    // never comes (the list changed under the press), the wish is dropped rather than moving the keyboard later.
    jumpTo.current = jump.key;
    const drop = setTimeout(() => {
      jumpTo.current = null;
    }, 1000);
    return () => clearTimeout(drop);
  }, [jump]);
  // After every draw while a Show is waiting: the row takes the keyboard as soon as its section is open. (A frame
  // callback ran before the redraw in a real browser, so the row was still hidden and nothing moved.)
  useEffect(() => {
    const key = jumpTo.current;
    if (!key) return;
    const row = scrollRef.current?.querySelector<HTMLElement>(`[data-panel-for="${CSS.escape(key)}"]`);
    if (!row || row.closest('[hidden]')) return;
    jumpTo.current = null;
    row.scrollIntoView?.({ block: 'center' });
    row.focus({ preventScroll: true });
  });
  const { state: shell, dispatch: shellDispatch, modes } = useShell();
  const panel = shell.todoPanel ?? null;
  // Where the panel is now, and how often it has moved, for work that finishes later (files going up): that
  // work must not act on a panel the person has since left.
  const panelNow = useRef<{ mode: string; key: string | null; moves: number }>({
    mode: '',
    key: null,
    moves: 0,
  });
  const atMode = panel?.mode ?? '';
  const atKey = panel?.key ?? null;
  // An Add form opened from a page (a project) is a new form, though the mode and key stay the same.
  const atStart = panel?.start ? `${panel.start.personal ? 'personal' : 'tds'}:${panel.start.project}` : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: atStart is only here to count a new Add form as a move.
  useEffect(() => {
    panelNow.current = { mode: atMode, key: atKey, moves: panelNow.current.moves + 1 };
  }, [atMode, atKey, atStart]);
  const drawerOpen = shell.drawer === 'todos';
  useEffect(() => {
    if (!revealed) {
      revealedPanelSeen.current = false;
      return;
    }
    if (!drawerOpen) setRevealed(null);
    else if (panel?.key === revealed.key) revealedPanelSeen.current = true;
    else if (revealedPanelSeen.current) setRevealed(null);
  }, [revealed, drawerOpen, panel?.key]);
  const lastPicked = useRef(workingKey);
  useEffect(() => {
    if (lastPicked.current === workingKey) return;
    lastPicked.current = workingKey;
    setRevealed(null);
  }, [workingKey]);
  // The finished to-dos are one shared store: the Done tab or a `done:` panel key starts the first load.
  const panelIsDone = panel?.key?.startsWith('done:') === true;
  const doneSnap = useDoneTodos(tab === 'done' || panelIsDone);
  // A teammate's open to-do (`team:` key, from a project page) loads on its own, by key.
  const panelTeamKey = panel?.key?.startsWith('team:') === true ? panel.key : null;
  const teamSnap = useTeamTodo(panelTeamKey);
  const [doneQuery, setDoneQuery] = useState('');
  const searchId = useId();
  const adding = panel?.mode === 'add';
  const [filter, setFilter] = useState<TodoFilter>(EMPTY_FILTER);
  const [draft, setDraft] = useState<EditDraft>({
    title: '',
    details: '',
    due: '',
    assignee: '',
    scope: 'tds',
    version: '',
    base: { title: '', details: '', due: '', assignee: '', scope: 'tds' },
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessageText] = useState('');
  const [isError, setIsError] = useState(false);
  const setMessage = (text: string, error = false) => {
    setUndoMessageFor(null);
    setMessageText(text);
    setIsError(error);
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  const [refocus, setRefocus] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  // Focus follows a to-do whose star moved it (`useStarFocus`).
  const rememberStar = useStarFocus(scrollRef, favs);
  // The same for the Urgent button: the row moves into or out of the Urgent group, so its button is a new one and
  // focus drops to the page. Once the list shows the change, focus goes back to that task's button.
  const urgentFocus = useRef<{ key: string; urgent: boolean } | null>(null);
  useEffect(() => {
    const want = urgentFocus.current;
    if (!want || !todos) return;
    const now = [...todos.mine, ...todos.open].find((t) => t.key === want.key);
    // Not in the list yet: the change is still on its way.
    if (now && isUrgent(now) !== want.urgent) return;
    urgentFocus.current = null;
    // Only when the row's move dropped focus to the page: never from something the person has moved on to.
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const button = Array.from(
      scrollRef.current?.querySelectorAll<HTMLElement>('[data-urgent-for]') ?? [],
    ).find((b) => b.dataset.urgentFor === want.key && !b.closest('[hidden]'));
    (button ?? scrollRef.current)?.focus();
  }, [todos]);

  // The global search chose a to-do (`revealTodo`): show its tab with no filters, hold its group open and
  // open it in the panel. The request is taken at once, so it happens once. It waits for the list to load.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `setMessage` only sets state.
  useEffect(() => {
    if (!reveal || !todos) return;
    const key = reveal.todo.key;
    clearReveal();
    const mineItem = todos.mine.find((t) => t.key === key);
    const inMine = mineItem !== undefined;
    const item = mineItem ?? todos.open.find((t) => t.key === key);
    // A to-do that has gone since it was found has nothing to show.
    if (!item) return;
    setVisitSeen(new Set());
    setTabState(inMine ? 'mine' : 'open');
    setFilter(EMPTY_FILTER);
    // Working on stays as it is: a task outside it is shown anyway, with a note (`withRevealed`).
    setRevealed({ key, n: reveal.n });
    // The to-do opens in the panel, read first; closing it puts the keyboard back on the row.
    setMessage('');
    shellDispatch({ type: 'open-todo', key, mode: 'read' });
  }, [reveal, todos, clearReveal, shellDispatch]);

  // A finished to-do was asked for (`revealDoneTodo`): show the Done tab with no filters or search and open it in
  // the panel. It waits for the shared store's list; a failed load drops the request. One the list doesn't hold
  // yet (ticked since it last loaded, while the drawer was closed) gets one refresh before it is given up.
  const doneRevealRefreshed = useRef<unknown>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `setMessage` only sets state.
  useEffect(() => {
    if (!doneReveal || !todos) return;
    doneStore.ensure();
    if (!doneSnap.list) {
      if (doneSnap.error) clearDoneReveal();
      return;
    }
    const key = doneReveal.key;
    const item = doneSnap.list.items.find((t) => t.key === key);
    if (!item) {
      if (doneSnap.loading) return;
      if (doneRevealRefreshed.current !== doneReveal) {
        doneRevealRefreshed.current = doneReveal;
        void doneStore.refresh();
        return;
      }
      // Still not there after a fresh load: it has gone (deleted, or moved back), so there is nothing to show.
      clearDoneReveal();
      return;
    }
    clearDoneReveal();
    setVisitSeen(new Set());
    setTabState('done');
    setFilter(EMPTY_FILTER);
    setDoneQuery('');
    // Working on stays as it is: the finished task is shown anyway, with a note (`withRevealed`).
    setRevealed({ key: item.key, n: doneReveal.n });
    setMessage('');
    shellDispatch({ type: 'open-todo', key, mode: 'read' });
  }, [doneReveal, todos, doneSnap.list, doneSnap.error, doneSnap.loading, clearDoneReveal, shellDispatch]);

  // After the panel closes, put the keyboard back on the row's title button (or the Add button).
  useEffect(() => {
    if (refocus === null) return;
    // An add form a page opened (a project's Add a to-do) gives the keyboard back to that page's button.
    const opener = todoOpener.current;
    todoOpener.current = null;
    const after = afterHold.current;
    if (after !== null && after.id === refocus) {
      // Held after a pointer press: the neighbouring row's title, else the list (a row in a closed group can't
      // take focus).
      afterHold.current = null;
      const next = after.next
        ? document.querySelector<HTMLElement>(`[data-panel-for="${CSS.escape(after.next)}"]`)
        : null;
      (next && !next.closest('[hidden]') ? next : scrollRef.current)?.focus({ preventScroll: true });
    } else if (refocus === '') {
      const back = opener?.isConnected && opener.closest('[inert]') === null ? opener : null;
      (back ?? addButton.current ?? scrollRef.current)?.focus();
    } else {
      const id = CSS.escape(refocus);
      const row = document.querySelector<HTMLElement>(`[data-panel-for="${id}"]`);
      // The row may have left the list (passed on) or sit in a closed group: fall back to Add, then the list.
      (row ?? addButton.current ?? scrollRef.current)?.focus();
    }
    setRefocus(null);
  }, [refocus]);

  // A held change was sent and its row went: if the keyboard was on its Undo button, keep it in the drawer,
  // and drop a "You can undo this" line that is no longer true.
  // The same when its Undo turns into "Sending…".
  const heldCount = heldTodos.length;
  const sendingCount = heldTodos.filter((h) => h.sending).length;
  const lastHeld = useRef({ heldCount, sendingCount });
  useEffect(() => {
    const was = lastHeld.current;
    lastHeld.current = { heldCount, sendingCount };
    if (heldCount >= was.heldCount && sendingCount <= was.sendingCount) return;
    if (undoMessageFor !== null && !heldTodos.some((h) => h.todoId === undoMessageFor && !h.sending)) {
      setUndoMessageFor(null);
      setMessageText('');
    }
    if (document.activeElement === null || document.activeElement === document.body)
      (addButton.current ?? scrollRef.current)?.focus();
  }, [heldCount, sendingCount, heldTodos, undoMessageFor]);

  // The panel closed (a key press, the veil, Esc, a finished to-do): put the keyboard back on the row's button,
  // unless a held to-do's Undo took it.
  // Not when the Settings link closed it: the keyboard is going to the switch there.
  const openKey = panel === null ? undefined : (panel.key ?? '');
  const wasOpen = useRef<string | undefined>(undefined);
  const leavingForSettings = useRef(false);
  useEffect(() => {
    const was = wasOpen.current;
    wasOpen.current = openKey;
    if (openKey !== undefined) return;
    const skip = leavingForSettings.current;
    leavingForSettings.current = false;
    if (was !== undefined && !skip && focusUndo !== was) setRefocus(was);
  }, [openKey, focusUndo]);

  // With no list (still loading, or the load failed) PanelHost isn't mounted, so its give-up timer can't run: a
  // panel opened from elsewhere (a project's To-dos tab) would leave the sheet locked under nothing. Same limit here.
  const waitingKey = !todos && panel && panel.mode !== 'add' ? panel.key : null;
  useEffect(() => {
    if (waitingKey === null) return;
    const giveUp = setTimeout(() => shellDispatch({ type: 'close-todo', force: true }), PANEL_WAIT_MS);
    return () => clearTimeout(giveUp);
  }, [waitingKey, shellDispatch]);

  // Text typed in a task's panel and not sent. It outlives the panel while a change to the task is held, so Undo
  // brings it back; it goes once that change is really sent, or when the panel closes without one. A change that
  // was refused or failed keeps it: the person is asked to try again, and finds their words when they open the task.
  const typedDrafts = useTypedDrafts();
  const typedRef = useRef(typedDrafts);
  typedRef.current = typedDrafts;
  const keepTyped = useRef(new Set<string>());
  const panelKeyNow = panel?.key ?? null;
  const lastPanelKey = useRef<string | null>(null);
  useEffect(() => {
    const was = lastPanelKey.current;
    lastPanelKey.current = panelKeyNow;
    if (was !== null && was !== panelKeyNow && !keepTyped.current.has(was)) typedRef.current.drop(was);
  }, [panelKeyNow]);
  useEffect(() => {
    for (const key of [...keepTyped.current]) {
      if (heldTodos.some((h) => h.todoId === key)) continue;
      keepTyped.current.delete(key);
      if (!(failedHeld ?? []).includes(key)) typedRef.current.drop(key);
    }
  }, [heldTodos, failedHeld]);

  // The open task, when it is one this person holds (TDS) or asked for: opening it counts as looking at it. What it
  // had not shown them is worked out once, from the marker as it was when the panel opened (before this writes the
  // new one), so the panel can tag those entries "New" for as long as the task stays open.
  const viewer = { slug: boot?.identity.slug ?? '', name: boot?.identity.name ?? '' };
  const lookedSaved = boot?.prefs.todoLooked ?? NO_LOOKED;
  const panelKey = panel?.key ?? null;
  const panelHeldTodo = panelKey
    ? todos?.mine.find((t) => t.key === panelKey && t.scope === 'tds')
    : undefined;
  const panelAskedTodo =
    panelKey && !panelHeldTodo && asked
      ? [...asked.waiting, ...asked.done].find((t) => t.key === panelKey)
      : undefined;
  const panelSubject: ChangeSubject | null = panelHeldTodo
    ? { kind: 'held', todo: panelHeldTodo }
    : panelAskedTodo
      ? { kind: 'asked', todo: panelAskedTodo }
      : null;
  const panelSubjectId = panelSubject?.todo.id ?? null;
  if ((panelMark?.id ?? null) !== panelSubjectId) {
    setPanelMark(panelSubjectId ? { id: panelSubjectId, mark: lookedSaved[panelSubjectId] } : null);
    if (panelSubjectId) {
      const markBefore = lookedSaved[panelSubjectId];
      setVisitLooked((m) => new Map(m).set(panelSubjectId, markBefore));
    }
  }
  // Again when the task's log changes while it is open (a new entry arrives, or it is finished).
  const panelLogSig = panelSubject
    ? `${(panelSubject.todo.updates ?? []).map(entryKey).join('|')}${panelSubject.kind === 'asked' && panelSubject.todo.state === 'done' ? ':done' : ''}`
    : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: the task's id and its log stand for the subject.
  useEffect(() => {
    if (panelSubject) markTodosLooked([panelSubject]);
  }, [panelSubjectId, panelLogSig]);

  if (!todos) return <StateNote kind="loading" />;
  const items = tab === 'mine' ? todos.mine : tab === 'open' ? todos.open : [];
  const me = boot?.identity.slug ?? '';
  const canChange = todos.changes === 'on';
  // Ticking off is the app's own switch; editing needs the `todo` skill as well.
  const canTick = boot?.prefs.directWrites === true;
  const heldById = new Map(heldTodos.map((h) => [h.todoId, h]));
  const clients = boot?.clients ?? [];
  const savedSeen = boot?.prefs.todoSeen ?? {};
  const seenMap = Object.fromEntries(Object.entries(savedSeen).filter(([k]) => !visitSeen.has(k)));
  // Looked markers, except that a task opened this visit keeps the one it had, so its row stays in Updated.
  const lookedMap: Record<string, TodoLookedMark> = { ...lookedSaved };
  for (const [id, mark] of visitLooked) {
    if (mark) lookedMap[id] = mark;
    else delete lookedMap[id];
  }
  const changed = changedTodos(
    todos,
    asked,
    viewer,
    { todoSeen: seenMap, todoLooked: lookedMap },
    new Date(),
  );
  // What the saved markers say is still unseen (what the rail counts): a row kept in Updated for this visit
  // after it was opened shows without its dot.
  const unseenNow = changedTodos(
    todos,
    asked,
    viewer,
    { todoSeen: seenMap, todoLooked: lookedSaved },
    new Date(),
  );
  const unseenIds = new Set([...unseenNow.held, ...unseenNow.asked].map((c) => c.todo.id));
  // What the rail's red number counts, by where it is: "New to you" and the held tasks with a change (Mine), and
  // the asked ones with a change. Saved markers only, as the rail reads them, so the two always agree.
  const railChanged = changedTodos(
    todos,
    askedState === 'loaded' ? asked : null,
    viewer,
    { todoSeen: savedSeen, todoLooked: lookedSaved },
    new Date(),
  );
  const mineNews = [
    ...newToYou(todos.mine, me, savedSeen, new Date()),
    ...railChanged.held.map((h) => h.todo),
  ];
  const askedNews = railChanged.asked.map((a) => a.todo);
  const newsTotal = mineNews.length + askedNews.length;
  // Where "Show" goes: the tab the person is on when it holds some, else Mine, else Asked.
  const newsGoesTo: 'mine' | 'asked' =
    tab === 'asked' && askedNews.length > 0 ? 'asked' : mineNews.length > 0 ? 'mine' : 'asked';
  const panelUnseen =
    panelSubject && panelMark?.id === panelSubjectId
      ? (todoChange(panelSubject, viewer, panelMark.mark, new Date())?.entries ?? [])
      : [];
  const panelNewKeys = new Set(panelUnseen.map(entryKey));

  // Filters (the text search is the global search's now). The kind filter belongs to Mine: everything open
  // to anyone is TDS.
  // Working on is the one project filter for every tab (project picking R2): a project, or a client alone. It names
  // its client, so while it is on the Client select steps aside. Open urgent tasks outside it still show
  // (`narrowToWorkingOn`); finished ones never do. Kind is Mine's alone: everything open to anyone, or asked of
  // others, is TDS.
  const cards = projectCards?.projects;
  const project = w.on.project || null;
  // "Show all" (the line under Mine) lets go of Working on in the drawer until Working on changes (state/place-fit).
  // `narrow` is what the list, the counts and the tab filters follow; `w.active` still drives the top line.
  const narrow = w.active && !showAllTasks;
  const narrowOn = narrow ? w.on : WORKING_ON_OFF;
  const kindOnMine = todos.canUsePersonal || todos.mine.some((t) => t.scope === 'personal');
  const slugsOf = (list: readonly { client?: string | null }[]) => [
    ...new Set(list.map((t) => t.client ?? null).filter((c): c is string => c !== null)),
  ];
  const activeFor = (which: Tab, list: readonly { client?: string | null }[]): TodoFilter => {
    const slugs = slugsOf(list);
    return {
      scope: which === 'mine' && kindOnMine ? filter.scope : 'all',
      client:
        !narrow && slugs.length >= 2 && filter.client !== null && slugs.includes(filter.client)
          ? filter.client
          : null,
    };
  };
  // The task the global search opened stays in the list even when Working on would hide it (one helper for the
  // list, the tab counts and Done). `run` gets `skipWorkingOn` for the check on that one task: only Working on is
  // excepted, any other filter still applies.
  const withRevealed = <T extends { key: string }>(
    all: readonly T[],
    run: (list: T[], skipWorkingOn: boolean) => T[],
  ): T[] => {
    const out = run(all as T[], false);
    if (!revealed || !narrow) return out;
    if (out.some((t) => t.key === revealed.key)) return out;
    const hidden = all.find((t) => t.key === revealed.key);
    if (!hidden || run([hidden], true).length === 0) return out;
    return all.filter((t) => t.key === revealed.key || out.includes(t));
  };
  /** Open tasks: Working on (urgent ones cut through), then the drawer's own filters. */
  const filterOpen = (list: TodoItem[], f: TodoFilter, skipWorkingOn: boolean) =>
    filterTodos(skipWorkingOn ? list : narrowToWorkingOn(list, narrowOn, cards), f, clients);
  /** The Working on label an urgent open task is outside of, else null: what the row says to screen readers. */
  const outsideOf = (t: {
    client?: string | null;
    projectMatch?: TodoItem['projectMatch'];
  }): string | null => (narrow && todoFit(t, w.on, cards) === 'urgent-outside' ? w.label : null);
  const askedAll = asked ? [...asked.waiting, ...asked.done] : [];
  const doneAll = doneSnap.list?.items ?? null;
  const tabItems = tab === 'asked' ? askedAll : tab === 'done' ? (doneAll ?? []) : items;
  const showKind = tab === 'mine' && kindOnMine;
  const clientSlugs = slugsOf(tabItems);
  const showClient = !narrow && clientSlugs.length >= 2;
  const active = activeFor(tab, tabItems);
  const filtering = filterActive(active) || narrow;
  const shown = withRevealed(items, (l, skip) => filterOpen(l, active, skip));
  const askedActive = activeFor('asked', askedAll);
  // An asked task that is still waiting can be urgent; a finished one never cuts through.
  const narrowAsked = (list: AskedTodo[]) =>
    narrow ? list.filter((t) => todoFit(t, w.on, cards, t.state === 'done') !== 'out') : list;
  const askedShown = asked
    ? {
        ...asked,
        waiting: filterAsked(narrowAsked(asked.waiting), askedActive),
        done: filterAsked(narrowAsked(asked.done), askedActive),
      }
    : null;
  const doneQueryText = doneQuery.trim();
  const doneShown = doneAll
    ? searchDone(
        withRevealed(doneAll, (l, skip) =>
          filterDone(skip ? l : narrowToWorkingOn(l, narrowOn, cards, true), active),
        ),
        doneQueryText,
        {
          clients,
          projects: projectCards?.projects,
        },
      )
    : null;
  const doneState: DoneState = doneSnap.error ? 'failed' : doneSnap.list ? 'loaded' : 'loading';
  const doneGroups = doneShown ? groupDone(doneShown, new Date()) : [];
  // The tab counts follow the filters, so a number always matches what its tab shows.
  const counts = {
    mine: withRevealed(todos.mine, (l, skip) => filterOpen(l, activeFor('mine', todos.mine), skip)).length,
    open: withRevealed(todos.open, (l, skip) => filterOpen(l, activeFor('open', todos.open), skip)).length,
    asked: askedShown ? askedShown.waiting.length : null,
  };
  // Mine's tasks Working on hides (the drawer's own filters still apply), and how many of those have news: the line
  // under Mine says so, so the rail's total and the drawer never disagree without a word.
  const mineElsewhere = narrow
    ? filterOpen(todos.mine, activeFor('mine', todos.mine), true).filter(
        (t) => todoFit(t, w.on, cards) === 'out',
      )
    : [];
  const elsewhereKeys = new Set(mineElsewhere.map((t) => t.key));
  const elsewhereNews =
    mineElsewhere.length === 0
      ? 0
      : new Set([
          ...newToYou(mineElsewhere, me, seenMap, new Date()).map((t) => t.key),
          ...changed.held.filter((h) => elsewhereKeys.has(h.todo.key)).map((h) => h.todo.key),
        ]).size;
  // The Back button's short words: the project's own title, else Working on's label.
  const backTitle = (w.on.project ? cards?.find((c) => c.key === w.on.project)?.title : '') || w.label;
  /** Show all / Back to: the button that replaces the pressed one takes the keyboard. */
  const pickShowAll = (all: boolean) => {
    setShowAllTasks(all);
    // Back on a tab with no Show all line (Open, Asked, Done): the top line's Clear is what replaced it.
    requestAnimationFrame(() =>
      (all
        ? document.getElementById('todo-back-to')
        : (document.getElementById('todo-show-all') ?? document.getElementById('todo-clear-working-on'))
      )?.focus(),
    );
  };
  const shownCount =
    tab === 'asked'
      ? askedShown
        ? askedShown.waiting.length + askedShown.done.length
        : 0
      : tab === 'done'
        ? (doneShown?.length ?? 0)
        : shown.length;
  // The revealed task, when Working on would have hidden it: the note says so above the list. A finished task is
  // judged as finished (it never cuts through), an open one as open (an urgent one is outside but shown anyway).
  const outsideRevealed =
    revealed && narrow
      ? tab === 'done'
        ? (doneShown ?? []).find((t) => t.key === revealed.key)
        : shown.find((t) => t.key === revealed.key)
      : undefined;
  const outsideNote =
    outsideRevealed && todoFit(outsideRevealed, w.on, cards, tab === 'done') !== 'in'
      ? `Showing a task outside ${
          (w.on.project ? cards?.find((c) => c.key === w.on.project)?.title : '') || w.label
        }`
      : null;
  /** A row's project chip opens that project's page (Working on is the only project filter now). */
  const openProject = (key: string) => {
    // A floating drawer covers the sheet: it makes way, as the Settings link below does.
    if (modes.drawerOverlays) shellDispatch({ type: 'close-drawer' });
    projectPageRequest.set(key);
    openView('app:projects');
  };
  // "New to you" is worked out over every row, so a starred new to-do keeps its dot and is marked seen when
  // opened. Then the starred ones go to Favourites, the only place they show; new ones not starred go to
  // "New to you"; the rest are grouped by date.
  const fresh = tab === 'mine' ? newToYou(shown, me, seenMap, new Date()) : [];
  const freshKeys = new Set(fresh.map((t) => t.key));
  // Urgent tasks lead Mine and Open in one group of their own, and a task shows once: they are taken out of
  // Pinned, "New to you", "Updated" and the date groups below (their rows still carry those dots and lines).
  const urgentRows = tab === 'mine' || tab === 'open' ? shown.filter(isUrgent) : [];
  const urgentKeys = new Set(urgentRows.map((t) => t.key));
  const notUrgent = urgentKeys.size > 0 ? shown.filter((t) => !urgentKeys.has(t.key)) : shown;
  const { favourites, rest } = splitFavouriteTodos(notUrgent, favs);
  const freshRows = (favourites.length > 0 ? fresh.filter((t) => !favs.includes(t.key)) : fresh).filter(
    (t) => !urgentKeys.has(t.key),
  );
  // "Updated": tasks you hold that someone else changed since you looked, under "New to you", newest first. Like new
  // ones, a starred one stays in Pinned (with its dot and line) and the rest are not repeated in the groups below.
  const shownKeys = new Set(shown.map((t) => t.key));
  const updatedShown = tab === 'mine' ? changed.held.filter((h) => shownKeys.has(h.todo.key)) : [];
  const updatedById = new Map(updatedShown.map((h) => [h.todo.key, h.change]));
  const updatedRows = updatedShown
    .filter((h) => !favs.includes(h.todo.key) && !urgentKeys.has(h.todo.key))
    .map((h) => h.todo);
  const skipKeys = new Set([...freshRows, ...updatedRows].map((t) => t.key));
  const groups = groupTodos(skipKeys.size > 0 ? rest.filter((t) => !skipKeys.has(t.key)) : rest, todayIso());
  const updatedAsked = changed.asked.filter(({ todo }) =>
    [...(askedShown?.waiting ?? []), ...(askedShown?.done ?? [])].some((t) => t.key === todo.key),
  );
  const askedLines = updatedAsked.map(({ todo, change }) => ({
    todo,
    line: changeLine(change, todos.team),
    seen: !unseenIds.has(todo.id),
  }));
  const showScope = tab === 'mine' && active.scope === 'all';
  // The group the global search sent us to stays open, whatever else is closed.
  const holdsRevealed = (list: TodoItem[]) => revealed !== null && list.some((t) => t.key === revealed.key);
  const revealN = revealed?.n ?? 0;
  // A search or a filter of the drawer's own (not Working on) opens every section, so no match is hidden.
  const listFiltered = filterActive(active);
  const foldKey = `${workingKey}#${revealN}`;
  // A new Working on or reveal starts every section at its default (kept choices are dropped).
  if (keptFolds.key !== foldKey) keptFolds = { key: foldKey, byScope: {} };
  const foldScope = `${tab}-${listFiltered}`;
  const chosen = keptFolds.byScope[foldScope] ?? {};
  // `said` is the hidden announcement of Open all / Collapse all; any other change clears it.
  const setFolds = (ids: string[], open: boolean, said?: string) => {
    const now = keptFolds.byScope[foldScope] ?? {};
    const next = { ...now };
    for (const id of ids) next[id] = open;
    keptFolds = { ...keptFolds, byScope: { ...keptFolds.byScope, [foldScope]: next }, said: said ?? '' };
    redrawFolds();
  };
  const setFold = (id: string, open: boolean) => setFolds([id], open);
  // Only Urgent and Today start open (Ian, 2026-12-04); everything else starts closed. While a search or filter is
  // on every section opens; the group the global search sent us to is held open.
  const foldOpen = (id: string, byDefault: boolean) => chosen[id] ?? byDefault;

  // A list with only one section shows it open: there is nothing else to tidy away.
  const onlyOne =
    [urgentRows.length, favourites.length, freshRows.length, updatedRows.length].filter((n) => n > 0).length +
      groups.length ===
    1;
  const groupDefault = (g: { key: string; items: TodoItem[] }) =>
    listFiltered || onlyOne || g.key === 'today' || holdsRevealed(g.items);
  // Every section on screen with its default, for Collapse all / Open all.
  const sections: [string, boolean][] = [
    ...(urgentRows.length > 0 ? ([['urgent', true]] as [string, boolean][]) : []),
    ...(favourites.length > 0
      ? ([['favourites', listFiltered || onlyOne || holdsRevealed(favourites)]] as [string, boolean][])
      : []),
    ...(freshRows.length > 0
      ? ([['new', listFiltered || onlyOne || holdsRevealed(freshRows)]] as [string, boolean][])
      : []),
    ...(updatedRows.length > 0
      ? ([['updated', listFiltered || onlyOne || holdsRevealed(updatedRows)]] as [string, boolean][])
      : []),
    ...groups.map((g): [string, boolean] => [g.key, groupDefault(g)]),
  ];
  // "Open all" until every section is open, then "Collapse all".
  const allOpen = sections.every(([id, byDefault]) => foldOpen(id, byDefault));

  const onStar = (todo: TodoItem, button: HTMLElement) => {
    rememberStar(todo.key, button);
    // Open the section the to-do moves to, so focus can follow it there.
    const to = urgentKeys.has(todo.key)
      ? 'urgent'
      : !favs.includes(todo.key)
        ? 'favourites'
        : freshKeys.has(todo.key)
          ? 'new'
          : groupTodos([todo], todayIso())[0]?.key;
    if (to) setFold(to, true);
    void toggleFavouriteTodo(todo.key);
  };

  const opened = (todo: TodoItem) => {
    if (tab === 'mine' && freshKeys.has(todo.key) && !visitSeen.has(todo.key)) {
      setVisitSeen(new Set(visitSeen).add(todo.key));
      markTodosSeen([todo]);
    }
  };
  const clearFilters = () => {
    setFilter(EMPTY_FILTER);
    // While Show all is on, Working on filters nothing here: leave it be.
    // The button leaves with the "No to-dos match" panel: put the keyboard on a filter, now reset (after Working on
    // lets go, so the Client select is back to take it).
    if (narrow) {
      w.clear();
      requestAnimationFrame(focusFilters);
    } else focusFilters();
  };
  /** The keyboard to the first filter (the kind switch, else the client select), else the list. */
  const focusFilters = () => {
    const row = filtersRef.current;
    const filter =
      row?.querySelector<HTMLElement>('[role="combobox"]') ??
      row?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
    (filter ?? scrollRef.current)?.focus();
  };

  /** Holds a change from the panel (which closes first; its close puts focus where `afterHold` says). */
  const hold = (held: HeldTodo) => {
    const keyboard = pressedByKeyboard();
    const id = held.todoId;
    keepTyped.current.add(id);
    const shownOrder = [
      ...urgentRows,
      ...favourites,
      ...freshRows,
      ...updatedRows,
      ...groups.flatMap((g) => g.items),
    ]
      .map((t) => t.key)
      .filter((k) => k === id || !heldById.has(k));
    const at = shownOrder.indexOf(id);
    holdTodo(held);
    if (keyboard) {
      afterHold.current = null;
      setFocusUndo(id);
    } else {
      afterHold.current = { id, next: at === -1 ? null : (shownOrder[at + 1] ?? shownOrder[at - 1] ?? null) };
      setFocusUndo(null);
    }
    setMessage(`${held.label}. You can undo this for ${UNDO_MS / 1000} seconds.`);
    setUndoMessageFor(id);
  };
  const undo = (held: HeldTodo) => {
    // Undone: its typed text stays as the task's draft, for when it is opened again.
    keepTyped.current.delete(held.todoId);
    undoHeld(held.todoId);
    afterHold.current = null;
    setFocusUndo(null);
    setMessage('Undone.');
    setRefocus(held.todoId);
  };

  const fieldsOf = (t: TodoItem) => ({
    title: t.title,
    details: detailsText(t, todos.canAttach, todos.canUpdate === true),
    due: t.due ?? '',
    assignee: t.assignee ?? '',
    scope: t.scope,
  });
  /** A draft for editing `t`: the version it has now, and what it says now as the base to tell edits from. */
  const draftOf = (t: TodoItem): EditDraft => ({ ...fieldsOf(t), version: t.version, base: fieldsOf(t) });

  /** Opens the panel on a to-do, reading or editing. */
  const openPanel = (t: TodoItem, mode: 'read' | 'edit') => {
    // Unsaved changes in the panel: it asks first (and the press is dropped, so the draft is never swapped under it).
    if (panel?.dirty) return shellDispatch({ type: 'close-todo' });
    setMessage('');
    setDraft(draftOf(t));
    shellDispatch({ type: 'open-todo', key: t.key, mode });
  };
  /** Closes the panel without asking: a held change or a finished add has nothing left to lose. */
  const closePanelNow = () => shellDispatch({ type: 'close-todo', force: true });

  const toggleAdd = () => {
    setMessage('');
    if (adding) shellDispatch({ type: 'close-todo' });
    else shellDispatch({ type: 'open-todo', key: null, mode: 'add' });
  };

  const run = async (actions: TodoAction[]) => {
    setBusy(true);
    try {
      return await changeTodos(actions);
    } finally {
      setBusy(false);
    }
  };

  /**
   * Adds the task, then the files and links chosen with it (decision 3): the person's own task opens in the
   * panel as before; one for someone else closes it, and the status line says what went on.
   */
  const add = async (action: TodoAction, staged: StagedTodoFiles = NO_STAGED) => {
    const before = new Set([...todos.mine, ...todos.open].map((t) => t.key));
    const count = stagedCount(staged);
    const moves = panelNow.current.moves;
    setBusy(true);
    let result: ChangeTodosResult;
    let outcome: StagedOutcome | null = null;
    let noTarget = false;
    try {
      result = await changeTodos([action]);
      if (result.error) return setMessage(result.error.message, true);
      if (count > 0) {
        // The reply names the new task whoever it is for; for the person's own, the list holds it as well.
        const own = result.todos?.mine.find((t) => !before.has(t.key));
        const target =
          result.written ?? (own ? { id: own.id, scope: own.scope, version: own.version } : null);
        if (target) {
          outcome = await applyStagedFiles(
            target,
            staged,
            { changeTodos, uploadTodoFile, uploadFile, discardUpload },
            (text) => setMessage(text),
          );
        } else noTarget = true;
      }
    } finally {
      setBusy(false);
    }
    const elsewhere = action.kind === 'add' && action.assignee && action.assignee !== me;
    const who = elsewhere
      ? firstName(todos.team.find((m) => m.slug === action.assignee)?.name ?? String(action.assignee))
      : null;
    const toAnyone = action.kind === 'add' && action.assignee === null;
    const rest = who
      ? ' Open it in Asked to add the rest.'
      : toAnyone
        ? ' Find it under Open to add the rest.'
        : '';
    if (count === 0) setMessage('Added.');
    else if (noTarget) {
      setMessage(
        `The task was added, but its files and links were not.${who ? ' Open it in Asked to add them.' : ''}`,
        true,
      );
    } else if (outcome?.failure) {
      const { name, message } = outcome.failure;
      const lead =
        outcome.added > 0
          ? `The task was added, with ${outcome.added} of ${outcome.total} files and links.`
          : 'The task was added, but';
      setMessage(`${lead} "${name}" couldn't be added: ${message}${rest}`, true);
    } else setMessage(`Added${who ? ` for ${who}` : ''}, with ${stagedWords(staged)}.`);
    // A to-do added to a project changes that project's count (and its page's list, which follows the count).
    if (action.kind === 'add' && action.project) void refreshProjects();
    // The person may have left the Add form while the files went up (closed it, opened another task): the
    // status line has said what happened, and the panel they are in now is left alone.
    if (panelNow.current.moves !== moves) return;
    // After adding one for yourself, the panel stays on it. With files available it opens in read view (the
    // details were written in the Add panel, and files are added from there); otherwise in edit mode so the
    // details can be written at once.
    const added = result.todos?.mine.find((t) => !before.has(t.key));
    if (added) {
      setDraft(draftOf(added));
      shellDispatch({
        type: 'open-todo',
        key: added.key,
        mode: result.todos?.canAttach ? 'read' : 'edit',
        force: true,
      });
      return;
    }
    closePanelNow();
    setRefocus('');
  };

  /**
   * A file or link was added or removed in the edit view: move the draft onto the version now in the brain, so
   * the next Save isn't a false clash. Quiet when the draft was on the version the change was sent with; a
   * different one means someone else changed it meanwhile, and the usual note says so.
   */
  const filesChanged = (sentVersion: string, list: TodoList | undefined, key: string) => {
    // Read now, not when the change started: the person may have moved to another task while a file went up,
    // and that task's draft must not take this one's text.
    const now = panelNow.current;
    if (now.mode !== 'edit' || now.key !== key || !list) return;
    const fresh = [...list.mine, ...list.open].find((t) => t.key === key);
    if (!fresh) return;
    setDraft((d) =>
      rebase(d, fresh, d.version !== sentVersion, todos.canAttach, {}, todos.canUpdate === true),
    );
  };

  // The order previous and next walk through: what the drawer shows now, held rows left out.
  const order = panelTeamKey
    ? [panelTeamKey]
    : tab === 'asked'
      ? askedOrder(
          askedShown,
          askedLines.map((a) => a.todo.key),
        )
      : tab === 'done'
        ? doneOrder(doneGroups)
        : [...urgentRows, ...favourites, ...freshRows, ...updatedRows, ...groups.flatMap((g) => g.items)]
            .map((t) => t.key)
            .filter((k) => !heldById.has(k));

  const panelTodo = panel?.key
    ? ([...todos.mine, ...todos.open].find((t) => t.key === panel.key) ?? null)
    : null;
  const panelDone =
    panel?.key && panelIsDone && doneAll ? (doneAll.find((t) => t.key === panel.key) ?? null) : null;
  const panelAsked =
    panel?.key && asked ? ([...asked.waiting, ...asked.done].find((t) => t.key === panel.key) ?? null) : null;

  /** The row's Urgent button: one change, sent at once (easily put back: a status line, no Undo; Actions rule 4). */
  const toggleUrgent = async (todo: TodoItem) => {
    const next = !isUrgent(todo);
    // Through the editor's own builder, so it carries the version it was pressed on and the scope it lives in.
    const actions = buildEditActions(
      todo,
      { ...draftOf(todo), urgent: next },
      false,
      todos.canAttach,
      false,
      todos.canUpdate === true,
      true,
    );
    if (actions.length === 0) return;
    // Open the section the task moves to, so focus can follow it there.
    const to = next
      ? 'urgent'
      : favs.includes(todo.key)
        ? 'favourites'
        : freshKeys.has(todo.key)
          ? 'new'
          : updatedById.has(todo.key)
            ? 'updated'
            : groupTodos([todo], todayIso())[0]?.key;
    if (to) setFold(to, true);
    urgentFocus.current = { key: todo.key, urgent: next };
    setMessage('');
    const result = await run(actions);
    if (result.error) {
      urgentFocus.current = null;
      const { code, message } = result.error;
      const why =
        code === 'changed' || code === 'not-found' || code === 'not-allowed' ? message : 'Try again.';
      return setMessage(
        `${next ? "It wasn't marked as urgent." : "The urgent mark wasn't removed."} ${why}`,
        true,
      );
    }
    setMessage(next ? 'Marked as urgent.' : 'Urgent mark removed.');
  };

  const rows: RowControls = {
    canEdit: canChange,
    canUrgent: canChange && todos.canUrgent === true,
    onUrgent: (todo) => void toggleUrgent(todo),
    editingKey: panel?.mode === 'edit' ? (panel.key ?? null) : null,
    openKey: panel?.key ?? null,
    busy,
    open: openPanel,
    noteKey: outsideNote && outsideRevealed ? outsideRevealed.key : null,
    actionable: canChange || canTick,
  };

  /** Saves what the panel's editor changed: title, details, date and where it is kept now; a pass-on is held. */
  const save = async (todo: TodoItem, actions: TodoAction[]): Promise<ChangeTodosResult> => {
    // Title, details, date and where it is kept are saved now (they can simply be edited again).
    // Passing the to-do on is held with an Undo, because it leaves this list and can't be edited
    // back from here.
    let passed = actions.find((a) => a.kind === 'assignee');
    const now = actions.filter((a) => a.kind !== 'assignee');
    const result: ChangeTodosResult = now.length > 0 ? await run(now) : { done: 0 };
    // A `move` may have given it a new key (and a new name, after a clash).
    const key = result.moved && result.moved.from === todo.key ? result.moved.to : todo.key;
    const all = result.todos ? [...result.todos.mine, ...result.todos.open] : [];
    if (result.error) {
      // Keep the editor and the draft untouched, but adopt the version now in the brain (a teammate's
      // change, or our own earlier steps), so pressing Save again is a deliberate overwrite.
      const fresh = all.find((t) => t.key === key);
      const landed = landedBy(now.slice(0, result.done));
      if (key !== todo.key) shellDispatch({ type: 'open-todo', key, mode: 'edit', force: true });
      if (result.error.code === 'changed') {
        if (fresh) setDraft((d) => rebase(d, fresh, true, todos.canAttach, landed, todos.canUpdate === true));
        setMessage(`${result.error.message} Your changes are still here.`, true);
        return result;
      }
      if (fresh) setDraft((d) => rebase(d, fresh, false, todos.canAttach, landed, todos.canUpdate === true));
      if (result.done > 0) {
        setMessage(
          'Some of your changes were saved, but not all. Your other changes are still here. Press Save to try again.',
          true,
        );
      } else setMessage(`${result.error.message} Your changes are still here.`, true);
      return result;
    }
    let finalKey = key;
    if (passed && now.length > 0) {
      // The pass-on is held and sent later: it checks against the version after this save's own steps.
      const latest = all.find((t) => t.key === key);
      if (!latest) {
        setMessage('This task is no longer in your list, so it was not passed on.', true);
        return {
          done: result.done,
          error: {
            code: 'not-found',
            message: 'This task is no longer in your list, so it was not passed on.',
          },
        };
      }
      finalKey = latest.key;
      passed = { ...passed, id: latest.id, expect: latest.version };
    }
    if (passed?.kind === 'assignee') {
      closePanelNow();
      const who = todos.team.find((m) => m.slug === passed.assignee)?.name;
      const label =
        passed.assignee === null
          ? 'Made open to anyone'
          : passed.assignee === me
            ? 'Assigned to you'
            : `Passed to ${who ?? passed.assignee}`;
      const title = actions.find((a) => a.kind === 'edit')?.title ?? todo.title;
      hold({
        todoId: finalKey,
        title,
        kind: 'assignee',
        label,
        action: passed,
      });
    } else {
      // Saved: back to reading it, on the key it has now.
      shellDispatch({ type: 'open-todo', key: finalKey, mode: 'read', force: true });
      setMessage('Saved.');
    }
    return { done: result.done + (passed ? 1 : 0) };
  };

  /** A tick box pressed while reading: one details change, through the same conflict check as Save. */
  const tick = async (todo: TodoItem, markdown: string): Promise<boolean> => {
    const actions = buildEditActions(
      todo,
      { ...draftOf(todo), details: markdown },
      true,
      todos.canAttach,
      false,
      todos.canUpdate === true,
    );
    if (actions.length === 0) return true;
    // Said in the panel's status line, so a screen reader hears the tick go out and what became of it.
    setMessage('Saving your tick…');
    const result = await run(actions);
    if (result.error) {
      // The box clears again. A refusal that explains itself (someone else's change, a to-do gone) is said
      // in full; the others only need "try again".
      const { code, message } = result.error;
      const why =
        code === 'changed' || code === 'not-found' || code === 'not-allowed' ? message : 'Try again.';
      setMessage(`Your tick wasn't saved. ${why}`, true);
      return false;
    }
    setMessage('');
    return true;
  };

  const finishPanel = {
    // `note`: an update written with the tick ("Add update and mark as done"), sent in the same request.
    done: (todo: TodoItem, note?: string) => {
      closePanelNow();
      hold({
        todoId: todo.key,
        title: todo.title,
        kind: 'tick',
        label: 'Marked as done',
        action: null,
        ...(note ? { note } : {}),
        // A personal to-do is ticked through the brain script, which needs its scope and version.
        ...(todo.scope === 'personal'
          ? {
              tick: {
                id: todo.id,
                scope: todo.scope,
                expect: todo.version,
              },
            }
          : {}),
      });
    },
    remove: (todo: TodoItem) => {
      closePanelNow();
      hold({
        todoId: todo.key,
        title: todo.title,
        kind: 'delete',
        label: 'Deleted',
        // The version as shown when Delete was pressed.
        action: {
          kind: 'delete',
          id: todo.id,
          expect: todo.version,
          ...(todo.scope === 'personal' ? { scope: 'personal' as const } : {}),
        },
      });
    },
  };

  /** Adds an update to a task of yours. With `markDone` it goes with the tick, held with the usual Undo. */
  const addUpdate = async (todo: TodoItem, text: string, markDone: boolean): Promise<boolean> => {
    if (markDone) {
      finishPanel.done(todo, text);
      return true;
    }
    setMessage('');
    const result = await run([
      {
        kind: 'update',
        id: todo.id,
        text,
        // A personal task is changed through the script's version check; a team task takes a note whatever else changed.
        ...(todo.scope === 'personal' ? { scope: 'personal' as const, expect: todo.version } : {}),
      },
    ]);
    if (result.error) {
      setMessage(`Your update wasn't added. ${result.error.message}`, true);
      return false;
    }
    return true;
  };
  /** The asker's reply on a task they passed on, while it waits. The Asked list reloads with the task list. */
  const addAskedUpdate = async (task: AskedTodo, text: string): Promise<boolean> => {
    setMessage('');
    const result = await run([{ kind: 'update', id: task.id, text }]);
    if (result.error) {
      setMessage(`Your update wasn't added. ${result.error.message}`, true);
      return false;
    }
    return true;
  };
  /** Hand back: the task goes to whoever passed it on, with an optional note, held with Undo like passing on. */
  const handBack = (todo: TodoItem, target: { slug: string; name: string }, note: string) => {
    closePanelNow();
    hold({
      todoId: todo.key,
      title: todo.title,
      kind: 'assignee',
      label: `Handed back to ${target.name}`,
      action: {
        kind: 'assignee',
        id: todo.id,
        assignee: target.slug,
        back: true,
        expect: todo.version,
        ...(note ? { note } : {}),
      },
    });
  };

  /** Working on holds a project and this task is in it (not an urgent one shown from outside). */
  const inWorkingProject = (t: { client?: string | null; projectMatch?: TodoItem['projectMatch'] }) =>
    project !== null && todoFit(t, w.on, cards) === 'in';
  const row = (t: TodoItem, isFresh: boolean) => {
    const held = heldById.get(t.key);
    const change = updatedById.get(t.key);
    return held ? (
      <HeldRow
        key={t.key}
        held={held}
        focus={focusUndo === t.key}
        onUndo={() => undo(held)}
        onPause={() => pauseHeld(held.todoId)}
        onResume={() => resumeHeld(held.todoId)}
      />
    ) : (
      <TodoRow
        key={t.key}
        todo={t}
        // A personal to-do can't be changed when the gate is off (the server would refuse): read and chat only.
        controls={t.scope === 'personal' && !todos.canUsePersonal ? { ...rows, actionable: false } : rows}
        fresh={isFresh && !visitSeen.has(t.key)}
        update={change ? changeLine(change, todos.team) : undefined}
        updateSeen={change !== undefined && !unseenIds.has(t.id)}
        showScope={showScope}
        onOpened={opened}
        favourite={favs.includes(t.key)}
        onStar={onStar}
        // Inside a project Working on holds, every such row is in it: the chip in the top bar says so once.
        onProject={inWorkingProject(t) ? undefined : openProject}
        showPlace={!inWorkingProject(t)}
        outside={outsideOf(t)}
      />
    );
  };

  // The tools sit on the drawer above the list: only the list scrolls.
  // With a filter row the + icon closes it at the right end. With none, a labelled button on a row of its
  // own, right-aligned to line up with that +. Both primary: adding is the drawer's main action.
  const hasFilterRow = showKind || showClient || w.active;
  // What the drawer is narrowed to, for the Asked tab's empty lines: Working on, else the client.
  const filterName = narrow
    ? project
      ? (labelForKey(project, cards, clients) ?? w.label)
      : w.label
    : active.client
      ? (clients.find((c) => c.slug === active.client)?.name ?? active.client)
      : '';
  const addToggle = canChange ? (
    hasFilterRow ? (
      <button
        type="button"
        className="icon-btn todo-add-btn"
        data-variant="primary"
        ref={addButton}
        aria-label="Add a task"
        aria-expanded={adding}
        onClick={toggleAdd}
      >
        <Icon name="plus" size={18} />
      </button>
    ) : (
      <button
        type="button"
        className="btn todo-add-label"
        data-variant="primary"
        data-size="small"
        ref={addButton}
        aria-expanded={adding}
        onClick={toggleAdd}
      >
        <Icon name="plus" size={14} />
        Add a task
      </button>
    )
  ) : null;

  /** "Show" on the news line: goes to the tab that holds the news and puts the keyboard on the first of those rows. */
  const showNews = () => {
    const to = newsGoesTo;
    const list: { key: string }[] = to === 'mine' ? mineNews : askedNews;
    const visible = new Set(
      (to === 'mine'
        ? filterOpen(todos.mine, activeFor('mine', todos.mine), false)
        : [...(askedShown?.waiting ?? []), ...(askedShown?.done ?? [])]
      ).map((t) => t.key),
    );
    let target = list.find((t) => visible.has(t.key));
    if (!target) {
      // Working on or a filter hides every one of them: let go of both, as Show all and Clear filters do.
      target = list[0];
      setFilter(EMPTY_FILTER);
      if (narrow) setShowAllTasks(true);
    }
    if (!target) return;
    if (to !== tab) setTab(to);
    if (to === 'asked') setAskedShow((n) => n + 1);
    // A new or updated task that is urgent or pinned sits in that section instead.
    const folds =
      to === 'mine'
        ? [
            'new',
            'updated',
            ...(mineNews.some(isUrgent) ? ['urgent'] : []),
            ...(mineNews.some((t) => favs.includes(t.key)) ? ['favourites'] : []),
          ]
        : [];
    setJump({ key: target.key, folds, n: (jump?.n ?? 0) + 1 });
  };

  return (
    <div className="drawer-split">
      <div className="drawer-tools todo-tabs">
        <Seg
          label="Which tasks"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'mine', label: `Mine, ${counts.mine}`, news: mineNews.length },
            { value: 'open', label: `Open, ${counts.open}` },
            {
              value: 'asked',
              label: counts.asked !== null ? `Asked, ${counts.asked}` : 'Asked',
              news: askedNews.length,
            },
            { value: 'done', label: 'Done' },
          ]}
        />
      </div>
      {tab === 'done' ? (
        <div className="drawer-tools">
          <Icon name="search" size={16} />
          <label className="visually-hidden" htmlFor={searchId}>
            Search done tasks
          </label>
          <input
            id={searchId}
            type="search"
            className="field"
            placeholder="Search done tasks"
            value={doneQuery}
            onChange={(e) => setDoneQuery(e.target.value)}
          />
        </div>
      ) : null}
      {hasFilterRow || canChange ? (
        <div
          className="drawer-tools todo-filters"
          ref={filtersRef}
          // The kind switch takes a line of its own whenever a select shares the row: three controls don't fit 296px.
          data-stacked={showKind && showClient ? 'true' : undefined}
        >
          {showKind ? (
            <Seg<TodoFilter['scope']>
              label="Which kind of task"
              value={active.scope}
              onChange={(scope) => setFilter({ ...filter, scope })}
              options={[
                { value: 'all', label: 'All' },
                { value: 'tds', label: 'TDS' },
                { value: 'personal', label: 'Personal' },
              ]}
            />
          ) : null}
          {showClient ? (
            <>
              <label className="visually-hidden" htmlFor="todo-client">
                Client
              </label>
              <SearchSelect
                id="todo-client"
                className="todo-client-pick"
                value={active.client ?? ''}
                options={[
                  { value: '', label: 'All work' },
                  ...clientSlugs.map((slug) => {
                    const known = clients.find((c) => c.slug === slug);
                    return {
                      value: slug,
                      label: known?.name ?? slug,
                      terms: [slug, ...(known?.aliases ?? [])],
                      group: 'Clients',
                    };
                  }),
                ]}
                recentKey="clients"
                onChange={(value) => {
                  // A client picked here becomes Working on, so the whole app follows (Ian, 2026-12-05); the line
                  // "{client} only · Clear" then takes the select's place. All work only clears a choice.
                  if (!value) {
                    setFilter({ ...filter, client: null });
                    return;
                  }
                  setFilter({ ...filter, client: null });
                  setShowAllTasks(false);
                  workOnClient(`client:${value}`);
                  requestAnimationFrame(() => document.getElementById('todo-clear-working-on')?.focus());
                }}
              />
            </>
          ) : null}
          {addToggle}
          {w.active && showAllTasks ? (
            // Show all was pressed under Mine: the drawer lets go of Working on until Back (or Working on changes).
            <span className="todo-project-why" id="todo-working-on">
              Showing all tasks <span aria-hidden="true">·</span>{' '}
              <button
                id="todo-back-to"
                type="button"
                className="btn"
                data-variant="quiet"
                data-size="small"
                aria-label={`Back to ${w.label}`}
                onClick={() => pickShowAll(false)}
              >
                Back to {backTitle}
              </button>
            </span>
          ) : w.active ? (
            // What narrows the drawer, and the way out: Clear is the chip's ✕ (no Undo). After the +, so the +
            // keeps the end of the select's line and Tab runs select, +, Clear.
            <span className="todo-project-why" id="todo-working-on">
              {w.label} only <span aria-hidden="true">·</span>{' '}
              <button
                type="button"
                className="btn"
                data-variant="quiet"
                data-size="small"
                id="todo-clear-working-on"
                aria-label={`Clear ${w.label}`}
                onClick={() => {
                  w.clear();
                  // The button goes with the line: the keyboard moves to the first filter (the client select
                  // comes back once Working on lets go).
                  requestAnimationFrame(focusFilters);
                }}
              >
                Clear
              </button>
            </span>
          ) : null}
          {outsideNote ? (
            <span className="todo-project-why" id="todo-outside-note">
              {outsideNote}
            </span>
          ) : null}
        </div>
      ) : null}
      {newsTotal > 0 ? (
        // The rail's red number, in words, and the way to the tasks it counts (Ian, 2026-12-07: the number alone
        // did not say which tasks, or where they were).
        <div className="drawer-tools todo-news">
          <WorkingOnLine
            text={`${newsTotal} new or updated${
              mineNews.length > 0 && askedNews.length > 0
                ? `: ${mineNews.length} in Mine, ${askedNews.length} in Asked`
                : mineNews.length > 0
                  ? ' in Mine'
                  : ' in Asked'
            }`}
            action={{
              label: 'Show',
              // It says where it goes: with news on both tabs, Show stays on the tab the person is on.
              name: `Show the new or updated ${newsGoesTo === 'mine' ? (mineNews.length === 1 ? 'task in Mine' : 'tasks in Mine') : askedNews.length === 1 ? 'task in Asked' : 'tasks in Asked'}`,
              id: 'todo-news-show',
              onClick: showNews,
            }}
          />
        </div>
      ) : null}
      {todos.changes === 'switched-off' && tab !== 'done' ? (
        <p className="todo-note todo-off">
          Adding and editing tasks is switched off. Turn on 'Let the app change tasks' in{' '}
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              // A floating drawer covers the sheet (and makes it inert): it makes way, as choosing a to-do does.
              if (modes.drawerOverlays) shellDispatch({ type: 'close-drawer' });
              // Changing view closes an open to-do panel (ShellProvider); already on Settings, nothing changes, so
              // close it here (it asks first when it holds changes), or the switch stays behind it. Not when the
              // drawer floats: closing it already closes the panel, and a second question would replace the first.
              if (view === 'settings' && shell.todoPanel && !modes.drawerOverlays) {
                // Unsaved changes: it asks first and stays open, so the row keeps its usual focus return.
                leavingForSettings.current = !shell.todoPanel.dirty;
                shellDispatch({ type: 'close-todo' });
              }
              openSettings('general', 'set-direct');
            }}
          >
            Settings
          </button>
          .
        </p>
      ) : null}
      <ResultsAnnouncer
        filtering={filtering || (tab === 'done' && doneQueryText !== '')}
        count={shownCount}
      />
      {/* With the panel open the status is said there (it may cover this drawer). */}
      <p className="todo-status" role="status" data-tone={isError ? 'error' : undefined}>
        {panel === null ? message : ''}
      </p>
      <div className="drawer-scroll" ref={scrollRef} tabIndex={-1}>
        <div className="drawer-body">
          {tab === 'asked' && filtering && askedShown && shownCount === 0 && askedAll.length > 0 ? (
            <div className="dock-empty todo-nomatch">
              <p>None of the tasks you've asked of others are in {filterName || 'this filter'}.</p>
              <p>
                <button type="button" className="btn" data-size="small" onClick={clearFilters}>
                  Clear filters
                </button>
              </p>
            </div>
          ) : tab === 'asked' ? (
            <AskedList
              list={askedShown}
              filteredBy={filtering ? filterName || null : null}
              placeOf={(t) => {
                // Where it belongs, as on the other tabs: a known project is a chip, anything else words.
                const where = {
                  client: t.client ?? null,
                  project: t.project ?? null,
                  projectMatch: t.projectMatch,
                };
                const chip = todoProjectChip(where, projectCards?.projects, clients);
                // No words while Working on holds a project the row is in: the chip in the top bar says so once.
                const here = inWorkingProject(where);
                return {
                  chip: here ? null : chip,
                  places: here ? [] : todoPlaceParts(where, projectCards?.projects, clients),
                };
              }}
              onProject={openProject}
              outside={outsideOf}
              updated={askedLines}
              showUpdated={askedShow}
              onMarkSeen={() => {
                markTodosLooked(askedLines.map(({ todo }): ChangeSubject => ({ kind: 'asked', todo })));
                setVisitLooked(new Map());
                setMessage('Marked as seen.');
                scrollRef.current?.focus();
              }}
              state={askedState}
              onRetry={reloadAsked}
              openKey={panel?.key ?? null}
              onOpen={(t) => {
                if (panel?.dirty) return shellDispatch({ type: 'close-todo' });
                setMessage('');
                shellDispatch({ type: 'open-todo', key: t.key, mode: 'read' });
              }}
            />
          ) : tab === 'done' ? (
            <DoneList
              items={doneShown}
              historyRead={doneSnap.list?.historyRead ?? true}
              query={doneQueryText}
              filteredBy={filtering ? filterName || null : null}
              now={new Date()}
              placeOf={(t) => {
                const where = {
                  client: t.client ?? null,
                  project: t.project ?? null,
                  projectMatch: t.projectMatch,
                };
                const chip = todoProjectChip(where, projectCards?.projects, clients);
                const here = project !== null && todoFit(where, w.on, cards, true) === 'in';
                return {
                  chip: here ? null : chip,
                  places: here ? [] : todoPlaceParts(where, projectCards?.projects, clients),
                };
              }}
              onProject={openProject}
              state={doneState}
              onRetry={() => void doneStore.refresh()}
              openKey={panel?.key ?? null}
              onOpen={(t) => {
                if (panel?.dirty) return shellDispatch({ type: 'close-todo' });
                setMessage('');
                shellDispatch({ type: 'open-todo', key: t.key, mode: 'read' });
              }}
            />
          ) : shown.length === 0 ? (
            filtering ? (
              <div className="dock-empty todo-nomatch">
                <p>No tasks match.</p>
                <p>
                  <button type="button" className="btn" data-size="small" onClick={clearFilters}>
                    Clear filters
                  </button>
                </p>
              </div>
            ) : (
              <p className="dock-empty">
                {tab === 'mine' ? 'Nothing assigned to you.' : 'Nothing open to anyone.'}
              </p>
            )
          ) : (
            <>
              {sections.length >= 2 ? (
                <>
                  {/* Collapse all / Open all is an icon button in the drawer's header (the dock's actions slot). */}
                  {foldSlot
                    ? createPortal(
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={allOpen ? 'Collapse all sections' : 'Open all sections'}
                          data-tip={allOpen ? 'Collapse all sections' : 'Open all sections'}
                          onClick={() =>
                            setFolds(
                              sections.map(([id]) => id),
                              !allOpen,
                              allOpen ? 'All sections collapsed.' : 'All sections open.',
                            )
                          }
                        >
                          <Icon name={allOpen ? 'fold' : 'unfold'} size={18} />
                        </button>,
                        foldSlot,
                      )
                    : null}
                  {/* Hidden, so nothing on screen moves under the pointer; gone once Working on changes. */}
                  <span className="visually-hidden" role="status">
                    {keptFolds.said}
                  </span>
                </>
              ) : null}
              {urgentRows.length > 0 ? (
                <Fold
                  key="urgent"
                  title="Urgent"
                  count={urgentRows.length}
                  open={foldOpen('urgent', true)}
                  onToggle={(o) => setFold('urgent', o)}
                >
                  <ul className="drawer-list">{urgentRows.map((t) => row(t, freshKeys.has(t.key)))}</ul>
                </Fold>
              ) : null}
              {favourites.length > 0 ? (
                <Fold
                  key="favourites"
                  title="Pinned"
                  count={favourites.length}
                  open={foldOpen('favourites', listFiltered || onlyOne || holdsRevealed(favourites))}
                  onToggle={(o) => setFold('favourites', o)}
                >
                  <ul className="drawer-list">{favourites.map((t) => row(t, freshKeys.has(t.key)))}</ul>
                </Fold>
              ) : null}
              {freshRows.length > 0 ? (
                <Fold
                  key="new"
                  title="New to you"
                  count={freshRows.length}
                  open={foldOpen('new', listFiltered || onlyOne || holdsRevealed(freshRows))}
                  onToggle={(o) => setFold('new', o)}
                  action={
                    <button
                      type="button"
                      className="btn"
                      data-variant="quiet"
                      data-size="small"
                      onClick={() => {
                        // Starred new to-dos too, so no dot is left anywhere.
                        markTodosSeen(fresh);
                        // Both markers, so a task that arrived with a note doesn't jump into Updated.
                        markTodosLooked(
                          fresh
                            .filter((t) => t.scope === 'tds')
                            .map((t): ChangeSubject => ({ kind: 'held', todo: t })),
                        );
                        setVisitSeen(new Set());
                        setMessage('Marked as seen.');
                        // The button leaves with its group: keep the keyboard in the drawer.
                        scrollRef.current?.focus();
                      }}
                    >
                      Mark all as seen
                    </button>
                  }
                >
                  <ul className="drawer-list">{freshRows.map((t) => row(t, true))}</ul>
                </Fold>
              ) : null}
              {updatedRows.length > 0 ? (
                <Fold
                  key="updated"
                  title="Updated"
                  count={updatedRows.length}
                  open={foldOpen('updated', listFiltered || onlyOne || holdsRevealed(updatedRows))}
                  onToggle={(o) => setFold('updated', o)}
                  action={
                    <button
                      type="button"
                      className="btn"
                      data-variant="quiet"
                      data-size="small"
                      onClick={() => {
                        // Starred ones too, so no dot is left anywhere.
                        markTodosLooked(
                          updatedShown.map(({ todo }): ChangeSubject => ({ kind: 'held', todo })),
                        );
                        setVisitLooked(new Map());
                        setMessage('Marked as seen.');
                        scrollRef.current?.focus();
                      }}
                    >
                      Mark all as seen
                    </button>
                  }
                >
                  <ul className="drawer-list">{updatedRows.map((t) => row(t, false))}</ul>
                </Fold>
              ) : null}
              {groups.map((g) => (
                <Fold
                  key={g.key}
                  title={g.title}
                  count={g.items.length}
                  open={foldOpen(g.key, groupDefault(g))}
                  tone={g.key === 'overdue' && !foldOpen(g.key, groupDefault(g)) ? 'danger' : undefined}
                  onToggle={(o) => setFold(g.key, o)}
                >
                  <ul className="drawer-list">{g.items.map((t) => row(t, false))}</ul>
                </Fold>
              ))}
            </>
          )}
          {tab === 'mine' && mineElsewhere.length > 0 ? (
            // The rest of Mine, hidden by Working on: the rail counts what the drawer shows, so the rest is said here.
            <div className="todo-elsewhere">
              <WorkingOnLine
                text={`${mineElsewhere.length} more of yours elsewhere${
                  elsewhereNews > 0 ? `, ${elsewhereNews} with updates` : ''
                }`}
                action={{
                  label: 'Show all',
                  name: 'Show all tasks',
                  id: 'todo-show-all',
                  onClick: () => pickShowAll(true),
                }}
              />
            </div>
          ) : null}
          {/* It counts everyone's, filter or not: left out while filtering so the numbers don't disagree. */}
          {(tab === 'mine' || tab === 'open') && !filtering && todos.othersCount > 0 ? (
            <p className="dock-empty">
              {todos.othersCount} more {todos.othersCount === 1 ? 'belongs' : 'belong'} to other people.
            </p>
          ) : null}
        </div>
      </div>
      {panel !== null ? (
        <PanelHost
          panel={panel}
          todo={panelTodo}
          asked={panelAsked}
          newKeys={panelNewKeys}
          done={panelDone}
          doneLoading={doneSnap.list === null && doneSnap.error === null}
          teamTodo={panelTeamKey ? teamSnap.item : null}
          teamLoading={teamSnap.loading || (teamSnap.item === null && teamSnap.error === null)}
          order={order}
          message={message}
          isError={isError}
          draft={draft}
          setDraft={setDraft}
          busy={busy}
          canEdit={canChange}
          canTick={canTick}
          me={me}
          team={todos.team}
          canUsePersonal={todos.canUsePersonal}
          canAddOpen={todos.canAddOpen}
          canAttach={todos.canAttach}
          canUpload={todos.canUpload}
          canUpdate={todos.canUpdate === true}
          canLink={todos.canLink === true}
          onUpdate={addUpdate}
          onAskedUpdate={addAskedUpdate}
          onHandBack={handBack}
          typedDrafts={typedDrafts}
          onStatus={setMessage}
          startPersonal={tab === 'mine' && active.scope === 'personal'}
          startProject={project ?? ''}
          onEdit={(t) => {
            setMessage('');
            setDraft(draftOf(t));
            shellDispatch({ type: 'set-todo-mode', mode: 'edit' });
          }}
          onCancelEdit={() => {
            setMessage('');
            shellDispatch({ type: 'set-todo-mode', mode: 'read' });
          }}
          onSave={save}
          onTick={tick}
          onDone={finishPanel.done}
          onDelete={finishPanel.remove}
          onAdd={(a, s) => void add(a, s)}
          onFilesChanged={filesChanged}
          onCancelAdd={() => {
            // A typed title asks first (the shell holds the close); the focus goes back when the panel shuts.
            setMessage('');
            shellDispatch({ type: 'close-todo' });
          }}
        />
      ) : null}
    </div>
  );
}
