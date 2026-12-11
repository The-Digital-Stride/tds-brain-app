/**
 * A made-up My day for demo mode (the help screenshots): fixed work items and one pretend day, kept in memory.
 * Under `TDS_CORTEX_DEMO` the real service is never built, so there is no Keychain, no Toolbox call and nothing
 * written. The names are invented; no real client appears here.
 */
import type {
  AddEntryRequest,
  ConfirmAnswer,
  DayEntryView,
  DayView,
  EntryPatchRequest,
  EntryValues,
  LogTimeRequest,
  NoteTaskAnswer,
  ProjectItemAnswer,
  ProjectItemRequest,
  ProjectLinksAnswer,
  TaskRecordView,
  TimerAnswer,
  TimerState,
  TimeService,
  TimeServiceError,
  TimeStatus,
  WireWorkItem,
  WorkItemsAnswer,
} from '../../shared/time-contract.ts';

export const DEMO_TODAY = '2026-11-27';
const ORIGIN = 'https://toolbox.example.test';
const FETCHED_AT = '2026-11-27T08:55:00.000Z';

const item = (
  id: string,
  name: string,
  kind: WireWorkItem['kind'],
  parentId: string | null = null,
  month: string | null = null,
  clientName: string | null = null,
): WireWorkItem => ({ id, name, kind, cortexKey: null, clientId: null, parentId, month, clientName });

export const DEMO_WORK_ITEMS: WireWorkItem[] = [
  item('demo-brightside', 'Brightside Dental', 'retainer', null, null, 'Brightside Dental'),
  item('demo-brightside-nov', 'November SEO', 'retainer', 'demo-brightside', '2026-11', 'Brightside Dental'),
  item('demo-brightside-adhoc', 'Ad hoc', 'retainer', 'demo-brightside', null, 'Brightside Dental'),
  item('demo-northwind', 'Northwind Heating: SEO', 'project', null, null, 'Northwind Heating'),
  item('demo-tds-admin', 'TDS Admin', 'internal'),
];

/**
 * A made-up Cortex project with no work item in Toolbox, so the screen can show "Add to Toolbox"
 * (plan 2026-12-09-cortex-projects-in-toolbox). Its key is the help demo brain's project.
 */
export const DEMO_ADDABLE_PROJECT = 'acme-heating/boiler-quote-pack';
/** The demo's Cortex projects: title and client name, as the brain would give them. */
const DEMO_PROJECTS: Record<string, { title: string; clientName: string }> = {
  [DEMO_ADDABLE_PROJECT]: { title: 'Boiler quote pack', clientName: 'Acme Heating' },
};

interface Sample {
  id: string;
  at: string;
  minutes: number;
  workItemId: string | null;
  description: string;
  billable: boolean;
  place: string | null;
  /** A Cortex project key (a timer or Log time entry), else null. */
  project?: string;
}

/**
 * The demo day's one made-up task record (plan 2026-12-10-task-records-in-my-day, decision 13): a task in the demo
 * project, opened this morning, with no time yet. Giving it time (Log time or the timer) takes it off.
 */
export const DEMO_TASK_ID = '20261127-check-the-boiler-quote.md';
const DEMO_TASK_RECORD: Omit<TaskRecordView, 'projectLabel'> = {
  taskId: DEMO_TASK_ID,
  title: 'Check the boiler quote figures',
  project: DEMO_ADDABLE_PROJECT,
  how: 'opened',
  at: '2026-11-27T10:42:00.000Z',
};

const SAMPLES: Sample[] = [
  {
    id: '6f1d2a10-0001-4a00-8000-000000000001',
    at: '09:00',
    minutes: 40,
    workItemId: 'demo-northwind',
    description: 'Reviewed page titles on the new landing pages',
    billable: true,
    place: 'Northwind Heating',
  },
  {
    id: '6f1d2a10-0001-4a00-8000-000000000002',
    at: '09:50',
    minutes: 75,
    workItemId: 'demo-brightside-nov',
    description: 'Drafted the monthly SEO report',
    billable: true,
    place: 'Brightside Dental',
  },
  {
    id: '6f1d2a10-0001-4a00-8000-000000000003',
    at: '11:20',
    minutes: 30,
    workItemId: 'demo-brightside-adhoc',
    description: 'Fixed the opening hours on the contact page',
    billable: true,
    place: 'Brightside Dental',
  },
  {
    id: '6f1d2a10-0001-4a00-8000-000000000004',
    at: '14:00',
    minutes: 45,
    workItemId: 'demo-tds-admin',
    description: 'Weekly catch-up and planning',
    billable: false,
    place: null,
  },
];

interface DemoEntry {
  values: EntryValues;
  /** The place label shown (a project title or client name), or null. */
  place: string | null;
  /** The entry's Cortex project, for a timer or Log time entry; null for a chat entry or none. */
  project: string | null;
  /** The Cortex task the time was logged or timed from, else null. */
  taskId?: string | null;
}

const error = (code: TimeServiceError['code'], message: string): TimeServiceError => ({ code, message });
/** November is on GMT, so a London clock time is the same instant at offset +00:00. */
const iso = (date: string, hhmm: string) => `${date}T${hhmm}:00+00:00`;

function entryView(id: string, e: DemoEntry, confirmed: boolean, projectAddable: boolean): DayEntryView {
  const { values, place, project } = e;
  const end = values.startAt
    ? new Date(Date.parse(values.startAt) + values.minutes * 60_000).toISOString()
    : null;
  const chat = place !== null && project === null;
  return {
    id,
    source: chat ? 'cortex-chat' : 'manual',
    certainty: values.workItemId === null ? 'unassigned' : chat ? 'strong' : 'manual',
    values,
    endAt: end,
    edited: [],
    evidence: chat ? `Cortex chat: ${place}` : null,
    titleHint: null,
    hintAcceptable: false,
    suggestAllowed: false,
    chatId: null,
    claudeMinutes: null,
    missing: false,
    fromToolbox: confirmed,
    placeLabel: place,
    project: project?.startsWith('personal/') ? null : project,
    projectAddable,
    projectAddBlocked: null,
    workItemClosed: false,
    problems: [],
  };
}

export function createDemoTime(): TimeService {
  const entries = new Map<string, DemoEntry>();
  let confirmed = false;
  let recordRemoved = false;
  // This demo's own copy: "Add to Toolbox" adds to it, never to DEMO_WORK_ITEMS.
  let workItems: WireWorkItem[] = [...DEMO_WORK_ITEMS];
  const keyedItem = (project: string) =>
    workItems.find((w) => w.parentId === null && w.cortexKey === project)?.id ?? null;
  const labelOf = (project: string | null | undefined) =>
    project ? (DEMO_PROJECTS[project]?.title ?? null) : null;
  const seed = () => {
    entries.clear();
    for (const s of SAMPLES) {
      entries.set(s.id, {
        values: {
          startAt: iso(DEMO_TODAY, s.at),
          minutes: s.minutes,
          workItemId: s.workItemId,
          description: s.description,
          billable: s.billable,
        },
        place: s.place,
        project: s.project ?? null,
      });
    }
    confirmed = false;
    recordRemoved = false;
  };
  seed();

  const status = (): TimeStatus => ({
    connection: {
      state: 'connected',
      origin: ORIGIN,
      expiresAt: '2027-02-27T00:00:00.000Z',
      reconnectSoon: false,
    },
    address: { url: ORIGIN, source: 'settings' },
    earliest: '2026-09-26',
    today: DEMO_TODAY,
  });

  const view = (workDate: string): DayView => {
    const rows = workDate === DEMO_TODAY ? [...entries.entries()] : [];
    const list = rows
      .map(([id, e]) => entryView(id, e, confirmed, addable(e)))
      .sort((a, b) => (a.values.startAt ?? '').localeCompare(b.values.startAt ?? ''));
    const totals = new Map<string, { workItemId: string | null; minutes: number; billableMinutes: number }>();
    for (const e of list) {
      const key = e.values.workItemId ?? '';
      const t = totals.get(key) ?? { workItemId: e.values.workItemId, minutes: 0, billableMinutes: 0 };
      t.minutes += e.values.minutes;
      if (e.values.billable) t.billableMinutes += e.values.minutes;
      totals.set(key, t);
    }
    const gaps: DayView['gaps'] = [];
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1];
      const next = list[i];
      if (!prev?.endAt || !next?.values.startAt) continue;
      const minutes = Math.round((Date.parse(next.values.startAt) - Date.parse(prev.endAt)) / 60_000);
      if (minutes > 15) gaps.push({ startAt: prev.endAt, minutes });
    }
    // The record shows until it is removed or an entry on its task is on the day (deleting that entry brings it back).
    const recordShown =
      workDate === DEMO_TODAY &&
      !recordRemoved &&
      ![...entries.values()].some((e) => e.taskId === DEMO_TASK_ID);
    return {
      workDate,
      status: confirmed ? 'confirmed' : 'not-confirmed',
      revision: confirmed ? 1 : 0,
      entries: list,
      totalMinutes: list.reduce((n, e) => n + e.values.minutes, 0),
      totals: [...totals.values()],
      gaps,
      dayProblems: [],
      confirmBlocked: null,
      captureNotes: [],
      privateAllowed: !confirmed,
      taskRecords: recordShown
        ? [{ ...DEMO_TASK_RECORD, projectLabel: labelOf(DEMO_TASK_RECORD.project) }]
        : [],
    };
  };

  // The timer and Log time, in memory (help pictures). The clock is the real one; the day is DEMO_TODAY.
  let timer: Extract<TimerState, { state: 'running' }> | null = null;
  let demoDescription = '';
  const links: Record<string, string> = {};
  const idle = (saved: TimerAnswer['saved'] = []): TimerAnswer => ({
    timer: { state: 'idle' },
    saved,
    overlapsChat: false,
  });
  // As the real view: a project that isn't personal, no work item, none keyed in the list, none remembered.
  const addable = (e: DemoEntry): boolean =>
    e.project !== null &&
    !e.project.startsWith('personal/') &&
    e.values.workItemId === null &&
    !Object.hasOwn(links, e.project) &&
    keyedItem(e.project) === null;
  const nextId = () => `6f1d2a10-0003-4a00-8000-${String(entries.size + 1000).padStart(12, '0')}`;

  const known = (id: string) => {
    const e = entries.get(id);
    if (!e) throw error('not-found', 'That entry was not found.');
    return e;
  };

  return {
    status: async () => status(),
    connect: async () => ({ url: ORIGIN }),
    disconnect: async () => status(),
    setAddress: async () => status(),
    callback: async () => ({ ok: false, reason: 'state' }),
    workItems: async (): Promise<WorkItemsAnswer> => ({
      items: workItems,
      stale: false,
      fetchedAt: FETCHED_AT,
    }),
    // Like the real thing (server/time/index.ts projectItem), in memory: the name comes from the project.
    projectItem: async (req: ProjectItemRequest): Promise<ProjectItemAnswer> => {
      const key = typeof req?.project === 'string' ? req.project : '';
      if (key.startsWith('personal/')) {
        throw error('bad-request', "A personal project can't be added to Toolbox.");
      }
      const known = Object.hasOwn(DEMO_PROJECTS, key) ? DEMO_PROJECTS[key] : undefined;
      if (!known) {
        throw error('bad-request', "That project isn't in Cortex any more, so it can't be added to Toolbox.");
      }
      let id = keyedItem(key);
      const created = id === null;
      if (id === null) {
        id = `demo-cortex-${key.replace(/[^a-z0-9]+/g, '-')}`;
        workItems = [
          ...workItems,
          {
            id,
            name: known.title,
            kind: 'project',
            cortexKey: key,
            clientId: null,
            parentId: null,
            month: null,
            clientName: known.clientName,
          },
        ];
      }
      // The day's entries on the project fill in, as they do on the real day's next load.
      if (!confirmed) {
        for (const e of entries.values()) {
          if (e.project === key && e.values.workItemId === null) {
            e.values = { ...e.values, workItemId: id, billable: true };
          }
        }
      }
      return {
        workItemId: id,
        workItems: { items: workItems, stale: false, fetchedAt: FETCHED_AT },
        message: created ? `Added ${known.title} to Toolbox.` : `${known.title} is already in Toolbox.`,
      };
    },
    timer: async (): Promise<TimerState> => timer ?? { state: 'idle' },
    startTimer: async (req): Promise<TimerState> => {
      if (timer) throw error('bad-request', 'A timer is already running. Stop it first.');
      const label = req.label.trim();
      if (label === '') throw error('bad-request', 'Say what the timer is for.');
      if (req.project && req.workItemId) links[req.project] = req.workItemId;
      demoDescription = req.description?.trim() || label;
      timer = {
        state: 'running',
        id: '6f1d2a10-0004-4a00-8000-000000000001',
        startedAt: new Date().toISOString(),
        label,
        project: req.project,
        workItemId: req.workItemId ?? (req.project ? (links[req.project] ?? keyedItem(req.project)) : null),
        taskId: req.taskId ?? null,
        pausedAt: null,
        pausedMs: 0,
      };
      return timer;
    },
    // Pause and Resume, in memory: a stop while paused ends the work when the pause began.
    pauseTimer: async (): Promise<TimerState> => {
      if (!timer) throw error('bad-request', 'There is no timer running.');
      if (timer.pausedAt === null) timer = { ...timer, pausedAt: new Date().toISOString() };
      return timer;
    },
    resumeTimer: async (): Promise<TimerState> => {
      if (!timer) throw error('bad-request', 'There is no timer running.');
      if (timer.pausedAt !== null) {
        const pausedMs = timer.pausedMs + Math.max(0, Date.now() - Date.parse(timer.pausedAt));
        timer = { ...timer, pausedAt: null, pausedMs };
      }
      return timer;
    },
    stopTimer: async (): Promise<TimerAnswer> => {
      if (!timer) return idle();
      const end = timer.pausedAt === null ? Date.now() : Date.parse(timer.pausedAt);
      const worked = end - Date.parse(timer.startedAt) - timer.pausedMs;
      const minutes = Math.max(1, Math.round(worked / 60_000));
      const id = nextId();
      entries.set(id, {
        values: {
          startAt: timer.startedAt,
          minutes,
          workItemId: timer.workItemId,
          description: demoDescription,
          billable: timer.workItemId !== null,
        },
        place: labelOf(timer.project),
        project: timer.project,
        taskId: timer.taskId,
      });
      confirmed = false;
      timer = null;
      return idle([{ workDate: DEMO_TODAY, entryId: id, minutes }]);
    },
    answerTimer: async (): Promise<TimerAnswer> => idle(),
    logTime: async (req: LogTimeRequest) => {
      const id = nextId();
      if (req.date === DEMO_TODAY) {
        entries.set(id, {
          values: {
            startAt: req.start ? iso(DEMO_TODAY, req.start) : null,
            minutes: req.minutes,
            workItemId: req.workItemId,
            description: req.description,
            billable: req.workItemId !== null,
          },
          place: labelOf(req.project),
          project: req.project ?? null,
          taskId: req.taskId ?? null,
        });
        confirmed = false;
      }
      // Time from the record's line put on another day takes the line off, as the real service does.
      if (req.listedOn === DEMO_TODAY && req.date !== DEMO_TODAY && req.taskId === DEMO_TASK_ID) {
        recordRemoved = true;
      }
      if (req.project && req.workItemId && req.remember !== false) links[req.project] = req.workItemId;
      return { day: view(req.date), entryId: id };
    },
    projectLinks: async (): Promise<ProjectLinksAnswer> => ({ projects: { ...links } }),
    setProjectLink: async (req): Promise<ProjectLinksAnswer> => {
      if (req.workItemId === null) delete links[req.project];
      else links[req.project] = req.workItemId;
      return { projects: { ...links } };
    },
    day: async (workDate) => view(workDate),
    refresh: async (workDate) => view(workDate),
    addEntry: async (workDate, req: AddEntryRequest) => {
      if (workDate === DEMO_TODAY) {
        entries.set(`6f1d2a10-0002-4a00-8000-${String(entries.size).padStart(12, '0')}`, {
          values: req.values,
          place: null,
          project: null,
        });
        confirmed = false;
      }
      return view(workDate);
    },
    changeEntry: async (workDate, id, req: EntryPatchRequest) => {
      const e = known(id);
      const { description, workItemId, startAt, minutes, billable } = req;
      e.values = {
        description: description ?? e.values.description,
        workItemId: workItemId === undefined ? e.values.workItemId : workItemId,
        startAt: startAt === undefined ? e.values.startAt : startAt,
        minutes: minutes ?? e.values.minutes,
        billable: billable ?? e.values.billable,
      };
      confirmed = false;
      return view(workDate);
    },
    deleteEntry: async (workDate, id) => {
      known(id);
      entries.delete(id);
      confirmed = false;
      return view(workDate);
    },
    confirm: async (workDate): Promise<ConfirmAnswer> => {
      confirmed = true;
      return { outcome: 'confirmed', day: view(workDate), repeated: false };
    },
    // Nothing is read from a brain here, so nothing new is ever noted; the one record is made up.
    noteTask: async (): Promise<NoteTaskAnswer> => ({ noted: false }),
    removeTaskRecord: async (workDate, req) => {
      if (workDate === DEMO_TODAY && req?.taskId === DEMO_TASK_ID) recordRemoved = true;
      return view(workDate);
    },
    suggest: async () => {
      throw error('bad-request', 'Suggestions are not available in the demo.');
    },
  };
}
