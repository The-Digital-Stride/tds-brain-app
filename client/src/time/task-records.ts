import { useEffect } from 'react';
import { TASK_OPEN_DWELL_MS } from '../../../shared/time-contract.ts';
import { api } from '../api.ts';
import { useTimeAllowed } from './access.ts';
import { time } from './store.ts';

/**
 * The task panel calls this with the task on show (a project task's file name) or null. For an owner or scout, a
 * task that stays on show for TASK_OPEN_DWELL_MS is noted once as opened (plan 2026-12-10-task-records-in-my-day,
 * decision 6): stepping past a task leaves no record. A failure is swallowed: My day must never get in the way of
 * reading a task. Nothing is sent for anyone else (the server would answer 404).
 */
export function useNoteTaskOpened(taskId: string | null): void {
  const allowed = useTimeAllowed();
  useEffect(() => {
    if (!allowed || taskId === null) return;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          await api.timeNoteTask({ taskId, how: 'opened' });
        } catch {
          // Best effort.
        }
        time.refreshMyDay();
      })();
    }, TASK_OPEN_DWELL_MS);
    return () => clearTimeout(timer);
  }, [allowed, taskId]);
}
