import { type RefObject, useEffect, useState } from 'react';
import { todoChatProject } from '../state/chat-project.ts';
import { useProjects } from '../state/projects.ts';
import { useTimeAllowed, useTimeVisible } from '../time/access.ts';
import { LogTimeForm, TimeLogged } from '../time/LogTime.tsx';
import { time, useTime } from '../time/store.ts';
import { Icon } from './Icon.tsx';
import type { MenuItem } from './Menu.tsx';

const LABEL_MAX = 200;

/**
 * Start timer and Log time for the task panel's action row. Start timer is a button in the row; Log time is a row
 * in the More menu, which opens the Log time form above the footer (shown only to owners and scouts, and only while
 * Toolbox is connected). The form's focus goes back to the More button when it closes.
 */
export function useTodoTime(
  todo: { key: string; title: string; projectMatch?: Parameters<typeof todoChatProject>[0]['projectMatch'] },
  onDirty: (dirty: boolean) => void,
  moreRef: RefObject<HTMLButtonElement | null>,
) {
  const { list } = useProjects();
  const visible = useTimeVisible();
  const allowed = useTimeAllowed();
  const s = useTime();
  // Held per task, so another task starts with the form closed.
  const [open, setOpen] = useState<string | null>(null);
  const logging = open === todo.key;
  // Another task starts with the form closed: the open state is dropped when the task changes, so going back is clean.
  useEffect(() => {
    setOpen((o) => (o === todo.key ? o : null));
  }, [todo.key]);
  const spot = {
    at: `task:${todo.key}`,
    project: todoChatProject(todo, list?.projects),
    taskId: todo.key,
    title: todo.title,
  };
  const running = s.timer.state !== 'idle';
  const start = () => {
    if (running || s.busy) return;
    void (async () => {
      const ok = await time.start({
        project: spot.project,
        workItemId: null,
        taskId: todo.key,
        label: todo.title.trim().slice(0, LABEL_MAX) || 'Working',
      });
      if (ok) time.setLogged(null);
    })();
  };
  const startButton = visible ? (
    <button
      type="button"
      className="btn"
      aria-disabled={running || s.busy || undefined}
      data-tip={running ? 'A timer is already running. Stop it first.' : undefined}
      data-timer-start="true"
      onClick={start}
    >
      <Icon name="clock" size={14} />
      Start timer
    </button>
  ) : null;
  const logItem: MenuItem | null = visible
    ? { label: 'Log time', icon: 'clock', onSelect: () => setOpen((o) => (o === todo.key ? null : todo.key)) }
    : null;
  const block =
    visible || (allowed && s.connected === false) ? (
      <div className="timelog-block" data-testid="todo-time">
        {visible ? null : (
          <p className="timelog-hint" data-testid="time-connect-hint">
            Connect to Toolbox in My day to log time
          </p>
        )}
        <TimeLogged at={spot.at} />
        {logging ? (
          <LogTimeForm
            spot={spot}
            hold="panel"
            onDirty={onDirty}
            onClose={() => {
              setOpen(null);
              requestAnimationFrame(() => moreRef.current?.focus({ preventScroll: true }));
            }}
          />
        ) : null}
      </div>
    ) : null;
  return { startButton, logItem, block };
}
