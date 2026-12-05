import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AUTO, chatPlaceOptions, NONE } from '../state/chat-project.ts';
import { useProjects } from '../state/projects.ts';
import {
  setWorkingOn,
  useWorkingOn,
  WORKING_ON_ID,
  workingOnNotice,
  workOnProject,
} from '../state/working-on.ts';
import { useStore } from '../store.tsx';
import { Icon } from './Icon.tsx';
import { SearchSelect } from './SearchSelect.tsx';
import type { PickOption } from './search-select.ts';

const ALL = '@all';
const SELECT_ID = 'working-on-select';
const NOTE = 'Narrows Home, Tasks, Files, Projects and Earlier chats. My day and open chats show everything.';

/**
 * Working on, in the top bar of every sheet. An outlined button: target icon, a small "Working on" label, the value
 * ("All work", "Acme" or "Acme · Site rebuild") and a chevron. On, it takes the blue wash, a filled target and a bold
 * name, and an attached ✕ clears it. Pressing it opens a drop-down under the chip (the chip never turns into a box)
 * holding one SearchSelect: All work, then each client followed by its live projects, as Chat for lists them.
 */
export function WorkingOnChip() {
  const { boot } = useStore();
  const clients = boot?.clients ?? [];
  const { list } = useProjects();
  const w = useWorkingOn(clients);
  const said = useSyncExternalStore(workingOnNotice.subscribe, workingOnNotice.get);
  const [picking, setPicking] = useState(false);
  const back = useRef(false);

  const options = useMemo<PickOption[]>(
    () => [
      { value: ALL, label: 'All work' },
      // The same list, in the same order, as Chat for: each client, then "Client · Project" for its projects.
      ...chatPlaceOptions(list?.projects ?? [], clients, w.on.project)
        .filter((o) => o.value !== AUTO && o.value !== NONE)
        // The client alone: "No project" in Chat for, "Whole client" here (the box still shows the client's name).
        .map((o) => (o.value.startsWith('client:') ? { ...o, label: 'Whole client' } : o)),
    ],
    [clients, list, w.on.project],
  );

  // The announcement fades from the page after a few seconds so it is not read again on a re-render.
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => workingOnNotice.clear(), 5000);
    return () => clearTimeout(t);
  }, [said]);

  // Opening: focus the box and open its list. Closing by a pick or Escape: focus goes back to the chip.
  useEffect(() => {
    if (picking) {
      const box = document.getElementById(SELECT_ID);
      box?.focus();
      box?.click();
    } else if (back.current) {
      back.current = false;
      document.getElementById(WORKING_ON_ID)?.focus();
    }
  }, [picking]);

  const choose = (v: string) => {
    back.current = true;
    setPicking(false);
    if (v === ALL) {
      if (w.active) w.clear();
    } else if (v.startsWith('client:')) setWorkingOn({ client: v, project: '' });
    else workOnProject(v.replace(/^project:/, ''));
  };

  const full = `Working on: ${w.label}`;
  // On a narrow sheet the client drops away and the project's title stays (decision 8); the full label is the name.
  const title = w.on.project ? (list?.projects.find((p) => p.key === w.on.project)?.title ?? '') : '';
  const split = title && w.label.endsWith(title) && w.label.length > title.length;
  const popId = useId();
  // Leaving the drop-down (focus moves past it) closes it. The chip itself is not "past": its own press toggles.
  const leave = (e: React.FocusEvent) => {
    const to = e.relatedTarget as Node | null;
    if (e.currentTarget.contains(to) || to === document.getElementById(WORKING_ON_ID)) return;
    setPicking(false);
  };
  return (
    <div className="wo" data-on={w.active || undefined} data-open={picking || undefined}>
      <div className="wo-group">
        <button
          type="button"
          id={WORKING_ON_ID}
          className="wo-btn"
          title={full}
          aria-label={full}
          aria-haspopup="dialog"
          aria-expanded={picking}
          aria-controls={picking ? popId : undefined}
          onClick={() => setPicking((p) => !p)}
        >
          <Icon name="target" size={16} />
          <span className="wo-prefix">Working on</span>
          <span className="wo-label">
            {split ? (
              <>
                <span className="wo-lead">{w.label.slice(0, -title.length).trimEnd()}</span> {title}
              </>
            ) : (
              w.label
            )}
          </span>
          <Icon name="chevron" size={14} />
        </button>
        {w.active ? (
          <button
            type="button"
            className="wo-clear"
            aria-label={`Clear Working on: ${w.label}`}
            data-tip="Clear Working on"
            onClick={() => {
              w.clear();
              // The ✕ leaves with Working on: the keyboard goes to the chip's own button.
              setPicking(false);
              document.getElementById(WORKING_ON_ID)?.focus();
            }}
          >
            <Icon name="close" size={14} />
          </button>
        ) : null}
      </div>
      {picking ? (
        <div
          id={popId}
          className="popover wo-pop"
          role="dialog"
          aria-label="Working on"
          // Capture: one Escape closes the whole drop-down, not only the list inside it.
          onKeyDownCapture={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              back.current = true;
              setPicking(false);
            }
          }}
          onBlur={leave}
        >
          {/* Above the box: its list opens over everything below it, so a note down there is never seen. */}
          <p className="wo-note">{NOTE}</p>
          <SearchSelect
            id={SELECT_ID}
            aria-label="Working on"
            value={w.on.project ? `project:${w.on.project}` : w.on.client || ALL}
            options={options}
            recentKey="working-on"
            onChange={choose}
          />
        </div>
      ) : null}
      <span className="visually-hidden" role="status">
        {said}
      </span>
    </div>
  );
}
