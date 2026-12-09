import type { DayEntryView, WorkItemOption } from '../../../../shared/time-contract.ts';
import { Icon } from '../../shell/Icon.tsx';
import { useStore } from '../../store.tsx';
import { Duration } from './Duration.tsx';
import {
  certaintyWords,
  chatTitleWords,
  DESCRIPTION_PLACEHOLDER,
  DONE_WORDS,
  endClock,
  isDone,
  londonClock,
  openChatLabel,
  sourceWords,
} from './words.ts';

/** The work item's name for a row or a total; null when nothing is chosen. */
export function workItemName(id: string | null, items: readonly WorkItemOption[]): string | null {
  if (!id) return null;
  return items.find((i) => i.id === id)?.name ?? null;
}

/**
 * One entry of the day. The row's main button opens the edit panel; beside it (never inside it), an entry from
 * a chat Cortex still lists has a button that opens that chat in the drawer (plan decision A).
 */
export function EntryRow({
  entry,
  items,
  current,
  onOpen,
}: {
  entry: DayEntryView;
  items: readonly WorkItemOption[];
  current: boolean;
  onOpen: () => void;
}) {
  const { openPast } = useStore();
  const v = entry.values;
  const chatId = entry.chatId;
  const start = londonClock(v.startAt);
  const end = endClock(v.startAt, v.minutes);
  const name = workItemName(v.workItemId, items);
  const certainty = certaintyWords(entry.certainty);
  const description = v.description.trim();
  const done = isDone(entry);
  // The work item is named only once there is one; an empty slot is left to the day's "need attention" line.
  const itemWords = entry.workItemClosed
    ? 'Work item no longer listed'
    : (name ?? (v.workItemId ? 'Work item not loaded' : null));
  // Only "Billable" is said: not billable is the quiet default. Where a chat row came from: its place's name,
  // or "Cortex chat" only when there's no chat button to say it.
  const fromChat = entry.evidence !== null;
  // A timer or Log time entry keeps its project too (plan 2026-12-09-cortex-projects-in-toolbox, decision 9).
  const where = fromChat ? (entry.placeLabel ?? (chatId ? null : entry.evidence)) : entry.placeLabel;
  // A work item added from Cortex has the project's own name: said once, not twice.
  const whereWords = where !== null && where === itemWords ? null : where;
  // "Edited" ends the meta line rather than adding a line of its own (design review, 2026-11-28).
  const editedWords = entry.edited.length > 0 ? 'Edited' : null;
  const meta = [itemWords, v.billable ? 'Billable' : null, whereWords, editedWords].filter(
    (m): m is string => m !== null && m !== '',
  );
  // "Unassigned" says what an empty work item already says; the source says what the evidence line says.
  const showCertainty = certainty !== null && !(entry.certainty === 'unassigned' && v.workItemId === null);
  return (
    <li
      className="line myday-row"
      data-done={done || undefined}
      data-current={current || undefined}
      aria-current={current ? 'true' : undefined}
    >
      <button
        type="button"
        className="myday-open"
        data-focus={`myday:${entry.id}`}
        aria-current={current ? 'true' : undefined}
        onClick={onOpen}
      >
        <span className="myday-time">
          {start && end ? `${start}–${end}` : 'No clock time'}
          <span className="myday-mins">
            <Duration minutes={v.minutes} />
          </span>
        </span>
        {/* A fixed slot, so text lines up either way: empty while to do (a to-do has no tick box), a filled tick when done. */}
        <span className="myday-state" data-done={done || undefined}>
          {done ? (
            <>
              <Icon name="check" size={12} />
              <span className="visually-hidden">{DONE_WORDS}</span>
            </>
          ) : null}
        </span>
        <span className="line-text">
          <span className="line-title">
            {description ? description : <span className="myday-placeholder">{DESCRIPTION_PLACEHOLDER}</span>}
          </span>
          {!description && entry.titleHint ? (
            <span className="myday-hint">{chatTitleWords(entry.titleHint)}</span>
          ) : null}
          <span className="line-meta">
            {meta.map((m, i) => (
              <span key={m}>
                {i > 0 ? (
                  <span className="myday-sep" aria-hidden="true">
                    {' · '}
                  </span>
                ) : null}
                {m}
              </span>
            ))}
          </span>
          <span className="myday-chips">
            {entry.evidence ? null : (
              <span className="chip">{sourceWords(entry.source, entry.fromToolbox)}</span>
            )}
            {showCertainty ? (
              entry.certainty === 'suggested' ? (
                <span className="badge" data-tone="warn">
                  {certainty}
                </span>
              ) : (
                <span className="chip">{certainty}</span>
              )
            ) : null}
            {entry.missing ? (
              <span className="badge" data-tone="warn">
                No longer found
              </span>
            ) : null}
            {entry.workItemClosed ? (
              <span className="badge" data-tone="warn">
                Closed in Toolbox
              </span>
            ) : null}
          </span>
          {entry.problems.map((p) => (
            <span className="error myday-problem" key={p}>
              {p}
            </span>
          ))}
        </span>
      </button>
      {chatId ? (
        <button
          type="button"
          className="icon-btn myday-chat"
          aria-label={openChatLabel(entry.titleHint)}
          data-tip="Open the chat"
          onClick={() => void openPast(chatId, { in: 'drawer' })}
        >
          <Icon name="chat" size={16} />
        </button>
      ) : null}
    </li>
  );
}
