import { useRef, useState } from 'react';
import { todoChatProject } from '../state/chat-project.ts';
import { useProjects } from '../state/projects.ts';
import { LogTimeForm, TimeButtons, TimeLogged } from './LogTime.tsx';

/**
 * Log time and Start timer on a task card (the task panel). Renders nothing for anyone who isn't an owner or
 * scout, or while Toolbox isn't connected. Mounted with the task's key, so another task starts clean.
 */
export function TodoTime({
  todo,
  onDirty,
}: {
  todo: { key: string; title: string; projectMatch?: Parameters<typeof todoChatProject>[0]['projectMatch'] };
  /** Typed in the form and not saved: the panel asks "Discard your changes?" before it closes. */
  onDirty: (dirty: boolean) => void;
}) {
  const { list } = useProjects();
  const [logging, setLogging] = useState(false);
  const logRef = useRef<HTMLButtonElement>(null);
  const spot = {
    at: `task:${todo.key}`,
    project: todoChatProject(todo, list?.projects),
    taskId: todo.key,
    title: todo.title,
  };
  return (
    <div className="timelog-block" data-testid="todo-time">
      <div className="timelog-buttons">
        <TimeButtons spot={spot} logging={logging} onLog={() => setLogging((x) => !x)} logRef={logRef} />
      </div>
      <TimeLogged at={spot.at} />
      {logging ? (
        <LogTimeForm
          spot={spot}
          hold="panel"
          onDirty={onDirty}
          onClose={() => {
            setLogging(false);
            requestAnimationFrame(() => logRef.current?.focus({ preventScroll: true }));
          }}
        />
      ) : null}
    </div>
  );
}
