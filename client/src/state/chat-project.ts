import { isRestricted } from '../../../shared/project-visibility.ts';
import { matchedKey, movedKey } from '../../../shared/projects.ts';
import type { ProjectCard, ProjectKey } from '../../../shared/projects-contract.ts';
import type { PickOption } from '../shell/search-select.ts';
import { placeName } from '../shell/words.ts';
import { clientSlugOf, NO_CLIENT } from './client-choice.ts';
import { chipLabel } from './projects.ts';
import type { WorkingOn } from './working-on.ts';

/**
 * The project a to-do's chat is for: its matched key, when that is a live (not archived) card in the list.
 * Null when it matches none, or the list isn't loaded yet.
 */
export function todoChatProject(
  todo: { projectMatch?: Parameters<typeof matchedKey>[0] },
  cards: readonly Pick<ProjectCard, 'key' | 'archived'>[] | undefined,
): ProjectKey | null {
  const key = matchedKey(todo.projectMatch);
  if (!key) return null;
  const card = cards?.find((c) => c.key === key);
  return card && !card.archived ? key : null;
}

/** What a new chat for a project page is opened with: the project and its client (null when personal or not listed). */
export function projectChatPlace(
  card: Pick<ProjectCard, 'key' | 'client' | 'space'>,
  clients: readonly { slug: string }[],
): { project: ProjectKey; client: string | null } {
  const client =
    card.space !== 'personal' && card.client && clients.some((c) => c.slug === card.client)
      ? card.client
      : null;
  return { project: card.key, client };
}

/**
 * The project a chat may send: only while the chat's final client is still the project's own (decision 2c). Needs the
 * project's card (from the loaded list), so a key the list doesn't know is never sent.
 */
export function projectIfClientMatches(
  key: ProjectKey | null | undefined,
  cards: readonly Pick<ProjectCard, 'key' | 'client' | 'space' | 'archived'>[] | undefined,
  clients: readonly { slug: string }[],
  client: string | null,
): ProjectKey | null {
  const card = key ? cards?.find((c) => c.key === key) : undefined;
  if (!card || card.archived) return null;
  return projectChatPlace(card, clients).client === client ? card.key : null;
}

/**
 * A chat's place in words for the Chats drawer: "Client · Project", the client alone, or the project alone
 * (a personal project). Empty when the chat has neither. A project the list doesn't know adds nothing.
 */
export function chatPlaceWords(
  client: string | null | undefined,
  project: ProjectKey | null | undefined,
  clients: readonly { slug: string; name: string }[],
  cards:
    | readonly (Pick<ProjectCard, 'key' | 'title' | 'slug'> & {
        client?: string | null;
        movedFrom?: string[];
      })[]
    | undefined,
): string {
  // A live project at the key always wins (as on the server); else one that moved away from it since the chat was
  // saved, shown under its client now. `movedKey` keeps a teammate's moved card off my own personal key.
  const exact = project ? cards?.find((c) => c.key === project) : undefined;
  const moved = project && !exact && cards ? movedKey(project, [...cards]) : null;
  const card = exact ?? (moved ? cards?.find((c) => c.key === moved) : undefined);
  const now = card && card.key !== project && card.client !== undefined ? card.client : client;
  const clientName = now ? placeName(now, clients) : '';
  const title = card ? card.title || card.slug : '';
  return [clientName, title].filter(Boolean).join(' · ');
}

// ---- The scope row: one "Chat for" picker (plan 2026-12-04-project-picking-r2, decisions 5 and 6) ---------------------

/** Chat for's values that are not a client: guess it from the message, or no client. */
export const AUTO = '@auto';
export const NONE = '@none';
/** "No project" in a pair of picks. */
export const NO_PROJECT = '';

type Cards =
  | readonly Pick<ProjectCard, 'key' | 'client' | 'space' | 'archived' | 'title' | 'slug'>[]
  | undefined;
type Clients = readonly { slug: string }[];
/** The pair a chat is filed under: a project ('' = none) and a client (AUTO, NONE or a slug). Kept drafts store this. */
export interface ScopePicks {
  project: ProjectKey | '';
  client: string;
}

/**
 * The one "Chat for" value: AUTO ('@auto'), NONE ('@none'), `client:<slug>` (a client, no project) or
 * `project:<key>` (a project; its client follows from the card, NONE for a personal one). Only the select's value:
 * kept drafts and Open full screen keep carrying a `ScopePicks` pair.
 */
export type ChatPlaceValue = '@auto' | '@none' | `client:${string}` | `project:${string}`;

const CLIENT_PREFIX = 'client:';
const PROJECT_PREFIX = 'project:';

/** A pair as the select's value. A project wins (its client is implied); else the client. Pure. */
export function encodePlace(picks: ScopePicks): ChatPlaceValue {
  if (picks.project) return `${PROJECT_PREFIX}${picks.project}`;
  if (picks.client === AUTO) return AUTO;
  if (picks.client === NONE) return NONE;
  return `${CLIENT_PREFIX}${picks.client}`;
}

/**
 * The pair a select value stands for, or null when it is none: an unknown or archived project, an empty client, a
 * value that isn't ours. A project brings its own client (NONE for personal). Pure.
 */
export function decodePlace(value: string, cards: Cards, clients: Clients): ScopePicks | null {
  if (value === AUTO) return { project: NO_PROJECT, client: AUTO };
  if (value === NONE) return { project: NO_PROJECT, client: NONE };
  if (value.startsWith(CLIENT_PREFIX)) {
    const slug = value.slice(CLIENT_PREFIX.length);
    return slug ? { project: NO_PROJECT, client: slug } : null;
  }
  if (value.startsWith(PROJECT_PREFIX)) {
    const card = liveCard(value.slice(PROJECT_PREFIX.length), cards);
    return card ? { project: card.key, client: ownChoice(card, clients) } : null;
  }
  return null;
}

/** The group a personal project sits under, and the words that lead its label. */
const PERSONAL_GROUP = 'My projects';

/**
 * Every place a new chat can be filed: Auto, No client, then one heading per client (its name): first "No project"
 * (the client alone; the box shows the client's name), then each open project by its title (the box shows
 * "Client · Project"). Personal projects sit under "My projects", a project whose client isn't in the list under
 * "Other projects". Archived and finished projects are left out, except `current` (the project already chosen), so
 * it still shows.
 */
export function chatPlaceOptions(
  cards: readonly (Pick<ProjectCard, 'key' | 'client' | 'space' | 'archived' | 'title' | 'slug'> & {
    visibility?: ProjectCard['visibility'];
    status?: ProjectCard['status'];
  })[] = [],
  clients: readonly { slug: string; name: string; aliases?: readonly string[] }[] = [],
  current?: ProjectKey | '' | null,
): PickOption[] {
  const live = cards.filter(
    (c) => (!c.archived && c.status !== 'done') || (current && c.key === current && !c.archived),
  );
  const out: PickOption[] = [
    { value: AUTO, label: 'Auto' },
    { value: NONE, label: 'No client' },
  ];
  const projectOption = (card: (typeof live)[number], display: string, group: string): PickOption => {
    const client = clients.find((c) => c.slug === card.client);
    return {
      value: encodePlace({ project: card.key, client: ownChoice(card, clients) }),
      label: card.title || card.slug,
      display,
      group,
      ...(isRestricted(card) ? { restricted: true } : {}),
      // Typing the client's name (or an alias) finds its projects too.
      terms: [
        card.slug,
        card.title,
        card.client ?? '',
        client?.name ?? '',
        ...(client?.aliases ?? []),
      ].filter(Boolean),
    };
  };
  for (const c of clients) {
    out.push({
      value: encodePlace({ project: NO_PROJECT, client: c.slug }),
      label: 'No project',
      labelUnsearched: true,
      display: c.name,
      terms: [c.slug, c.name, ...(c.aliases ?? [])],
      group: c.name,
    });
    for (const card of live) {
      if (card.space === 'personal' || card.client !== c.slug) continue;
      out.push(projectOption(card, chipLabel(c.name, card.title || card.slug), c.name));
    }
  }
  for (const card of live) {
    if (card.space === 'personal') {
      out.push(projectOption(card, `${PERSONAL_GROUP} · ${card.title || card.slug}`, PERSONAL_GROUP));
    } else if (!clients.some((c) => c.slug === card.client)) {
      out.push(projectOption(card, card.title || card.slug, 'Other projects'));
    }
  }
  return out;
}

export interface ChatScopeInput {
  /** The project the chat was opened with; null when none. */
  presetProject: ProjectKey | null;
  /** The client the chat was opened with: a slug, null for no client, undefined when it wasn't given. */
  presetClient: string | null | undefined;
  /** The app-wide Working on, whole: a client alone, or a client and a project. Seeds a chat that has no preset. */
  workingOn: WorkingOn;
  /** What the person picked by hand (or a carried pair from Open full screen / a kept draft); undefined until then. */
  picks: ScopePicks | undefined;
  cards: Cards;
  clients: Clients;
}

/** Where the shown place came from: a hand pick, the chat's own preset, Working on, or nothing (Auto). */
export type ChatPlaceSource = 'hand' | 'preset' | 'working-on' | 'default';

export interface ChatScopeView {
  /** The project shown ('' for none). */
  project: ProjectKey | '';
  /** The client shown: AUTO, NONE or a client slug. */
  client: string;
  /** The select's value for the pair above. */
  value: ChatPlaceValue;
  source: ChatPlaceSource;
  /** The project to send once the final client is known (Auto resolves later). */
  projectFor: (finalClient: string | null) => ProjectKey | null;
}

function liveCard<T extends Pick<ProjectCard, 'key' | 'archived'>>(
  key: ProjectKey | '' | null | undefined,
  cards: readonly T[] | undefined,
): T | undefined {
  const card = key ? cards?.find((c) => c.key === key) : undefined;
  return card && !card.archived ? card : undefined;
}

/** A project's own client as Chat for shows it: its slug, or NONE (personal, or a client not in the list). */
function ownChoice(card: Pick<ProjectCard, 'key' | 'client' | 'space'>, clients: Clients): string {
  return projectChatPlace(card, clients).client ?? NONE;
}

/**
 * What the one picker shows and sends. It starts from the chat's own preset (a project page, a task) when it has one,
 * else from Working on (a client alone, or a client and a project), else Auto; and it follows Working on live until
 * it is picked by hand. A hand pick never changes Working on. What is sent is what is shown: an archived or unknown
 * project is never shown and never sent. Auto still resolves to a client only, once the message is read.
 */
export function chatScope(input: ChatScopeInput): ChatScopeView {
  const { presetProject, presetClient, workingOn, picks, cards, clients } = input;
  let project: ProjectKey | '' = NO_PROJECT;
  let client = AUTO;
  let source: ChatPlaceSource = 'default';
  if (picks) {
    const card = liveCard(picks.project, cards);
    project = card ? card.key : NO_PROJECT;
    client = card ? ownChoice(card, clients) : picks.client;
    source = 'hand';
  } else if (presetProject !== null || presetClient !== undefined) {
    source = 'preset';
    const card = liveCard(presetProject, cards);
    const own = card ? ownChoice(card, clients) : null;
    if (card && own !== null && (presetClient === undefined || (presetClient ?? NONE) === own)) {
      project = card.key;
      client = own;
    } else if (presetClient !== undefined) {
      // A client that isn't the project's own (a personal task on a client project) wins, with no project.
      client = presetClient ?? NONE;
    }
  } else if (workingOn.client !== '' && workingOn.client !== NO_CLIENT) {
    const card = liveCard(workingOn.project, cards);
    if (card) {
      project = card.key;
      client = ownChoice(card, clients);
      source = 'working-on';
    } else {
      // A client alone (or a project the list doesn't have): a client the list doesn't know leaves Auto.
      const slug = clientSlugOf(workingOn.client);
      if (slug === '') {
        client = NONE;
        source = 'working-on';
      } else if (slug && clients.some((c) => c.slug === slug)) {
        client = slug;
        source = 'working-on';
      }
    }
  }
  return {
    project,
    client,
    value: encodePlace({ project, client }),
    source,
    projectFor: (finalClient) => projectIfClientMatches(project || null, cards, clients, finalClient),
  };
}
