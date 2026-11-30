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
  ProjectLinksAnswer,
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

interface Sample {
  id: string;
  at: string;
  minutes: number;
  workItemId: string;
  description: string;
  billable: boolean;
  place: string | null;
}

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

const error = (code: TimeServiceError['code'], message: string): TimeServiceError => ({ code, message });
/** November is on GMT, so a London clock time is the same instant at offset +00:00. */
const iso = (date: string, hhmm: string) => `${date}T${hhmm}:00+00:00`;

function entryView(id: string, values: EntryValues, place: string | null, confirmed: boolean): DayEntryView {
  const end = values.startAt
    ? new Date(Date.parse(values.startAt) + values.minutes * 60_000).toISOString()
    : null;
  return {
    id,
    source: place ? 'cortex-chat' : 'manual',
    certainty: place ? 'strong' : 'manual',
    values,
    endAt: end,
    edited: [],
    evidence: place ? `Cortex chat: ${place}` : null,
    titleHint: null,
    hintAcceptable: false,
    suggestAllowed: false,
    chatId: null,
    claudeMinutes: null,
    missing: false,
    fromToolbox: confirmed,
    placeLabel: place,
    workItemClosed: false,
    problems: [],
  };
}

export function createDemoTime(): TimeService {
  const entries = new Map<string, { values: EntryValues; place: string | null }>();
  let confirmed = false;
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
      });
    }
    confirmed = false;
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
      .map(([id, e]) => entryView(id, e.values, e.place, confirmed))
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
      items: DEMO_WORK_ITEMS,
      stale: false,
      fetchedAt: FETCHED_AT,
    }),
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
        workItemId: req.workItemId ?? (req.project ? (links[req.project] ?? null) : null),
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
        place: null,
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
          place: null,
        });
        confirmed = false;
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
    suggest: async () => {
      throw error('bad-request', 'Suggestions are not available in the demo.');
    },
  };
}
