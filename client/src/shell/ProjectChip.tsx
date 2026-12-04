/**
 * A task row's project as a chip: pressing it opens that project's page (Release 2: Working on is the one project
 * filter, so a chip no longer filters). Only a task in a known project gets one.
 */
/** `short` is what shows (the full `label` names it and shows as its tip, for a cut-off pill). */
export function ProjectChip({ label, short, onPick }: { label: string; short?: string; onPick: () => void }) {
  return (
    <button
      type="button"
      className="chip todo-place"
      aria-label={`Open project: ${label}`}
      data-tip={`Open ${label}`}
      onClick={onPick}
    >
      <span className="todo-place-text">{short ?? label}</span>
    </button>
  );
}
