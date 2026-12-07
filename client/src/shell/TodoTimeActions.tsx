import { useEffect, useRef, useState } from 'react';
import { todoChatProject } from '../state/chat-project.ts';
import { useProjects } from '../state/projects.ts';
import { useTimeAllowed, useTimeVisible } from '../time/access.ts';
import { LogTimeForm, TimeLogged } from '../time/LogTime.tsx';
import { time, useTime } from '../time/store.ts';
import { Icon } from './Icon.tsx';

const LABEL_MAX = 200;

/**
 * Log time and Start timer for the task panel's action row: two buttons side by side, in the order the project
 * page and My day show them (`TimeButtons`). Log time opens the Log time form above the footer and closes it
 * again (shown only to owners and scouts, and only while Toolbox is connected). The form's focus goes back to
 * the Log time button when it closes.
 */
export function useTodoTime(
  todo: { key: string; title: string; projectMatch?: Parameters<typeof todoChatProject>[0]['projectMatch'] },
  onDirty: (dirty: boolean) => void,
) {
  const { list } = useProjects();
  const visible = useTimeVisible();
  const allowed = useTimeAllowed();
  const s = useTime();
  const logRef = useRef<HTMLButtonElement>(null);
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
  const buttons = visible ? (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would bring its own box; this only names the pair.
    <div className="todo-foot-time" role="group" aria-label="Time">
      <button
        type="button"
        className="btn"
        ref={logRef}
        aria-expanded={logging}
        onClick={() => setOpen((o) => (o === todo.key ? null : todo.key))}
      >
        <Icon name="clock" size={14} />
        Log time
      </button>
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
    </div>
  ) : null;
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
              requestAnimationFrame(() => logRef.current?.focus({ preventScroll: true }));
            }}
          />
        ) : null}
      </div>
    ) : null;
  return { buttons, block };
}
