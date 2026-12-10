// What the brain says about one open TDS task, for task records in My day (plan
// docs/plans/2026-12-10-task-records-in-my-day.md, decision 5). Only the task's file name comes from the browser;
// the title and the project are read here, through the reader the app already uses for one task, which applies the
// task rule for hidden projects. Read only. Anything unexpected is "no task": nothing is noted.
import type { Identity, TeamTodo } from '../../shared/contract.ts';
import { matchedKey } from '../../shared/projects.ts';
import type { ProjectCard } from '../../shared/projects-contract.ts';
import type { TaskFacts } from '../../shared/time-contract.ts';

export interface TaskFactsDeps {
  brain: {
    teamTodo?: (id: string, identity: Identity) => Promise<TeamTodo | null>;
    identity(): Promise<Identity>;
    projectsIndex?: () => Promise<{ byKey(key: string): ProjectCard | null }>;
  };
}

export function createTaskFacts(deps: TaskFactsDeps): (taskId: string) => Promise<TaskFacts | null> {
  return async (taskId) => {
    try {
      const { brain } = deps;
      if (!brain.teamTodo) return null;
      const task = await brain.teamTodo(taskId, await brain.identity());
      if (!task) return null;
      // Only a 'key' or 'legacy' match names a project; a loose label or no match is no project.
      const key = matchedKey(task.projectMatch);
      let project: string | null = null;
      if (key !== null && brain.projectsIndex) {
        const card = (await brain.projectsIndex()).byKey(key);
        if (card && card.space !== 'personal' && !card.archived) project = key;
      }
      return { title: task.title, project };
    } catch {
      return null;
    }
  };
}
