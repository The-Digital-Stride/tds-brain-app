// My day's routes (plan docs/plans/2026-11-28-time-my-day.md, decision 14): `/api/time/*`. Owners and scouts
// only; anyone else, or a build with no TimeService, gets the same 404 as an address that doesn't exist. The
// Toolbox connection itself (status, connect, disconnect, address) is open to every known team member, because
// Share with client uses the same connection (plan 2026-12-07-share-with-clients, decision 9).
// The routes validate and hand over to the TimeService; they hold no time logic. They sit behind the app's
// request gate (cookie, same-origin) and the 64 KB body cap, like every other /api route.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Identity } from '../../shared/contract.ts';
import { PROJECT_KEY_PATTERN } from '../../shared/projects-contract.ts';
import {
  type AddEntryRequest,
  type EntryPatchRequest,
  type LogTimeRequest,
  MAX_DESCRIPTION_LENGTH,
  MINUTES_PER_DAY,
  type NoteTaskRequest,
  type ProjectItemRequest,
  type ProjectLinkRequest,
  type RemoveTaskRecordRequest,
  TASK_RECORD_ID_MAX,
  TIME_ROUTES,
  type TimerAnswerRequest,
  type TimerStartRequest,
  type TimeService,
} from '../../shared/time-contract.ts';
import { HttpError, readJson, sendJson } from './routes.ts';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
const MAX_ID_LENGTH = 100;
const MAX_ADDRESS_LENGTH = 200;
const DAY_PATH =
  /^\/api\/time\/day\/(\d{4}-\d{2}-\d{2})(?:\/(refresh|confirm|entries)(?:\/([^/]+)(?:\/(suggest))?)?)?$/;

const TASK_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
const TASK_REMOVE_PATH = /^\/api\/time\/day\/(\d{4}-\d{2}-\d{2})\/task-records\/remove$/;

const NOT_FOUND = 'There is nothing at that address.';
/** Decision 9 (share with clients): the connection routes any known team member may use. Everything else stays owners and scouts. */
const CONNECTION_PATHS: ReadonlySet<string> = new Set([
  TIME_ROUTES.status,
  TIME_ROUTES.connect,
  TIME_ROUTES.disconnect,
  TIME_ROUTES.address,
]);
const bad = (message: string) => new HttpError(400, 'bad-request', message);
const notAllowed = () => new HttpError(405, 'bad-request', 'That is not something this address does.');

/** What the time routes need from the route context. */
export interface TimeRouteContext {
  time?: TimeService;
  brain: { identity(): Promise<Identity> };
  log: (line: string) => void;
}

function realDate(text: string): boolean {
  if (!DATE.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

function dayOf(text: string): string {
  if (!realDate(text)) throw bad('That date was not understood. Use the form 2026-11-28.');
  return text;
}

function entryIdOf(text: string): string {
  const id = decodeURIComponent(text);
  if (!UUID.test(id)) throw bad('That entry was not understood.');
  return id;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function startAtOf(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !ISO_WITH_OFFSET.test(value) || Number.isNaN(Date.parse(value))) {
    throw bad('The start time was not understood.');
  }
  return value;
}

function minutesOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MINUTES_PER_DAY) {
    throw bad(`The minutes must be a whole number from 1 to ${MINUTES_PER_DAY}.`);
  }
  return value;
}

function workItemOf(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_LENGTH) {
    throw bad('That work item was not understood.');
  }
  return value;
}

function descriptionOf(value: unknown): string {
  if (typeof value !== 'string') throw bad('The description was not understood.');
  if (value.length > MAX_DESCRIPTION_LENGTH) {
    throw bad(`Keep the description to ${MAX_DESCRIPTION_LENGTH} characters or fewer.`);
  }
  return value;
}

function billableOf(value: unknown): boolean {
  if (typeof value !== 'boolean') throw bad('Billable must be yes or no.');
  return value;
}

function parseAdd(body: unknown): AddEntryRequest {
  if (!isObject(body) || !isObject(body.values)) throw bad('That entry was not understood.');
  const v = body.values;
  return {
    values: {
      startAt: startAtOf(v.startAt),
      minutes: minutesOf(v.minutes),
      workItemId: workItemOf(v.workItemId ?? null),
      description: descriptionOf(v.description ?? ''),
      billable: billableOf(v.billable),
    },
  };
}

const PATCH_KEYS = [
  'description',
  'workItemId',
  'startAt',
  'minutes',
  'billable',
  'privateEdit',
  'remember',
] as const;

function parsePatch(body: unknown): EntryPatchRequest {
  if (!isObject(body)) throw bad('That change was not understood.');
  const unknown = Object.keys(body).filter((k) => !(PATCH_KEYS as readonly string[]).includes(k));
  if (unknown.length > 0) throw bad('That change was not understood.');
  const out: EntryPatchRequest = {};
  if ('description' in body) out.description = descriptionOf(body.description);
  if ('workItemId' in body) out.workItemId = workItemOf(body.workItemId);
  if ('startAt' in body) out.startAt = startAtOf(body.startAt);
  if ('minutes' in body) out.minutes = minutesOf(body.minutes);
  if ('billable' in body) out.billable = billableOf(body.billable);
  if ('privateEdit' in body) {
    if (typeof body.privateEdit !== 'boolean') throw bad('That change was not understood.');
    out.privateEdit = body.privateEdit;
  }
  if ('remember' in body) {
    if (typeof body.remember !== 'boolean') throw bad('That change was not understood.');
    out.remember = body.remember;
  }
  if (Object.keys(out).length === 0) throw bad('There was nothing to change.');
  return out;
}

const MAX_LABEL_LENGTH = 200;
const CLOCK = /^\d{2}:\d{2}$/;

function projectOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.length > 200 || !PROJECT_KEY_PATTERN.test(value)) {
    throw bad('That project was not understood.');
  }
  return value;
}

function taskIdOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value === '' || value.length > MAX_ID_LENGTH) {
    throw bad('That task was not understood.');
  }
  return value;
}

function rememberOf(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw bad('That request was not understood.');
  return value;
}

function allowOnly(body: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(body).some((k) => !keys.includes(k))) throw bad('That request was not understood.');
}

function parseTimerStart(body: unknown): TimerStartRequest {
  if (!isObject(body)) throw bad('That timer was not understood.');
  allowOnly(body, ['project', 'workItemId', 'taskId', 'label', 'description', 'remember']);
  if (typeof body.label !== 'string' || body.label.trim() === '' || body.label.length > MAX_LABEL_LENGTH) {
    throw bad(`Say what the timer is for, in ${MAX_LABEL_LENGTH} characters or fewer.`);
  }
  const out: TimerStartRequest = {
    project: projectOf(body.project),
    workItemId: workItemOf(body.workItemId ?? null),
    taskId: taskIdOf(body.taskId),
    label: body.label,
  };
  if (body.description !== undefined) out.description = descriptionOf(body.description);
  const remember = rememberOf(body.remember);
  if (remember !== undefined) out.remember = remember;
  return out;
}

function parseTimerAnswer(body: unknown): TimerAnswerRequest {
  if (!isObject(body)) throw bad('That answer was not understood.');
  if (body.action === 'save' || body.action === 'discard') {
    allowOnly(body, ['action']);
    return { action: body.action };
  }
  if (body.action === 'shorten') {
    allowOnly(body, ['action', 'minutes']);
    return { action: 'shorten', minutes: minutesOf(body.minutes) };
  }
  throw bad('That answer was not understood.');
}

function parseLog(body: unknown): LogTimeRequest {
  if (!isObject(body)) throw bad('That entry was not understood.');
  allowOnly(body, [
    'date',
    'start',
    'minutes',
    'description',
    'workItemId',
    'project',
    'taskId',
    'listedOn',
    'remember',
  ]);
  if (typeof body.date !== 'string') throw bad('That date was not understood. Use the form 2026-11-28.');
  const start = body.start ?? null;
  if (start !== null && (typeof start !== 'string' || !CLOCK.test(start))) {
    throw bad('The start time was not understood. Use the form 09:30.');
  }
  const out: LogTimeRequest = {
    date: dayOf(body.date),
    start,
    minutes: minutesOf(body.minutes),
    description: descriptionOf(body.description ?? ''),
    workItemId: workItemOf(body.workItemId ?? null),
    project: projectOf(body.project),
    taskId: taskIdOf(body.taskId),
  };
  if (body.listedOn !== undefined && body.listedOn !== null) {
    if (typeof body.listedOn !== 'string')
      throw bad('That date was not understood. Use the form 2026-11-28.');
    out.listedOn = dayOf(body.listedOn);
  }
  const remember = rememberOf(body.remember);
  if (remember !== undefined) out.remember = remember;
  return out;
}

function parseProjectLink(body: unknown): ProjectLinkRequest {
  if (!isObject(body)) throw bad('That link was not understood.');
  allowOnly(body, ['project', 'workItemId']);
  const project = projectOf(body.project);
  if (project === null) throw bad('That project was not understood.');
  return { project, workItemId: workItemOf(body.workItemId ?? null) };
}

/** "Add to Toolbox" (plan 2026-12-09-cortex-projects-in-toolbox, decision 5): the project key and nothing else. */
function parseProjectItem(body: unknown): ProjectItemRequest {
  if (!isObject(body)) throw bad('That project was not understood.');
  allowOnly(body, ['project']);
  const project = projectOf(body.project);
  if (project === null) throw bad('That project was not understood.');
  return { project };
}

/** Task records (plan 2026-12-10-task-records-in-my-day, decision 5): only the task's file name is taken. */
function recordTaskIdOf(value: unknown): string {
  if (typeof value !== 'string' || value.length > TASK_RECORD_ID_MAX || !TASK_FILE.test(value)) {
    throw bad('That task was not understood.');
  }
  return value;
}

function parseNoteTask(body: unknown): NoteTaskRequest {
  if (!isObject(body)) throw bad('That task was not understood.');
  allowOnly(body, ['taskId', 'how']);
  if (body.how !== 'opened' && body.how !== 'created') throw bad('That task was not understood.');
  return { taskId: recordTaskIdOf(body.taskId), how: body.how };
}

function parseRemoveTaskRecord(body: unknown): RemoveTaskRecordRequest {
  if (!isObject(body)) throw bad('That task was not understood.');
  allowOnly(body, ['taskId']);
  return { taskId: recordTaskIdOf(body.taskId) };
}

function parseAddress(body: unknown): string | null {
  if (!isObject(body) || !('url' in body)) throw bad('That address was not understood.');
  if (body.url === null) return null;
  if (typeof body.url !== 'string' || body.url.length > MAX_ADDRESS_LENGTH) {
    throw bad('That address was not understood.');
  }
  return body.url.trim() === '' ? null : body.url.trim();
}

/** A TimeServiceError maps to 400 or 404; anything else is a 500 with no detail. */
function failure(err: unknown, ctx: TimeRouteContext, path: string): HttpError {
  if (err instanceof HttpError) return err;
  if (isObject(err) && typeof err.message === 'string') {
    if (err.code === 'bad-request') return new HttpError(400, 'bad-request', err.message);
    if (err.code === 'not-found') return new HttpError(404, 'not-found', err.message);
    // "Suggest from chat" (decision 33): the service has logged the kind; the message is fit to show.
    if (err.code === 'busy') return new HttpError(409, 'busy', err.message);
    if (err.code === 'failed') return new HttpError(500, 'internal', err.message);
  }
  ctx.log(`A My day request failed unexpectedly (${path}).`);
  return new HttpError(
    500,
    'internal',
    'Something went wrong in the app. Try again, and tell a scout if it keeps happening.',
  );
}

/**
 * Answers an `/api/time/*` request. Returns false when the path is not one of the time routes, so the caller
 * carries on; throws HttpError for the caller's usual error handling.
 */
export async function timeRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: TimeRouteContext,
): Promise<boolean> {
  const path = url.pathname;
  if (!path.startsWith('/api/time/')) return false;
  const method = (req.method ?? 'GET').toUpperCase();
  const time = ctx.time;
  if (!time) throw new HttpError(404, 'not-found', NOT_FOUND);
  const who = await ctx.brain.identity().catch(() => null);
  const allowed = CONNECTION_PATHS.has(path)
    ? !!who && who.knownMember && who.role !== 'unknown'
    : !!who && (who.role === 'owner' || who.role === 'scout');
  if (!allowed) throw new HttpError(404, 'not-found', NOT_FOUND);

  const answer = (body: unknown) => sendJson(res, 200, body);
  try {
    if (path === TIME_ROUTES.status) {
      if (method !== 'GET') throw notAllowed();
      answer(await time.status());
      return true;
    }
    if (path === TIME_ROUTES.connect) {
      if (method !== 'POST') throw notAllowed();
      await readJson(req);
      answer(await time.connect());
      return true;
    }
    if (path === TIME_ROUTES.disconnect) {
      if (method !== 'POST') throw notAllowed();
      await readJson(req);
      answer(await time.disconnect());
      return true;
    }
    if (path === TIME_ROUTES.address) {
      if (method !== 'POST') throw notAllowed();
      answer(await time.setAddress(parseAddress(await readJson(req))));
      return true;
    }
    if (path === TIME_ROUTES.workItems) {
      if (method !== 'GET') throw notAllowed();
      answer(await time.workItems(url.searchParams.get('refresh') === '1'));
      return true;
    }
    if (path === TIME_ROUTES.timer) {
      if (method !== 'GET') throw notAllowed();
      answer(await time.timer());
      return true;
    }
    if (path === TIME_ROUTES.timerStart) {
      if (method !== 'POST') throw notAllowed();
      answer(await time.startTimer(parseTimerStart(await readJson(req))));
      return true;
    }
    if (path === TIME_ROUTES.timerStop) {
      if (method !== 'POST') throw notAllowed();
      await readJson(req);
      answer(await time.stopTimer());
      return true;
    }
    if (path === TIME_ROUTES.timerPause) {
      if (method !== 'POST') throw notAllowed();
      await readJson(req);
      answer(await time.pauseTimer());
      return true;
    }
    if (path === TIME_ROUTES.timerResume) {
      if (method !== 'POST') throw notAllowed();
      await readJson(req);
      answer(await time.resumeTimer());
      return true;
    }
    if (path === TIME_ROUTES.timerAnswer) {
      if (method !== 'POST') throw notAllowed();
      answer(await time.answerTimer(parseTimerAnswer(await readJson(req))));
      return true;
    }
    if (path === TIME_ROUTES.log) {
      if (method !== 'POST') throw notAllowed();
      answer(await time.logTime(parseLog(await readJson(req))));
      return true;
    }
    if (path === TIME_ROUTES.projectLinks) {
      if (method === 'GET') {
        answer(await time.projectLinks());
        return true;
      }
      if (method !== 'POST') throw notAllowed();
      answer(await time.setProjectLink(parseProjectLink(await readJson(req))));
      return true;
    }
    if (path === TIME_ROUTES.projectItem) {
      if (method !== 'POST') throw notAllowed();
      answer(await time.projectItem(parseProjectItem(await readJson(req))));
      return true;
    }
    if (path === TIME_ROUTES.taskRecords) {
      if (method !== 'POST') throw notAllowed();
      answer(await time.noteTask(parseNoteTask(await readJson(req))));
      return true;
    }
    const removal = TASK_REMOVE_PATH.exec(path);
    if (removal?.[1]) {
      const removalDate = dayOf(removal[1]);
      if (method !== 'POST') throw notAllowed();
      answer(await time.removeTaskRecord(removalDate, parseRemoveTaskRecord(await readJson(req))));
      return true;
    }
    const m = DAY_PATH.exec(path);
    if (!m?.[1]) throw new HttpError(404, 'not-found', NOT_FOUND);
    const date = dayOf(m[1]);
    const part = m[2];
    const id = m[3];
    if (m[4] === 'suggest') {
      if (part !== 'entries') throw new HttpError(404, 'not-found', NOT_FOUND);
      if (method !== 'POST') throw notAllowed();
      const entryId = entryIdOf(id ?? '');
      await readJson(req);
      answer(await time.suggest(date, entryId));
      return true;
    }
    if (!part) {
      if (method !== 'GET') throw notAllowed();
      answer(await time.day(date));
      return true;
    }
    if (part === 'refresh' && !id) {
      if (method !== 'POST') throw notAllowed();
      await readJson(req);
      answer(await time.refresh(date));
      return true;
    }
    if (part === 'confirm' && !id) {
      if (method !== 'POST') throw notAllowed();
      await readJson(req);
      answer(await time.confirm(date));
      return true;
    }
    if (part === 'entries' && !id) {
      if (method !== 'POST') throw notAllowed();
      answer(await time.addEntry(date, parseAdd(await readJson(req))));
      return true;
    }
    if (part === 'entries' && id) {
      const entryId = entryIdOf(id);
      if (method === 'PATCH') {
        answer(await time.changeEntry(date, entryId, parsePatch(await readJson(req))));
        return true;
      }
      if (method === 'DELETE') {
        const flag = url.searchParams.get('private');
        if (flag !== null && flag !== '1') throw bad('That request was not understood.');
        answer(await time.deleteEntry(date, entryId, { private: flag === '1' }));
        return true;
      }
      throw notAllowed();
    }
    throw new HttpError(404, 'not-found', NOT_FOUND);
  } catch (err) {
    throw failure(err, ctx, path.replace(/\d{4}-\d{2}-\d{2}/, ':date').replace(/[0-9a-f-]{36}/, ':id'));
  }
}
