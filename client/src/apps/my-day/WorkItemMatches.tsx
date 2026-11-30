import type { WorkItemOption } from '../../../../shared/time-contract.ts';
import { fullName, type MatchProject, matchGroups } from './workItems.ts';

/**
 * Search results as Client, Project, Task. Each client is a labelled group (a heading, not a button); its projects
 * are A to Z with their tasks indented under them. Only projects and tasks can be picked.
 */
export function WorkItemMatches({
  matches,
  items,
  onPick,
}: {
  matches: readonly WorkItemOption[];
  items: readonly WorkItemOption[];
  onPick: (id: string) => void;
}) {
  const row = (r: MatchProject) => (
    <li key={r.project.id}>
      {r.selectable ? (
        <button type="button" className="myday-match" onClick={() => onPick(r.project.id)}>
          {r.project.name}
        </button>
      ) : (
        <span className="myday-match-project">{r.project.name}</span>
      )}
      {r.tasks.length > 0 ? (
        <ul className="myday-match-tasks">
          {r.tasks.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className="myday-match"
                aria-label={fullName(t, items)}
                onClick={() => onPick(t.id)}
              >
                {t.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
  return (
    <ul className="myday-matches" aria-label="Matches">
      {matchGroups(matches, items).map((g) =>
        g.label === null ? (
          g.entries.map(row)
        ) : (
          <li key={g.key}>
            <fieldset className="myday-match-group">
              <legend className="myday-match-client">{g.label}</legend>
              <ul className="myday-match-projects">{g.entries.map(row)}</ul>
            </fieldset>
          </li>
        ),
      )}
    </ul>
  );
}
