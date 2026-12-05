/**
 * Projects picking R3, decision 6 (plan docs/plans/2026-12-04-project-picking-r3.md, ruling B1/N1): which of a
 * client's projects a new chat's first message clearly names. Pure, strict, on this Mac only; nothing here is
 * sent anywhere. It never guesses: a tie, one matching word or "only one project" gives null.
 *
 * Pool = open (not done, not archived), non-personal projects of a known client, from the list this person is
 * served (restricted ones they can't see are already left out; one marked restricted is skipped regardless).
 */

import type { ProjectKey, ProjectStatus } from '../../shared/projects-contract.ts';
import { COMMON_WORDS, type MatchProject, matchByRef, wordsOf } from '../brain/meeting-match.ts';
import { buildRefIndex } from '../brain/project-refs.ts';
import type { ClientAlias } from './client-guess.ts';
import { nameMatches } from './client-guess.ts';

/** The card fields this reads (a `ProjectCard` fits). */
export interface GuessCard {
  key: ProjectKey;
  space: 'client' | 'personal' | 'legacy';
  client: string | null;
  title: string;
  status: ProjectStatus;
  archived: boolean;
  ref?: string | null;
  visibility?: string;
}

/** Title words needed to match: at least this many distinctive ones. */
const MIN_TITLE_WORDS = 2;

function eligible(cards: readonly GuessCard[], clients: readonly ClientAlias[]): GuessCard[] {
  const known = new Set(clients.map((c) => c.slug));
  return cards.filter(
    (c) =>
      c.space !== 'personal' &&
      c.client !== null &&
      known.has(c.client) &&
      c.status !== 'done' &&
      !c.archived &&
      c.visibility !== 'restricted',
  );
}

/** The one eligible project whose code is in the text, by the same rules as a meeting's code match. */
function byCode(text: string, cards: readonly GuessCard[], pool: readonly GuessCard[]): GuessCard | null {
  if (pool.length === 0) return null;
  const refs = buildRefIndex(
    cards.map((c) => ({ key: c.key, space: c.space, client: c.client, ref: c.ref ?? null })),
    new Map(),
  ).index;
  const projects: MatchProject[] = pool.map((c) => ({
    key: c.key,
    client: c.client,
    title: c.title,
    status: c.status,
    archived: c.archived,
  }));
  const hit = matchByRef(
    { title: text, allDay: false, attendees: [] },
    { clients: [], projects, ignoreDomains: [], selfEmails: [], refs },
  );
  return hit ? (pool.find((c) => c.key === hit.key) ?? null) : null;
}

/**
 * N1: a project code in the text names the project AND its client. Null when none, or when the message names
 * a different client than the code's.
 */
export function projectFromCode(
  text: string,
  cards: readonly GuessCard[],
  clients: readonly ClientAlias[],
): { client: string; project: ProjectKey } | null {
  const hit = byCode(text, cards, eligible(cards, clients));
  if (!hit || hit.client === null) return null;
  const named = nameMatches(text, [...clients]).named;
  if (named.length > 0 && !named.includes(hit.client)) return null;
  return { client: hit.client, project: hit.key };
}

/** The client's project the text clearly names: a code first, else every distinctive title word, one winner. */
export function projectForClient(
  text: string,
  clientSlug: string,
  cards: readonly GuessCard[],
  clients: readonly ClientAlias[],
): { project: ProjectKey; how: 'ref' | 'title' } | null {
  const all = eligible(cards, clients);
  const pool = all.filter((c) => c.client === clientSlug);
  const coded = byCode(text, cards, all);
  if (coded?.client === clientSlug) return { project: coded.key, how: 'ref' };
  const client = clients.find((c) => c.slug === clientSlug);
  const clientWords = new Set(client ? wordsOf(client.name) : []);
  const said = new Set(wordsOf(text));
  const winners = pool.filter((p) => {
    const own = new Set(
      wordsOf(p.title).filter((w) => [...w].length >= 3 && !clientWords.has(w) && !COMMON_WORDS.has(w)),
    );
    return own.size >= MIN_TITLE_WORDS && [...own].every((w) => said.has(w));
  });
  return winners.length === 1 ? { project: (winners[0] as GuessCard).key, how: 'title' } : null;
}
