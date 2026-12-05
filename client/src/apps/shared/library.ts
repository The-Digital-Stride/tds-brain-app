import type { LibraryItem, LibraryScope } from '../../../../shared/contract.ts';
import type { ProjectCard } from '../../../../shared/projects-contract.ts';
import type { PickOption } from '../../shell/search-select.ts';
import { AUTO, chatPlaceOptions, NONE } from '../../state/chat-project.ts';

/** A card shows this many items until "Show all" is pressed. */
export const FIRST_SHOWN = 60;

/** The Files app's "All clients" view: every client and shared place, not personal (plan 2026-12-05-files-area, O11). */
export const ALL_SCOPE = 'all';

/** A library scope id that names no one place: the shared view of all clients. */
export const isAllScope = (scope: string): boolean => scope === ALL_SCOPE;

/**
 * Which library to show. What the person chose, if it is still listed; else the last client they
 * used (only while Working on is set; with it off a fresh start is All clients, plan 2026-12-05-files-area, O11);
 * else the first client. Their own files only when no client exists, so private titles are
 * never on screen unasked. '' when nothing is listed.
 */
export function pickScope(
  scopes: LibraryScope[],
  lastClient: string | null,
  chosen: string,
  workingOn = true,
): string {
  // All clients only while there is a client or shared place to show; a brain with only your own files falls through.
  if (chosen === ALL_SCOPE && scopes.some((s) => s.kind !== 'personal')) return ALL_SCOPE;
  const listed = (id: string) => scopes.some((s) => s.id === id);
  if (chosen && listed(chosen)) return chosen;
  // Working on off and nothing chosen: All clients, when there is any client or shared place to show.
  if (!workingOn && scopes.some((s) => s.kind !== 'personal')) return ALL_SCOPE;
  if (workingOn && lastClient && listed(`client:${lastClient}`)) return `client:${lastClient}`;
  const firstClient = scopes.find((s) => s.kind === 'client');
  if (firstClient) return firstClient.id;
  return scopes.find((s) => s.kind === 'personal')?.id ?? scopes[0]?.id ?? '';
}

type PickerCard = Parameters<typeof chatPlaceOptions>[0] extends readonly (infer C)[] | undefined ? C : never;

/**
 * The library picker's choices (plan 2026-12-05-files-area, decision 15), in the Working on chip's order and words:
 * "All clients", then each client with its library ("Whole client", shown as the client's name) and its open
 * projects ("Client · Project"), then your own files and the shared places under their own headings. A client with
 * no library is left out, and so is a personal project (your own files are one place). `cards` is the masked
 * projects list the chip uses, so a restricted project shows only to those who can see it.
 */
export function libraryPickerOptions(
  scopes: LibraryScope[],
  cards: readonly PickerCard[] | undefined,
  clients: readonly { slug: string; name: string; aliases?: readonly string[] }[],
  currentProject: ProjectCard['key'] | '' = '',
): PickOption[] {
  const clientScopes = scopes.filter((s) => s.kind === 'client');
  const slugOf = (s: LibraryScope) => s.id.slice('client:'.length);
  const named = clientScopes.map((s) => ({
    slug: slugOf(s),
    name: s.name,
    aliases: clients.find((c) => c.slug === slugOf(s))?.aliases ?? [],
  }));
  const groups = new Set(named.map((c) => c.name));
  const place = chatPlaceOptions(cards ?? [], named, currentProject)
    .filter((o) => o.value !== AUTO && o.value !== NONE && o.group !== undefined && groups.has(o.group))
    // The client alone is "Whole client" in its own list, as in the chip; the box shows the client's name.
    .map((o) => (o.value.startsWith('client:') ? { ...o, label: 'Whole client' } : o));
  const own = (kind: LibraryScope['kind'], group: string) =>
    scopes.filter((s) => s.kind === kind).map((s) => ({ value: s.id, label: s.name, group }));
  return [
    { value: ALL_SCOPE, label: 'All clients' },
    ...place,
    ...own('personal', 'My files'),
    ...own('shared', 'Shared'),
  ];
}

export interface ItemGroup<T> {
  group: string;
  items: T[];
}

/** The cards, in the order the server gave them, each with its items in the order given. Empty cards are left out. */
export function groupItems<T extends Pick<LibraryItem, 'group'>>(
  items: T[],
  order: string[],
): ItemGroup<T>[] {
  const by = new Map<string, T[]>();
  for (const item of items) {
    const list = by.get(item.group);
    if (list) list.push(item);
    else by.set(item.group, [item]);
  }
  const known = order.filter((g) => by.has(g));
  // A group the order does not name goes last rather than being lost.
  const extra = [...by.keys()].filter((g) => !order.includes(g));
  return [...known, ...extra].map((group) => ({ group, items: by.get(group) ?? [] }));
}

/** "1200 × 628", or null when the size is not known. */
export function pictureWords(item: Pick<LibraryItem, 'width' | 'height'>): string | null {
  return item.width && item.height ? `${item.width} × ${item.height}` : null;
}
