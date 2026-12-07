import { useId, useState } from 'react';
import { ASKED_DONE_DAYS, type AskedTodo, type AskedTodoList } from '../../../shared/contract.ts';
import { dueInWords, isOverdue } from '../format.ts';
import { isUrgent } from '../state/todo-filter.ts';
import { Fold } from './Fold.tsx';
import { ProjectChip } from './ProjectChip.tsx';
import { StateNote } from './StateNote.tsx';
import { UrgentBadge } from './UrgentBadge.tsx';
import { askedMeta, cap, updateWhen } from './words.ts';

/** How the separate "asked of others" request is going. */
export type AskedState = 'loading' | 'loaded' | 'failed';

/** Where an asked to-do belongs, as its row shows it: a project chip that opens its page, else plain words. */
export interface AskedPlace {
  chip: { key: string; label: string; short?: string } | null;
  places: string[];
}

/** An asked task with something new, and the line that says the newest change (`changeLine`). */
export interface AskedUpdate {
  todo: AskedTodo;
  line: { text: string; at: string; more: number };
  /** Opened this visit and nothing newer since: the row stays, without its dot. */
  seen?: boolean;
}

/** The order previous and next walk in this tab: the updated ones first, then waiting, then done. */
export function askedOrder(list: AskedTodoList | null, updatedKeys: readonly string[] = []): string[] {
  if (!list) return [];
  const skip = new Set(updatedKeys);
  return [...updatedKeys, ...[...list.waiting, ...list.done].map((t) => t.key).filter((k) => !skip.has(k))];
}

function AskedRow({
  todo,
  open,
  onOpen,
  place,
  onProject,
  line,
  seen,
  outside,
}: {
  todo: AskedTodo;
  /** Shown only because it is urgent: the Working on label it is outside of (for screen readers). */
  outside?: string | null;
  /** Set in the Updated fold: the same dot as a new row, and the newest change. */
  line?: AskedUpdate['line'];
  /** The row's change has been seen this visit: no dot. */
  seen?: boolean;
  open: boolean;
  onOpen: (t: AskedTodo) => void;
  place: AskedPlace | null;
  onProject?: (key: string) => void;
}) {
  const due = todo.due ? dueInWords(todo.due) : '';
  const chip = onProject ? (place?.chip ?? null) : null;
  const places = chip ? [] : (place?.places ?? []);
  // A finished task is never marked: Urgent is about what is still to do.
  const urgent = todo.state === 'waiting' && isUrgent(todo);
  const urgentId = useId();
  return (
    <li className="todo" data-panel-open={open ? 'true' : undefined}>
      <div className="todo-main">
        {line && !seen ? <span className="dot todo-new" data-new="true" aria-hidden="true" /> : null}
        <span className="line-text">
          {line && !seen ? <span className="visually-hidden">Updated. </span> : null}
          <button
            type="button"
            className="line-title todo-open"
            data-panel-for={todo.key}
            aria-haspopup="dialog"
            aria-describedby={urgent ? urgentId : undefined}
            onClick={() => onOpen(todo)}
          >
            {todo.title}
          </button>
        </span>
      </div>
      {line ? (
        <p className="line-meta todo-changed">
          {line.text}
          {updateWhen(line.at) ? ` · ${updateWhen(line.at)}` : ''}
          {line.more > 0 ? ` and ${line.more} more` : ''}
        </p>
      ) : null}
      <div className="todo-foot">
        {urgent ? <UrgentBadge id={urgentId} outside={outside ?? null} /> : null}
        <span className="line-meta todo-meta">
          <span className="todo-meta-item">{askedMeta(todo)}</span>
          {due && todo.state === 'waiting' ? (
            <span className="todo-meta-item">
              <span className="todo-sep"> · </span>
              <span
                className={todo.state === 'waiting' && todo.due && isOverdue(todo.due) ? 'late' : undefined}
              >
                {cap(due)}
              </span>
            </span>
          ) : null}
        </span>
        {chip || places.length > 0 ? (
          <div className="todo-end">
            <span className="todo-where">
              {chip && onProject ? (
                <ProjectChip label={chip.label} short={chip.short} onPick={() => onProject(chip.key)} />
              ) : (
                <span className="line-meta todo-where-text">{places.join(' · ')}</span>
              )}
            </span>
          </div>
        ) : null}
      </div>
    </li>
  );
}

/**
 * The Asked tab: to-dos you passed on or added for someone else. Read only. It leads with one quiet line, then
 * two folds (plan 2026-11-16-asked-of-others, decision 1).
 */
export function AskedList({
  list,
  filteredBy = null,
  placeOf,
  onProject,
  outside,
  updated = [],
  showUpdated = 0,
  onMarkSeen,
  state,
  onRetry,
  openKey,
  onOpen,
}: {
  list: AskedTodoList | null;
  /** The drawer's filter, named ("Acme · Website"), while one is on: `list` is already narrowed to it. */
  filteredBy?: string | null;
  /** Where each row belongs, as the other tabs show it. Without it, rows don't say. */
  placeOf?: (t: AskedTodo) => AskedPlace;
  /** Opens a row's project page; absent while Working on holds a project (every row is in it). */
  onProject?: (key: string) => void;
  /** The Working on label an urgent row is outside of, or null: only for screen readers. */
  outside?: (t: AskedTodo) => string | null;
  /** The tasks with a change since the person looked (waiting and done), newest first: shown at the top. */
  updated?: AskedUpdate[];
  /** Counts presses of "Show" on the drawer's news line: each one opens the Updated fold again. */
  showUpdated?: number;
  /** "Mark all as seen" on the Updated fold. */
  onMarkSeen?: () => void;
  state: AskedState;
  onRetry: () => void;
  openKey: string | null;
  onOpen: (t: AskedTodo) => void;
}) {
  // The folds are held here so the panel's to-do can be kept in view: moving the panel (previous, next, global
  // search) to a row in a closed fold opens that fold, so closing the panel returns focus to the row.
  const [folds, setFolds] = useState({ updated: true, waiting: true, done: false });
  const [seenShow, setSeenShow] = useState(showUpdated);
  if (seenShow !== showUpdated) {
    setSeenShow(showUpdated);
    if (!folds.updated) setFolds({ ...folds, updated: true });
  }
  const [seenKey, setSeenKey] = useState<string | null>(null);
  if (seenKey !== openKey) {
    setSeenKey(openKey);
    const side =
      !openKey || !list
        ? null
        : updated.some((u) => u.todo.key === openKey)
          ? 'updated'
          : list.waiting.some((t) => t.key === openKey)
            ? 'waiting'
            : list.done.some((t) => t.key === openKey)
              ? 'done'
              : null;
    if (side && !folds[side]) setFolds({ ...folds, [side]: true });
  }
  const intro = (
    <p className="todo-note asked-intro">Asked of others: tasks you passed on or added for someone.</p>
  );
  if (!list) {
    return (
      <>
        {intro}
        {state === 'failed' ? (
          <p className="dock-empty asked-retry" role="status">
            Couldn't load these.{' '}
            <button type="button" className="btn" data-size="small" onClick={onRetry}>
              Try again
            </button>
          </p>
        ) : (
          <StateNote kind="loading" />
        )}
      </>
    );
  }
  const updatedKeys = new Set(updated.map((u) => u.todo.key));
  const waiting = list.waiting.filter((t) => !updatedKeys.has(t.key));
  const finished = list.done.filter((t) => !updatedKeys.has(t.key));
  const rows = (items: AskedTodo[]) => (
    <ul className="drawer-list">
      {items.map((t) => (
        <AskedRow
          key={t.key}
          todo={t}
          open={openKey === t.key}
          onOpen={onOpen}
          place={placeOf ? placeOf(t) : null}
          onProject={onProject}
          outside={outside ? outside(t) : null}
        />
      ))}
    </ul>
  );
  return (
    <>
      {intro}
      {list.historyRead ? null : (
        <p className="todo-note asked-partial">
          Only tasks passed on in the app or by Claude are listed: the git history couldn't be read.
        </p>
      )}
      {state === 'failed' ? (
        <p className="todo-note asked-retry" role="status">
          Couldn't refresh this list.{' '}
          <button type="button" className="btn" data-size="small" onClick={onRetry}>
            Try again
          </button>
        </p>
      ) : null}
      {updated.length > 0 ? (
        <Fold
          title="Updated"
          count={updated.length}
          open={folds.updated}
          onToggle={(o) => setFolds((f) => ({ ...f, updated: o }))}
          action={
            onMarkSeen ? (
              <button
                type="button"
                className="btn"
                data-variant="quiet"
                data-size="small"
                onClick={onMarkSeen}
              >
                Mark all as seen
              </button>
            ) : undefined
          }
        >
          <ul className="drawer-list">
            {updated.map(({ todo, line, seen }) => (
              <AskedRow
                key={todo.key}
                todo={todo}
                line={line}
                seen={seen}
                open={openKey === todo.key}
                onOpen={onOpen}
                place={placeOf ? placeOf(todo) : null}
                onProject={onProject}
                outside={outside ? outside(todo) : null}
              />
            ))}
          </ul>
        </Fold>
      ) : null}
      {/* A side whose tasks are all in Updated has nothing left to list. */}
      {waiting.length === 0 && list.waiting.length > 0 ? null : (
        <Fold
          title="Waiting"
          count={waiting.length}
          open={folds.waiting}
          onToggle={(o) => setFolds((f) => ({ ...f, waiting: o }))}
        >
          {waiting.length === 0 ? (
            <p className="dock-empty">
              {filteredBy
                ? `Nothing in ${filteredBy} is waiting.`
                : "Nothing you've asked of others is waiting."}
            </p>
          ) : (
            rows(waiting)
          )}
        </Fold>
      )}
      {/* Reads "Done in the last 60 days" (the help page quotes it, so keep both in step). */}
      {finished.length === 0 && list.done.length > 0 ? null : (
        <Fold
          title={`Done in the last ${ASKED_DONE_DAYS} days`}
          count={finished.length}
          open={folds.done}
          onToggle={(o) => setFolds((f) => ({ ...f, done: o }))}
        >
          {finished.length === 0 ? (
            <p className="dock-empty">
              {filteredBy
                ? `Nothing in ${filteredBy} was finished recently.`
                : "Nothing you've asked of others was finished recently."}
            </p>
          ) : (
            rows(finished)
          )}
        </Fold>
      )}
    </>
  );
}
