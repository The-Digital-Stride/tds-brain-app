import { useEffect, useRef, useState } from 'react';
import type { TaskRecordView } from '../../../../shared/time-contract.ts';
import { Icon } from '../../shell/Icon.tsx';
import { ShowMore } from '../../shell/ShowMore.tsx';
import { useTimeVisible } from '../../time/access.ts';
import { LogTimeForm } from '../../time/LogTime.tsx';
import { time, useTime } from '../../time/store.ts';
import { myDay, useMyDay } from './store.ts';
import {
  ADD_TIME,
  addTimeLabel,
  removeTaskLabel,
  TASK_NOUN,
  TASK_REMOVE_TIP,
  TASKS_NO_TIME_HEADING,
  taskRecordMeta,
  taskRemovedWords,
} from './words.ts';

/** `TimeSpot.at` of a form opened from a row here: only this card's forms use it. */
const SPOT_PREFIX = 'my-day-task:';
/** Rows shown before "Show N more tasks" (a busy day must not bury the Totals). */
const ROW_LIMIT = 5;

/**
 * The line that says time went onto a task from this card, or that a task was removed from it. The row has gone by then, so the line lives here,
 * in a status region that is always on the sheet (the one place a screen reader is told once).
 */
/**
 * Leaving My day takes the line with it, so it isn't read out again on the next visit. Held by the sheet, not by
 * `TaskLogged`: that sits with the day, and a day that fails to load again just after a save must not lose the
 * line (it would look as if nothing was saved).
 */
export function useClearTaskLoggedOnLeave(): void {
  useEffect(
    () => () => {
      if (time.get().logged?.at.startsWith(SPOT_PREFIX)) time.setLogged(null);
    },
    [],
  );
}

export function TaskLogged() {
  const s = useTime();
  const text = s.logged?.at.startsWith(SPOT_PREFIX) ? s.logged.text : '';
  return (
    <div className="myday-live" role="status">
      {text ? <p className="timelog-done">{text}</p> : null}
    </div>
  );
}

/**
 * "Tasks with no time yet": the project tasks opened or added on this day that have no time on them. A line is a
 * prompt, not time: Add time opens the Log time form under it; once time is saved the line gives way to the entry.
 * Always mounted (it draws nothing without records) so focus can still be placed when the last line goes.
 */
export function TaskRecords({ records, workDate }: { records: readonly TaskRecordView[]; workDate: string }) {
  const s = useMyDay();
  const visible = useTimeVisible();
  const card = useRef<HTMLElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  // One form at a time, held by task.
  const [open, setOpen] = useState<string | null>(null);
  // A line is going (saved or removed): where focus goes once it has. Null when nothing is pending.
  // `removed` holds the title of a line taken off with Remove, so the status line can say so once it has gone.
  const [leaving, setLeaving] = useState<{ taskId: string; index: number; removed?: string } | null>(null);
  const [all, setAll] = useState(false);

  const ids = records.map((r) => r.taskId).join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ids` stands for the list; `records` is read when it changes.
  useEffect(() => {
    if (!leaving) return;
    const gone = !records.some((r) => r.taskId === leaving.taskId);
    if (!gone) {
      // The change failed or the day has been read again with the line still there: nothing to move.
      if (s.dayState === 'ready' && !s.busy) setLeaving(null);
      return;
    }
    setLeaving(null);
    if (leaving.removed !== undefined) {
      time.setLogged({ at: `${SPOT_PREFIX}${leaving.taskId}`, text: taskRemovedWords(leaving.removed) });
    }
    const next = records[leaving.index] ?? records[leaving.index - 1];
    const target = next
      ? card.current?.querySelector<HTMLElement>(`[data-task-row="${CSS.escape(next.taskId)}"] button`)
      : document.querySelector<HTMLElement>('[data-focus="myday:add"]');
    target?.focus({ preventScroll: true });
  }, [ids, leaving, s.dayState, s.busy]);

  // The day on show changed under an open form (another day, or the line went elsewhere): close it.
  useEffect(() => {
    setOpen((o) => (o !== null && records.some((r) => r.taskId === o) ? o : null));
  }, [records]);

  if (records.length === 0) return null;

  const close = (taskId: string, index: number, at: string) => {
    // Saved when the form recorded its success line against this spot; Cancel leaves none.
    const saved = time.get().logged?.at === at;
    setOpen(null);
    requestAnimationFrame(() => buttons.current.get(taskId)?.focus({ preventScroll: true }));
    if (saved) setLeaving({ taskId, index });
  };
  const remove = (taskId: string, index: number, title: string) => {
    if (s.busy) return;
    time.setLogged(null);
    setLeaving({ taskId, index, removed: title });
    void myDay.removeTaskRecord(taskId);
  };
  const rows = all ? records : records.slice(0, ROW_LIMIT);

  return (
    <section className="card myday-tasks" aria-labelledby="myday-tasks-h" ref={card}>
      <div className="card-head">
        <h3 id="myday-tasks-h">{TASKS_NO_TIME_HEADING}</h3>
        <span className="count">{records.length}</span>
      </div>
      <ul className="lib-list">
        {rows.map((r, i) => {
          const at = `${SPOT_PREFIX}${r.taskId}`;
          const meta = taskRecordMeta(r);
          return (
            <li className="line myday-task" key={r.taskId} data-task-row={r.taskId}>
              <div className="myday-task-main">
                <span className="line-text">
                  <span className="line-title">{r.title}</span>
                  <span className="line-meta">
                    {meta.map((m, j) => (
                      <span key={m}>
                        {j > 0 ? (
                          <span className="myday-sep" aria-hidden="true">
                            {' · '}
                          </span>
                        ) : null}
                        {m}
                      </span>
                    ))}
                  </span>
                </span>
                {visible ? (
                  <button
                    type="button"
                    className="btn"
                    data-size="small"
                    aria-label={addTimeLabel(r.title)}
                    aria-expanded={open === r.taskId}
                    ref={(el) => {
                      if (el) buttons.current.set(r.taskId, el);
                      else buttons.current.delete(r.taskId);
                    }}
                    onClick={() => {
                      if (open === r.taskId) return setOpen(null);
                      time.setLogged(null);
                      setOpen(r.taskId);
                    }}
                  >
                    <Icon name="clock" size={14} />
                    {ADD_TIME}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={removeTaskLabel(r.title)}
                  data-tip={TASK_REMOVE_TIP}
                  aria-disabled={s.busy || undefined}
                  onClick={() => remove(r.taskId, i, r.title)}
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
              {visible && open === r.taskId ? (
                <LogTimeForm
                  spot={{
                    at,
                    project: r.project,
                    taskId: r.taskId,
                    title: r.title,
                    date: workDate,
                    listedOn: workDate,
                  }}
                  hold="sheet"
                  onClose={() => close(r.taskId, i, at)}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {records.length > ROW_LIMIT ? (
        <p className="myday-more">
          <ShowMore
            expanded={all}
            count={records.length - ROW_LIMIT}
            noun={TASK_NOUN}
            wording="more"
            onToggle={() => setAll((v) => !v)}
          />
        </p>
      ) : null}
    </section>
  );
}
