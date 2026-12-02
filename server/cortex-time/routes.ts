// Cortex Time's routes (plan 2026-12-01-cortex-time-app, C2): `GET /api/cortex-time` (the status) and
// `POST /api/cortex-time/install` (starts a build, answers at once). Owners and scouts only; anyone else gets the
// same 404 as an address that does not exist. They sit behind the app's request gate (session cookie, same
// origin, and a JSON content type on every POST: `server/http/security.ts` answers 415 otherwise), so the
// install takes a JSON content type, an empty or `{}` body and no query, and nothing a caller sends changes
// what is built or where.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Identity } from '../../shared/contract.ts';
import { CORTEX_TIME_ROUTES } from '../../shared/cortex-time-contract.ts';
import { HttpError, readJson, sendJson } from '../http/routes.ts';
import type { CortexTimeService } from './service.ts';

const NOT_FOUND = 'There is nothing at that address.';

/** What the routes need from the route context. */
export interface CortexTimeRouteContext {
  cortexTime?: CortexTimeService;
  brain: { identity(): Promise<Identity> };
  log: (line: string) => void;
}

const isEmptyObject = (v: unknown): boolean =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0;

/**
 * Answers a Cortex Time request. Returns false when the path is not one of its two, so the caller carries on;
 * throws HttpError for the caller's usual error handling.
 */
export async function cortexTimeRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: CortexTimeRouteContext,
): Promise<boolean> {
  const path = url.pathname;
  if (path !== CORTEX_TIME_ROUTES.status && path !== CORTEX_TIME_ROUTES.install) return false;
  const method = (req.method ?? 'GET').toUpperCase();
  const service = ctx.cortexTime;
  if (!service) throw new HttpError(404, 'not-found', NOT_FOUND);
  const who = await ctx.brain.identity().catch(() => null);
  if (!who || (who.role !== 'owner' && who.role !== 'scout')) {
    throw new HttpError(404, 'not-found', NOT_FOUND);
  }

  try {
    if (path === CORTEX_TIME_ROUTES.status) {
      if (method !== 'GET')
        throw new HttpError(405, 'bad-request', 'That is not something this address does.');
      sendJson(res, 200, await service.status());
      return true;
    }
    if (method !== 'POST')
      throw new HttpError(405, 'bad-request', 'That is not something this address does.');
    // Off a Mac there is nothing to install: the same answer as an address that does not exist.
    if (!service.supported) throw new HttpError(404, 'not-found', NOT_FOUND);
    // `?` alone parses as an empty search, so the raw address is checked too.
    if (url.search !== '' || (req.url ?? '').includes('?'))
      throw new HttpError(400, 'bad-request', 'That request was not understood.');
    const body = await readJson(req);
    if (!isEmptyObject(body)) throw new HttpError(400, 'bad-request', 'That request was not understood.');
    const answer = await service.install();
    sendJson(res, answer.outcome === 'started' ? 202 : 200, answer);
    return true;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    ctx.log('A Cortex Time request failed unexpectedly.');
    throw new HttpError(
      500,
      'internal',
      'Something went wrong in the app. Try again, and tell a scout if it keeps happening.',
    );
  }
}
