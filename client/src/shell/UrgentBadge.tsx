/**
 * The "Urgent" badge on a task row (project picking R2): a standard `.badge` in the red tone, so it never relies on
 * colour alone. `outside` names the Working on setting the row is outside of; it is said only to screen readers,
 * which hear "Urgent, outside Acme". Point the row's title button at `id` (aria-describedby).
 */
export function UrgentBadge({ id, outside }: { id?: string; outside: string | null }) {
  return (
    <span className="badge todo-urgent" data-tone="bad" id={id}>
      Urgent
      {outside ? <span className="visually-hidden">, outside {outside}</span> : null}
    </span>
  );
}
