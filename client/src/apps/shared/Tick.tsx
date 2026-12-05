import type { ItemProps } from './LibraryBrowser.tsx';

/** The checkbox that selects a file (Files: on every tab). Absent when the host has no selection. */
export function Tick({ tick, name }: { tick: ItemProps['tick']; name: string }) {
  if (!tick) return null;
  return (
    <label className="tick-hit lib-tick">
      <input
        type="checkbox"
        className="tick"
        checked={tick.ticked}
        aria-label={`Select ${name}`}
        onChange={tick.onToggle}
      />
    </label>
  );
}
