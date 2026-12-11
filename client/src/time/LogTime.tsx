import { type RefObject, useEffect, useId, useRef, useState } from 'react';
import type { ProjectKey } from '../../../shared/projects-contract.ts';
import {
  type LogTimeRequest,
  MAX_DESCRIPTION_LENGTH,
  MINUTES_PER_DAY,
} from '../../../shared/time-contract.ts';
import { api } from '../api.ts';
import { ProjectOptions } from '../apps/my-day/ProjectOptions.tsx';
import { minutesError, START_ERROR } from '../apps/my-day/words.ts';
import { projectOf, tasksFor, topLevel } from '../apps/my-day/workItems.ts';
import { Confirm } from '../shell/Confirm.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useSheetHold } from '../shell/useSheetHold.ts';
import { AddToToolbox } from './AddToToolbox.tsx';
import { useTimeAllowed, useTimeVisible } from './access.ts';
import { rememberableItem, time, useTime } from './store.ts';
import { minutesWords } from './words.ts';

const LABEL_MAX = 200;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Where a control sits: which Log time success line belongs to it. */
export interface TimeSpot {
  /** `task:<key>`, `project:<key>` or `my-day`. */
  at: string;
  /** The Cortex project this is for (the project page, or the task's project), or null. */
  project: ProjectKey | null;
  /** The Cortex task id when it is on a task card. */
  taskId?: string | null;
  /** The task's title or the project's name: the description and the timer's label. */
  title: string;
  /** The day the form starts on (YYYY-MM-DD); today when absent. Not "changed" until the person moves it. */
  date?: string;
  /** The day whose "Tasks with no time yet" line the form was opened from: time put on another day clears that line. */
  listedOn?: string;
}

function dayWords(date: string, today: string | null): string {
  if (date === today) return 'My day';
  const d = new Date(`${date}T12:00:00Z`);
  return `My day for ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}`;
}

/**
 * Log time and Start timer, side by side, for a task card, a project page or My day (decisions 8 and 9). Nothing
 * shows for anyone who isn't an owner or scout, or while Toolbox isn't connected. `logging` is held by the
 * parent, which puts `LogTimeForm` where it fits.
 */
export function TimeButtons({
  spot,
  logging,
  onLog,
  logRef,
  startLabel = 'Start timer',
  onStartForm,
  className,
  hideLog = false,
  size = 'small',
}: {
  spot: TimeSpot;
  logging: boolean;
  onLog: () => void;
  logRef?: RefObject<HTMLButtonElement | null>;
  startLabel?: string;
  /** My day asks what the timer is for first: its Start timer opens a form instead of starting at once. */
  onStartForm?: () => void;
  /** Added to both buttons (a project page's header places them with `proj-head-end`). */
  className?: string;
  /** My day has Add an entry already, so it shows Start timer alone. */
  hideLog?: boolean;
  size?: 'small';
}) {
  const visible = useTimeVisible();
  const allowed = useTimeAllowed();
  const s = useTime();
  if (!visible) {
    // Owners and scouts are told why the buttons are missing. My day has its own Connect panel.
    return allowed && s.connected === false && spot.at !== 'my-day' ? (
      <p className="timelog-hint" data-testid="time-connect-hint">
        Connect to Toolbox in My day to log time
      </p>
    ) : null;
  }
  const running = s.timer.state !== 'idle';
  const start = () => {
    if (running || s.busy) return;
    if (onStartForm) return onStartForm();
    void (async () => {
      const ok = await time.start({
        project: spot.project,
        workItemId: null,
        taskId: spot.taskId ?? null,
        label: spot.title.trim().slice(0, LABEL_MAX) || 'Working',
      });
      if (ok) time.setLogged(null);
    })();
  };
  return (
    <>
      {hideLog ? null : (
        <button
          type="button"
          className={className ? `btn ${className}` : 'btn'}
          data-size={size}
          ref={logRef}
          aria-expanded={logging}
          onClick={onLog}
        >
          <Icon name="clock" size={14} />
          Log time
        </button>
      )}
      <button
        type="button"
        className={className ? `btn ${className}` : 'btn'}
        data-size={size}
        aria-disabled={running || s.busy || undefined}
        data-tip={running ? 'A timer is already running. Stop it first.' : undefined}
        data-timer-start="true"
        onClick={start}
      >
        <Icon name="clock" size={14} />
        {startLabel}
      </button>
    </>
  );
}

/** The line that says a Log time went in, for the control it was pressed on. */
export function TimeLogged({ at }: { at: string }) {
  const s = useTime();
  const visible = useTimeVisible();
  if (!visible || s.logged?.at !== at) return null;
  return (
    <p className="timelog-done" role="status">
      {s.logged.text}
    </p>
  );
}

/**
 * The small form behind Log time (and, in My day, behind Start timer). `hold` says which unsaved-work rule
 * applies: a sheet form uses the sheet hold; a form in the task panel reports through `onDirty`, because the
 * panel asks "Discard your changes?" itself.
 */
export function LogTimeForm({
  spot,
  mode = 'log',
  hold,
  onDirty,
  onClose,
}: {
  spot: TimeSpot;
  mode?: 'log' | 'start';
  hold: 'sheet' | 'panel';
  onDirty?: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const visible = useTimeVisible();
  if (!visible) return null;
  return hold === 'sheet' ? (
    <SheetForm spot={spot} mode={mode} onClose={onClose} />
  ) : (
    <Form spot={spot} mode={mode} sheetHold={null} onDirty={onDirty} onClose={onClose} />
  );
}

/** A form on the sheet tells the shell's sheet hold about unsaved words, so a page change asks first. */
function SheetForm({ spot, mode, onClose }: { spot: TimeSpot; mode: 'log' | 'start'; onClose: () => void }) {
  const [dirty, setDirty] = useState(false);
  const sheetHold = useSheetHold(dirty);
  return <Form spot={spot} mode={mode} sheetHold={sheetHold} onDirty={setDirty} onClose={onClose} />;
}

function Form({
  spot,
  mode,
  sheetHold,
  onDirty,
  onClose,
}: {
  spot: TimeSpot;
  mode: 'log' | 'start';
  sheetHold: ReturnType<typeof useSheetHold> | null;
  onDirty?: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const s = useTime();
  const id = useId();
  const starting = mode === 'start';
  const today = s.today ?? new Date().toISOString().slice(0, 10);
  // Never a monthly task: the memory is the project, and an old or odd value is swapped for its project.
  const rememberedRaw = spot.project ? (s.links[spot.project] ?? null) : null;
  const remembered = rememberedRaw === null ? null : rememberableItem(rememberedRaw, s.workItems);
  // This Mac's remembered link wins; else a top-level item that carries the project's key (decision 11).
  const keyed = spot.project ? topLevel(s.workItems).find((w) => w.cortexKey === spot.project) : undefined;
  const preset = remembered ?? keyed?.id ?? null;
  const [description, setDescription] = useState(spot.title);
  const [workItemId, setWorkItemId] = useState<string | null>(preset);
  const [picked, setPicked] = useState(false);
  const [remember, setRemember] = useState(true);
  const firstDate = spot.date ?? today;
  const [date, setDate] = useState(firstDate);
  const [start, setStart] = useState('');
  const [minutes, setMinutes] = useState('');
  const [errors, setErrors] = useState<{ minutes?: string; start?: string; date?: string; label?: string }>(
    {},
  );
  const [failure, setFailure] = useState('');
  const [saving, setSaving] = useState(false);
  const [askingCancel, setAskingCancel] = useState(false);
  const descBox = useRef<HTMLInputElement>(null);
  const itemBox = useRef<HTMLSelectElement>(null);
  const startBox = useRef<HTMLInputElement>(null);
  const minutesBox = useRef<HTMLInputElement>(null);
  const dateBox = useRef<HTMLInputElement>(null);

  // Memory arrives a moment after the form opens: use it unless the person has already picked.
  useEffect(() => {
    if (!picked) setWorkItemId(preset);
  }, [preset, picked]);
  useEffect(() => {
    if (!s.workItemsLoaded) void time.loadWorkItems();
  }, [s.workItemsLoaded]);
  useEffect(() => {
    descBox.current?.focus();
  }, []);

  const dirty =
    description !== spot.title ||
    workItemId !== preset ||
    date !== firstDate ||
    start !== '' ||
    minutes !== '';
  useEffect(() => {
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty]);

  const items = s.workItems;
  const options = topLevel(items);
  const project = projectOf(workItemId, items);
  const taskOptions = tasksFor(items, project, date, workItemId);
  const known = items.find((w) => w.id === workItemId);
  const taskValue = known?.parentId ? known.id : '';
  const orphan = workItemId !== null && !known && s.workItemsLoaded;

  const pickItem = (value: string) => {
    setPicked(true);
    setWorkItemId(value === '' ? null : value);
  };
  const pickTask = (value: string) => {
    setPicked(true);
    setWorkItemId(value === '' ? (project?.id ?? null) : value);
  };

  const cancel = () => {
    if (dirty) setAskingCancel(true);
    else onClose();
  };

  const save = async () => {
    if (saving) return;
    const found: typeof errors = {};
    const label = description.trim();
    if (starting) {
      if (label === '') found.label = 'Say what the timer is for.';
    } else {
      const mins = Number(minutes);
      if (!Number.isInteger(mins) || mins < 1 || mins > MINUTES_PER_DAY)
        found.minutes = minutesError(MINUTES_PER_DAY);
      if (start !== '' && !TIME_PATTERN.test(start)) found.start = START_ERROR;
      if (date === '' || date > today || (s.earliest !== null && date < s.earliest)) {
        found.date = 'Pick a day from the last two months, up to today.';
      }
    }
    setErrors(found);
    setFailure('');
    if (found.label) return void descBox.current?.focus();
    if (found.minutes) return void minutesBox.current?.focus();
    if (found.start) return void startBox.current?.focus();
    if (found.date) return void dateBox.current?.focus();

    setSaving(true);
    try {
      if (starting) {
        const ok = await time.start({
          project: spot.project,
          workItemId,
          taskId: spot.taskId ?? null,
          label: label.slice(0, LABEL_MAX),
          remember: spot.project ? remember : false,
        });
        if (!ok) {
          setFailure(time.get().notice?.text ?? 'Something went wrong. Try again.');
          time.dismissNotice();
          return;
        }
        time.setLogged(null);
        onClose();
        return;
      }
      const mins = Number(minutes);
      const req: LogTimeRequest = {
        date,
        start: start === '' ? null : start,
        minutes: mins,
        description: label,
        workItemId,
        project: spot.project,
        taskId: spot.taskId ?? null,
        ...(spot.listedOn ? { listedOn: spot.listedOn } : {}),
        remember: spot.project && workItemId ? remember : false,
      };
      await api.timeLog(req);
      // The project is remembered, not the monthly task (rememberLink swaps it).
      if (spot.project && workItemId && remember) time.rememberLink(spot.project, workItemId);
      time.setLogged({ at: spot.at, text: `Added ${minutesWords(mins)} to ${dayWords(date, s.today)}.` });
      time.refreshMyDay();
      onClose();
    } catch (err) {
      setFailure(err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const asking = sheetHold?.asking ?? false;
  const headId = `${id}-head`;
  return (
    <form
      className="timelog-form"
      aria-labelledby={headId}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !asking && !askingCancel) {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      }}
    >
      <h3 id={headId}>{starting ? 'Start a timer' : 'Log time'}</h3>

      {asking || askingCancel ? (
        <Confirm
          label="Discard your changes"
          text="Discard your changes?"
          action="Discard changes"
          safe="Keep editing"
          variant="danger"
          busy={false}
          onConfirm={() => (askingCancel ? onClose() : sheetHold?.discard())}
          onCancel={() => (askingCancel ? setAskingCancel(false) : sheetHold?.keep())}
        />
      ) : null}

      <div className="form-field">
        <label htmlFor={`${id}-desc`}>{starting ? 'What is it for?' : 'Description'}</label>
        <input
          id={`${id}-desc`}
          ref={descBox}
          type="text"
          className="field"
          maxLength={starting ? LABEL_MAX : MAX_DESCRIPTION_LENGTH}
          value={description}
          aria-invalid={errors.label ? true : undefined}
          aria-describedby={errors.label ? `${id}-label-err` : undefined}
          onChange={(e) => {
            setDescription(e.target.value);
            setErrors((x) => ({ ...x, label: undefined }));
          }}
        />
        {errors.label ? (
          <p className="error" id={`${id}-label-err`} role="alert">
            {errors.label}
          </p>
        ) : null}
      </div>

      <div className="form-field">
        <label htmlFor={`${id}-item`}>Work item</label>
        <select
          id={`${id}-item`}
          ref={itemBox}
          className="field"
          value={project?.id ?? workItemId ?? ''}
          onChange={(e) => pickItem(e.target.value)}
        >
          <option value="">None (choose later in My day)</option>
          {orphan ? <option value={workItemId ?? ''}>Closed in Toolbox</option> : null}
          <ProjectOptions projects={options} items={items} />
        </select>
        <AddToToolbox
          project={spot.project}
          eligible={
            spot.project !== null &&
            !spot.project.startsWith('personal/') &&
            s.connected === true &&
            s.workItemsLoaded &&
            s.linksLoaded &&
            rememberedRaw === null &&
            keyed === undefined
          }
          picked={workItemId !== null}
          items={items}
          fallbackTitle={spot.at.startsWith('project:') ? spot.title : null}
          onAdded={(id) => {
            setPicked(true);
            setWorkItemId(id);
            setTimeout(() => itemBox.current?.focus(), 0);
          }}
        />
      </div>
      {taskOptions.length > 0 ? (
        <div className="form-field">
          <label htmlFor={`${id}-task`}>Sub-item (optional)</label>
          <select
            id={`${id}-task`}
            className="field"
            value={taskValue}
            onChange={(e) => pickTask(e.target.value)}
          >
            <option value="">No sub-item (whole work item)</option>
            {taskOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {spot.project && workItemId ? (
        <label className="timelog-check">
          <input
            type="checkbox"
            className="tick"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          Use this work item next time for this project
        </label>
      ) : null}

      {starting ? null : (
        <div className="timelog-trio">
          <div className="form-field">
            <label htmlFor={`${id}-date`}>Date</label>
            <input
              id={`${id}-date`}
              ref={dateBox}
              type="date"
              className="field"
              min={s.earliest ?? undefined}
              max={today}
              value={date}
              aria-invalid={errors.date ? true : undefined}
              aria-describedby={errors.date ? `${id}-date-err` : undefined}
              onChange={(e) => {
                setDate(e.target.value);
                setErrors((x) => ({ ...x, date: undefined }));
              }}
            />
          </div>
          <div className="form-field">
            <label htmlFor={`${id}-start`}>Start time (optional)</label>
            <input
              id={`${id}-start`}
              ref={startBox}
              type="time"
              className="field"
              value={start}
              aria-invalid={errors.start ? true : undefined}
              aria-describedby={errors.start ? `${id}-start-err` : undefined}
              onChange={(e) => {
                setStart(e.target.value);
                setErrors((x) => ({ ...x, start: undefined }));
              }}
            />
          </div>
          <div className="form-field">
            <label htmlFor={`${id}-mins`}>Minutes</label>
            <input
              id={`${id}-mins`}
              ref={minutesBox}
              type="number"
              className="field"
              min={1}
              max={MINUTES_PER_DAY}
              step={1}
              inputMode="numeric"
              value={minutes}
              aria-invalid={errors.minutes ? true : undefined}
              aria-describedby={errors.minutes ? `${id}-mins-err` : undefined}
              onChange={(e) => {
                setMinutes(e.target.value);
                setErrors((x) => ({ ...x, minutes: undefined }));
              }}
            />
          </div>
        </div>
      )}
      {errors.date ? (
        <p className="error" id={`${id}-date-err`} role="alert">
          {errors.date}
        </p>
      ) : null}
      {errors.start ? (
        <p className="error" id={`${id}-start-err`} role="alert">
          {errors.start}
        </p>
      ) : null}
      {errors.minutes ? (
        <p className="error" id={`${id}-mins-err`} role="alert">
          {errors.minutes}
        </p>
      ) : null}
      {failure ? (
        <p className="error" role="alert">
          {failure}
        </p>
      ) : null}

      <div className="timelog-actions">
        <button type="submit" className="btn" data-variant="primary" aria-disabled={saving || undefined}>
          {saving ? (starting ? 'Starting…' : 'Saving…') : starting ? 'Start timer' : 'Save'}
        </button>
        <button type="button" className="btn" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
