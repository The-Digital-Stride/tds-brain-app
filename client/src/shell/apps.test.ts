import { describe, expect, it } from 'vitest';
import { appsFor } from './app-roles.ts';
import { APP_ALIASES, APPS } from './apps.ts';
import { searchSources } from './search-sources.ts';
import { SECTIONS } from './sections.ts';

/**
 * Apps that may declare `search: null`, each with the reason. Projects is listed: its group lives in search-sources.ts. A new
 * app is searchable as part of building it (plan 2026-11-13-global-search, decision 9); an entry here
 * needs a reason a reviewer would accept, e.g. "holds nothing a person would look up".
 */
const NULL_SEARCH_REASONS: Record<string, string> = {
  'my-day':
    "Entries are the person's own work notes, shown one day at a time; nothing there is looked up across the app (plan 2026-11-28-time-my-day).",
  projects:
    'Projects have their own group in search-sources.ts (plan 2026-11-20-projects-system, decision 14).',
};

describe('APPS', () => {
  it('holds Files, Projects and My day in a normal build; Files has a panel', () => {
    expect(APPS.map((a) => a.id)).toEqual(['documents', 'projects', 'my-day']);
    expect(APPS[0]?.title).toBe('Files');
    expect(APPS[0]?.Panel).toBeDefined();
    expect(APPS[0]?.panelLabel).toBe('File details');
  });

  it('Images is an alias of Files, not an app, and Files searches two groups that both open Files', () => {
    expect(APP_ALIASES).toEqual({ images: 'documents' });
    expect(APPS.some((a) => a.id === 'images')).toBe(false);
    const files = APPS[0];
    expect([files?.search?.title, ...(files?.extraSearch ?? []).map((s) => s.title)]).toEqual([
      'Images',
      'Documents',
    ]);
  });
});

describe('APPS and the global search', () => {
  it('every app declares search, or is listed with a reason for having none', () => {
    const unexplained = APPS.filter((a) => a.search === null && !NULL_SEARCH_REASONS[a.id]).map((a) => a.id);
    expect(
      unexplained,
      `These apps have \`search: null\` with no reason in NULL_SEARCH_REASONS: ${unexplained.join(', ')}. ` +
        'Give the app an AppSlot.search source, or add a reason here.',
    ).toEqual([]);
  });

  it('a reason is only listed for an app that exists and really has no search', () => {
    for (const id of Object.keys(NULL_SEARCH_REASONS)) {
      const app = APPS.find((a) => a.id === id);
      expect(app, `${id} is in NULL_SEARCH_REASONS but is not in APPS`).toBeDefined();
      expect(app?.search, `${id} has a search source: drop its reason`).toBeNull();
    }
  });

  it("every app's search source is in the palette's sources, exactly once, with a way to search", () => {
    const ids = searchSources().map((s) => s.id);
    for (const app of APPS) {
      if (!app.search) continue;
      expect(ids.filter((id) => id === app.search?.id)).toHaveLength(1);
      expect(searchSources()).toContain(app.search);
      expect(Boolean(app.search.search) !== Boolean(app.search.searchAsync)).toBe(true);
      expect(app.search.title.length).toBeGreaterThan(0);
      for (const extra of app.extraSearch ?? []) {
        expect(ids.filter((id) => id === extra.id)).toHaveLength(1);
        expect(searchSources()).toContain(extra);
      }
    }
  });

  it('source ids are unique, and async sources come last', () => {
    const sources = searchSources();
    const ids = sources.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const firstAsync = sources.findIndex((s) => s.searchAsync);
    expect(sources.slice(firstAsync).every((s) => s.searchAsync)).toBe(true);
  });

  it('the apps are in "Go to" too', () => {
    const go = searchSources()[0]?.idle?.({
      me: '',
      todos: null,
      live: [],
      past: [],
      skills: [],
      pins: [],
      clients: [],
      role: 'owner',
    });
    expect(go?.map((h) => h.label)).toEqual(expect.arrayContaining(APPS.map((a) => a.title)));
  });

  it('My day is for owners and scouts only: the team and unknown people neither see it nor get it from "Go to"', () => {
    const myDay = APPS.find((a) => a.id === 'my-day');
    expect(myDay).toBeDefined();
    if (!myDay) return;
    expect(appsFor('owner')).toContain(myDay);
    expect(appsFor('scout')).toContain(myDay);
    expect(appsFor('team')).not.toContain(myDay);
    expect(appsFor('unknown')).not.toContain(myDay);
    expect(appsFor(undefined)).not.toContain(myDay);
    const ctx = { me: '', todos: null, live: [], past: [], skills: [], pins: [], clients: [] };
    const labels = (role: 'team' | 'scout') =>
      searchSources()[0]
        ?.idle?.({ ...ctx, role })
        ?.map((h) => h.label) ?? [];
    expect(labels('team')).not.toContain('My day');
    expect(labels('scout')).toContain('My day');
  });
});

/** Tools that may declare `search: null`, each with the reason (same rule as apps). */
const TOOL_NULL_SEARCH_REASONS: Record<string, string> = {};

describe('section tools and the global search', () => {
  const tools = SECTIONS.flatMap((s) => s.tools);

  it('every tool declares search, or is listed with a reason for having none', () => {
    const unexplained = tools
      .filter((t) => t.search === null && !TOOL_NULL_SEARCH_REASONS[t.id])
      .map((t) => t.id);
    expect(unexplained, `Tools with \`search: null\` and no reason: ${unexplained.join(', ')}`).toEqual([]);
  });

  it('the three Ads tools each have their own search source', () => {
    const ads = tools.filter((t) => t.group === 'Ads');
    expect(ads.map((t) => t.id)).toEqual(['ad-manager', 'ads-command-centre', 'ads-account-summary']);
    for (const t of ads) {
      expect(t.search, t.id).not.toBeNull();
      expect(t.search?.title, t.id).toBe(t.title);
    }
  });

  it("a tool's search source is in the palette's sources exactly once", () => {
    const ids = searchSources().map((s) => s.id);
    for (const t of tools) {
      if (!t.search) continue;
      expect(ids.filter((id) => id === t.search?.id)).toHaveLength(1);
      expect(searchSources()).toContain(t.search);
    }
  });

  it('a reason is only listed for a tool that exists and really has no search', () => {
    for (const id of Object.keys(TOOL_NULL_SEARCH_REASONS)) {
      const tool = tools.find((t) => t.id === id);
      expect(tool, `${id} is in TOOL_NULL_SEARCH_REASONS but is not a tool`).toBeDefined();
      expect(tool?.search).toBeNull();
    }
  });

  it('tool ids are unique across sections', () => {
    const ids = tools.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
