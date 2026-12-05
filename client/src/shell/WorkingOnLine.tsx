import type { ReactNode } from 'react';
import { type ShowAllPlace, useShowAll } from '../state/place-fit.ts';

/**
 * The one line that says a place is narrowed by Working on, with one quiet action beside it: "{label} only ·
 * Clear" (task cards, libraries) or "{label} only · Show all" (meetings, chats). `variant="library"` keeps the
 * libraries' own markup (a `lib-note`); everywhere else it is a card hint.
 */
export function WorkingOnLine({
  text,
  action,
  variant = 'card',
}: {
  /** "Acme only", "Acme only, plus urgent tasks", "Showing all", "Outside Working on". */
  text: string;
  action?: {
    label: string;
    /** The accessible name when it says more than the label ("Clear Acme", "Show all meetings"). */
    name?: string;
    /** For moving the keyboard to it after the press that brings it. */
    id?: string;
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  };
  variant?: 'card' | 'library';
}): ReactNode {
  const button = action ? (
    <button
      type="button"
      className="btn"
      data-variant="quiet"
      data-size="small"
      aria-label={action.name}
      id={action.id}
      onClick={action.onClick}
    >
      {action.label}
    </button>
  ) : null;
  if (variant === 'library') {
    return (
      <p className="lib-note lib-working-on">
        {text}
        {button ? <> · {button}</> : null}
      </p>
    );
  }
  return (
    <p className="hint home-narrowed working-on-line">
      <span className="home-narrowed-text">{text}</span>
      {button ? <span aria-hidden="true">·</span> : null}
      {button}
    </p>
  );
}

/**
 * The line for a place that narrows with a "Show all" (Home's Meetings and Recent chats, the Chats drawer's Earlier
 * tab). Narrowed: "{label} only{extra} · Show all" (just the words when nothing is hidden, so there is nothing to
 * show). Showing all: "Showing all {noun} · Back to {project title}" (the client when Working on is a client alone;
 * the button's name carries the full label). The press is per place and lasts until Working on changes
 * (state/place-fit.ts). The button keeps its place, so the keyboard stays on it.
 */
export function ShowAllLine({
  place,
  noun,
  label,
  title,
  extra = '',
  anyHidden = true,
  variant,
}: {
  place: ShowAllPlace;
  /** What the place lists, plural: "meetings", "chats". */
  noun: string;
  /** Working on's words. */
  label: string;
  /** The project's own title when Working on is a project: the short words on the Back button. */
  title?: string;
  /** Appended to "{label} only", e.g. ", plus calls now or soon". */
  extra?: string;
  /** False when narrowing hides nothing: the line keeps its words and loses the Show all button. */
  anyHidden?: boolean;
  /** `library` for the libraries' own markup (Projects); the default is a card hint. */
  variant?: 'card' | 'library';
}): ReactNode {
  const [all, setAll] = useShowAll(place);
  return all ? (
    <WorkingOnLine
      variant={variant}
      text={`Showing all ${noun}`}
      action={{
        label: `Back to ${title ?? label}`,
        name: `Back to ${label}`,
        onClick: () => setAll(false),
      }}
    />
  ) : (
    <WorkingOnLine
      variant={variant}
      text={`${label} only${extra}`}
      action={
        anyHidden ? { label: 'Show all', name: `Show all ${noun}`, onClick: () => setAll(true) } : undefined
      }
    />
  );
}
