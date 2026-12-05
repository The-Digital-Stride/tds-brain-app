import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ClientGuessResponse } from '../../shared/contract.ts';
import type { ClientAlias } from '../engine/client-guess.ts';
import { handleApi, type RouteContext } from './routes.ts';

const card = (key: string, title: string, ref: string | null, extra: object = {}) => ({
  key,
  space: 'client',
  client: key.split('/')[0],
  title,
  status: 'active',
  archived: false,
  ref,
  ...extra,
});

async function guess(text: string, projects: object[], jev: ClientGuessResponse) {
  const asked: [string, ClientAlias[]][] = [];
  const tallied: string[] = [];
  const ctx = {
    brain: {
      root: '/x',
      identity: async () => ({ name: 'Ben', slug: 'ben', email: null, role: 'team', knownMember: true }),
      clients: async () => [
        { slug: 'acme', name: 'Acme Heating' },
        { slug: 'other', name: 'Other Co' },
      ],
      projects: async () => ({ projects }),
    },
    sessions: { prewarmPick: () => {} },
    clientGuess: async (t: string, c: ClientAlias[]) => {
      asked.push([t, c]);
      return jev;
    },
    clientPickTally: { record: (o: string) => void tallied.push(o) },
    log: () => {},
  };
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ text }))]), {
    method: 'POST',
    headers: {},
  });
  let body = '';
  const res = {
    headersSent: false,
    setHeader: () => {},
    writeHead: () => {},
    end: (s: string) => {
      body = s;
    },
  };
  await handleApi(
    req as unknown as IncomingMessage,
    res as unknown as ServerResponse,
    new URL('http://127.0.0.1:3877/api/client-guess'),
    ctx as unknown as RouteContext,
  );
  return { json: JSON.parse(body) as ClientGuessResponse, asked, tallied };
}

const boiler = card('acme/boiler', 'Boiler quote pack', 'ACM4K7');
const jevSure: ClientGuessResponse = { kind: 'sure', client: 'acme', how: 'jev' };

describe('POST /api/client-guess with projects (R3)', () => {
  it('a project code answers without asking Jev, and counts as named', async () => {
    const r = await guess('Look at ACM4K7', [boiler], { kind: 'none' });
    expect(r.json).toEqual({
      kind: 'sure',
      client: 'acme',
      how: 'ref',
      project: 'acme/boiler',
      projectHow: 'ref',
    });
    expect(r.asked).toEqual([]);
    expect(r.tallied).toEqual(['named']);
  });
  it('adds a title-matched project to a sure answer, with Jev given the same text and clients', async () => {
    const r = await guess('Draft the boiler quote pack email', [boiler], jevSure);
    expect(r.json).toEqual({ ...jevSure, project: 'acme/boiler', projectHow: 'title' });
    expect(r.asked).toHaveLength(1);
    expect(r.asked[0]?.[0]).toBe('Draft the boiler quote pack email');
    expect(r.asked[0]?.[1].map((c) => c.slug)).toEqual(['acme', 'other']);
    expect(r.tallied).toEqual(['jev']);
  });
  it('leaves none and ask alone, and a sure answer with no clear project', async () => {
    expect((await guess('boiler quote pack', [boiler], { kind: 'none' })).json).toEqual({ kind: 'none' });
    expect((await guess('an email', [boiler], jevSure)).json).toEqual(jevSure);
  });
  it('never uses a project the list does not hold or that is closed', async () => {
    const closed = card('acme/boiler', 'Boiler quote pack', 'ACM4K7', { status: 'done' });
    expect((await guess('ACM4K7 boiler quote pack', [closed], jevSure)).json).toEqual(jevSure);
    expect((await guess('boiler quote pack', [], jevSure)).json).toEqual(jevSure);
  });
});
