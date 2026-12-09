import { useEffect, useId, useRef, useState } from 'react';
import { isRestricted } from '../../../shared/project-visibility.ts';
import type { ProjectKey } from '../../../shared/projects-contract.ts';
import type { WorkItemOption } from '../../../shared/time-contract.ts';
import { topLevel } from '../apps/my-day/workItems.ts';
import { Confirm } from '../shell/Confirm.tsx';
import { useProjects } from '../state/projects.ts';
import { useStore } from '../store.tsx';
import { time } from './store.ts';

const MAX_NAMED = 6;

/** "A", "A and B", "A, B and C". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The top-level work items Toolbox already has for a client (names compared ignoring case), A to Z. */
export function existingFor(items: readonly WorkItemOption[], clientName: string): string[] {
  const wanted = clientName.trim().toLowerCase();
  if (!wanted) return [];
  return topLevel(items)
    .filter((i) => i.clientName?.trim().toLowerCase() === wanted)
    .map((i) => i.name)
    .sort((a, b) => a.localeCompare(b, 'en-GB', { sensitivity: 'base' }));
}

/** "Toolbox already has these for Acme: A, B and C." with at most six names, then "and N more". */
export function alreadyHas(clientName: string, names: readonly string[]): string {
  const shown = names.slice(0, MAX_NAMED);
  const more = names.length - shown.length;
  const list = more > 0 ? `${shown.join(', ')} and ${more} more` : joinNames(shown);
  return `Toolbox already has these for ${clientName}: ${list}.`;
}

/**
 * "Add to Toolbox" for a Cortex project with no work item (plan 2026-12-09-cortex-projects-in-toolbox, decisions
 * 9 and 13), shared by the Log time and Start timer form and My day's entry panel. The parent says when it is
 * `eligible` and whether a work item is `picked`; it stays mounted so the answer's message outlives the add.
 *
 * A restricted project is never sent to Toolbox (decision 6), so where Add would be offered for one, a line says
 * why instead. The project's card decides that; `blocked` is for a parent whose `eligible` already left
 * restricted projects out (My day, where the server works it out). A parent that passes no `blocked` has had no
 * such check, so the button waits for the projects list: it is never shown and then swapped for the line.
 */
export function AddToToolbox({
  project,
  eligible,
  blocked,
  picked,
  items,
  fallbackTitle,
  onAdded,
}: {
  project: ProjectKey | null;
  eligible: boolean;
  /** Add would be offered but for the restricted check. Absent: the parent hasn't checked, so the card decides. */
  blocked?: boolean;
  picked: boolean;
  items: readonly WorkItemOption[];
  /** Used when the projects list hasn't the card (a label the screen already has). */
  fallbackTitle?: string | null;
  /**
   * Called with the new work item's id and the item itself (null if the answer's list hasn't it), so the form can
   * select it, set what follows from its kind, and move focus to its Work item field.
   */
  onAdded: (workItemId: string, item: WorkItemOption | null) => void;
}) {
  const { list } = useProjects();
  const { boot } = useStore();
  const hintId = useId();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!asking && refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
  }, [asking]);

  const card = project ? list?.projects.find((p) => p.key === project) : undefined;
  const title = card?.title || fallbackTitle || project?.split('/').pop() || 'This project';
  const clientName = card?.client ? (boot?.clients.find((c) => c.slug === card.client)?.name ?? null) : null;
  const names = clientName ? existingFor(items, clientName) : [];

  const confirm = async () => {
    if (!project || busy) return;
    // The confirm stays open, busy, while the add runs, so focus has somewhere to be (design system, Confirm).
    setBusy(true);
    setError('');
    try {
      const answer = await time.addProject(project);
      if (!mounted.current) return;
      setMessage(answer.message);
      setAsking(false);
      onAdded(answer.workItemId, answer.workItems.items.find((w) => w.id === answer.workItemId) ?? null);
    } catch (err) {
      if (mounted.current) {
        setError(err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.');
        // Back to the button, with the reason beneath it.
        refocus.current = true;
        setAsking(false);
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const restricted = card !== undefined && isRestricted(card);
  const decided = blocked !== undefined || list !== null;
  const show = eligible && decided && !restricted && !picked && !message;
  const explain = (eligible || blocked === true) && restricted && !picked && !message;
  return (
    <>
      {show ? (
        <>
          <p className="hint" id={hintId}>
            Cortex has no work item for {title} yet. Pick one above if it's already in Toolbox, or add it
            below.
          </p>
          {asking ? (
            <Confirm
              label="Add to Toolbox"
              text={
                <>
                  Add {title} to Toolbox? It's shared: everyone's time on this project goes to it unless
                  they've picked another. Only a Toolbox admin can remove it.
                  {names.length > 0 && clientName ? ` ${alreadyHas(clientName, names)}` : ''}
                </>
              }
              action="Add to Toolbox"
              safe="Cancel"
              variant="primary"
              busy={busy}
              busyAction="Adding"
              onConfirm={() => void confirm()}
              onCancel={() => {
                refocus.current = true;
                setAsking(false);
              }}
            />
          ) : (
            <div className="timelog-actions">
              <button
                ref={button}
                type="button"
                className="btn"
                data-size="small"
                aria-describedby={hintId}
                onClick={() => setAsking(true)}
              >
                Add to Toolbox
              </button>
            </div>
          )}
        </>
      ) : null}
      {explain ? (
        <p className="hint">
          {title} is restricted, so it can't be added to Toolbox, where everyone would see its name. Pick a
          work item above, or ask a Toolbox admin.
        </p>
      ) : null}
      {/* In the page before the words arrive, so a screen reader hears them; only where Add is offered. */}
      {(eligible && !restricted) || message ? (
        <p className={message ? 'hint' : 'visually-hidden'} role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
