import type { WorkItemOption } from '../../../../shared/time-contract.ts';
import { projectGroups } from './workItems.ts';

/**
 * The projects as `<option>`s, grouped by client in `<optgroup>`s (clients A to Z, "No client" last, projects A to Z).
 * With no client names at all, a flat list. `items` is the whole list; `projects` is its top level.
 */
export function ProjectOptions({
  projects,
  items,
}: {
  projects: readonly WorkItemOption[];
  items: readonly WorkItemOption[];
}) {
  const option = (w: WorkItemOption) => (
    <option key={w.id} value={w.id}>
      {w.name}
    </option>
  );
  return (
    <>
      {projectGroups(projects, items).map((g) =>
        g.label === null ? (
          g.entries.map(option)
        ) : (
          <optgroup key={g.key} label={g.label}>
            {g.entries.map(option)}
          </optgroup>
        ),
      )}
    </>
  );
}
