import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { scopeForClient } from '../state/client-choice.ts';
import { filterOptions, projectText, useProjects } from '../state/projects.ts';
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

/**
 * Working on, in the top bar of every sheet (Release 2, decision 1). Off it reads "Working on: All work";
 * on, "Working on: Acme" or "Working on: Acme · Site rebuild" with a ✕ that clears it. Pressing it opens one
 * SearchSelect: All work, each client, each client's live projects.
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
      ...clients.map((c) => ({
        value: scopeForClient(c.slug),
        label: c.name,
        group: 'Clients',
        terms: [c.slug, ...(c.aliases ?? [])],
      })),
      ...filterOptions(list?.projects ?? [], clients).map((o) => {
        const card = list?.projects.find((p) => p.key === o.value);
        return { ...o, label: card ? projectText(card, clients) : o.label, group: 'Projects' };
      }),
    ],
    [clients, list],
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
    } else if (v.startsWith('client:') || v === 'personal') setWorkingOn({ client: v, project: '' });
    else workOnProject(v);
  };

  const full = `Working on: ${w.label}`;
  return (
    <div className="wo" data-on={w.active || undefined}>
      {picking ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: Escape and leaving the box close it; the box itself is the control
        <div
          className="wo-pick"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              back.current = true;
              setPicking(false);
            }
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPicking(false);
          }}
        >
          <SearchSelect
            id={SELECT_ID}
            aria-label="Working on"
            value={w.on.project || w.on.client || ALL}
            options={options}
            recentKey="working-on"
            onChange={choose}
          />
        </div>
      ) : (
        <>
          <button
            type="button"
            id={WORKING_ON_ID}
            className="wo-btn"
            title={full}
            onClick={() => setPicking(true)}
          >
            <span className="wo-prefix">Working on:</span>
            <span className="wo-label">{w.label}</span>
          </button>
          {w.active ? (
            <button
              type="button"
              className="icon-btn wo-clear"
              aria-label={`Stop working on ${w.label}`}
              onClick={() => {
                w.clear();
                // The ✕ leaves with Working on: the keyboard goes to the chip's own button.
                document.getElementById(WORKING_ON_ID)?.focus();
              }}
            >
              <Icon name="close" size={14} />
            </button>
          ) : null}
        </>
      )}
      <span className="visually-hidden" role="status">
        {said}
      </span>
    </div>
  );
}
