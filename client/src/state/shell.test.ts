import { describe, expect, it } from 'vitest';
import type { LibraryItem } from '../../../shared/contract.ts';
import type { ShellState } from '../shell/contract.ts';
import {
  DEFAULT_SHELL,
  dockModes,
  fitToWidth,
  followHome,
  giveWay,
  layoutOf,
  loadShell,
  saveShell,
  shellReducer,
  toggleRail,
} from './shell.ts';

const base: ShellState = { ...DEFAULT_SHELL };

describe('shellReducer', () => {
  it('opening a drawer closes the other one', () => {
    const chats = shellReducer(base, { type: 'toggle-drawer', drawer: 'chats' });
    expect(chats.drawer).toBe('chats');
    const todos = shellReducer(chats, { type: 'toggle-drawer', drawer: 'todos' });
    expect(todos.drawer).toBe('todos');
    expect(shellReducer(todos, { type: 'open-drawer', drawer: 'skills' }).drawer).toBe('skills');
  });

  it('toggling the open drawer closes it; open-drawer never does', () => {
    const open = shellReducer(base, { type: 'toggle-drawer', drawer: 'skills' });
    expect(shellReducer(open, { type: 'toggle-drawer', drawer: 'skills' }).drawer).toBeNull();
    expect(shellReducer(open, { type: 'open-drawer', drawer: 'skills' }).drawer).toBe('skills');
    expect(shellReducer(open, { type: 'close-drawer' }).drawer).toBeNull();
  });

  it('handles the rail, panel, palette and single keys', () => {
    expect(shellReducer(base, { type: 'toggle-rail' }).railWide).toBe(!base.railWide);
    expect(shellReducer(base, { type: 'toggle-panel' }).panelOpen).toBe(!base.panelOpen);
    expect(shellReducer(base, { type: 'set-panel', open: true }).panelOpen).toBe(true);
    expect(shellReducer(base, { type: 'set-panel-tab', tab: 'details' }).panelTab).toBe('details');
    expect(shellReducer(base, { type: 'set-palette', open: true }).paletteOpen).toBe(true);
    expect(shellReducer(base, { type: 'set-single-keys', on: false }).singleKeys).toBe(false);
  });

  it('show-chat-file opens the panel on the files tab with the file chosen', () => {
    const shown = shellReducer(base, { type: 'show-chat-file', chat: 'c1', key: 'a.md' });
    expect(shown).toMatchObject({
      panelOpen: true,
      panelTab: 'files',
      panelFile: { chat: 'c1', key: 'a.md' },
    });
    const list = shellReducer(shown, { type: 'show-chat-file', chat: 'c1', key: null });
    expect(list).toMatchObject({ panelOpen: true, panelTab: 'files', panelFile: null });
  });

  it('open-viewer takes a page request too, and it is never saved', () => {
    const page = { kind: 'page' as const, chat: 'c1', key: 'k1' };
    const shown = shellReducer(base, { type: 'open-viewer', viewer: page });
    expect(shown.viewer).toBe(page);
    expect(JSON.parse(saveShell(shown))).not.toHaveProperty('viewer');
    expect(shellReducer(shown, { type: 'close-viewer' }).viewer).toBeNull();
  });

  it('open-viewer shows a file (replacing one shown) and close-viewer shuts it, leaving the docks alone', () => {
    const docked = { ...base, panelOpen: true, drawer: 'chats' as const };
    const a = { item: { id: 'a' } as LibraryItem };
    const b = { item: { id: 'b' } as LibraryItem, place: 'Acme' };
    const shown = shellReducer(docked, { type: 'open-viewer', viewer: a });
    expect(shown).toEqual({ ...docked, viewer: a });
    expect(shellReducer(shown, { type: 'open-viewer', viewer: b }).viewer).toBe(b);
    expect(shellReducer(shown, { type: 'close-viewer' })).toEqual(docked);
    expect(shellReducer(docked, { type: 'close-viewer' })).toBe(docked);
  });

  it('update-viewer fills in the file shown, and only while that same file is still shown', () => {
    const a = { item: { id: 'a' } as LibraryItem };
    const fuller = { item: { id: 'a', modified: 'later' } as LibraryItem, place: 'Acme' };
    const shown = shellReducer(base, { type: 'open-viewer', viewer: a });
    expect(shellReducer(shown, { type: 'update-viewer', viewer: fuller }).viewer).toBe(fuller);
    // Closed meanwhile: stays closed.
    expect(shellReducer(base, { type: 'update-viewer', viewer: fuller })).toBe(base);
    // Another file opened meanwhile: that one stays.
    const other = shellReducer(base, { type: 'open-viewer', viewer: { item: { id: 'b' } as LibraryItem } });
    expect(shellReducer(other, { type: 'update-viewer', viewer: fuller })).toBe(other);
    // A page shown: left alone.
    const page = shellReducer(base, { type: 'open-viewer', viewer: { kind: 'page', chat: 'c', key: 'k' } });
    expect(shellReducer(page, { type: 'update-viewer', viewer: fuller })).toBe(page);
  });

  it('changing tab clears the chosen file', () => {
    const shown = shellReducer(base, { type: 'show-chat-file', chat: 'c1', key: 'a.md' });
    expect(shellReducer(shown, { type: 'set-panel-tab', tab: 'details' }).panelFile).toBeNull();
    expect(shellReducer(shown, { type: 'set-panel-tab', tab: 'files' }).panelFile).toBeNull();
  });
});

describe('loadShell', () => {
  it('falls back to the default for null, bad JSON and non-objects', () => {
    expect(loadShell(null)).toEqual(DEFAULT_SHELL);
    expect(loadShell('{not json')).toEqual(DEFAULT_SHELL);
    expect(loadShell('42')).toEqual(DEFAULT_SHELL);
    expect(loadShell('null')).toEqual(DEFAULT_SHELL);
    expect(loadShell('[]')).toEqual(DEFAULT_SHELL);
  });

  it('keeps good fields and replaces wrong types one by one', () => {
    const raw = JSON.stringify({
      railWide: 'yes',
      drawer: 'todos',
      panelOpen: true,
      panelTab: 'files',
      singleKeys: 0,
    });
    expect(loadShell(raw)).toEqual({
      ...DEFAULT_SHELL,
      drawer: 'todos',
      panelOpen: true,
      panelTab: 'files',
    });
    expect(loadShell(JSON.stringify({ drawer: 'history' })).drawer).toBeNull();
    expect(loadShell(JSON.stringify({ railWide: !DEFAULT_SHELL.railWide })).railWide).toBe(
      !DEFAULT_SHELL.railWide,
    );
  });

  it('opens on Files, also for a panel last left on the Steps tab (removed in v0.21)', () => {
    expect(DEFAULT_SHELL.panelTab).toBe('files');
    expect(loadShell(JSON.stringify({ panelOpen: true, panelTab: 'steps' })).panelTab).toBe('files');
  });

  it('never restores a chosen file', () => {
    const raw = JSON.stringify({ panelTab: 'files', panelFile: { chat: 'c', key: 'k' } });
    expect(loadShell(raw).panelFile).toBeNull();
  });

  it('never restores an open palette', () => {
    expect(loadShell(JSON.stringify({ paletteOpen: true })).paletteOpen).toBe(false);
  });
});

describe('chat drawer width', () => {
  it('is saved only once chosen, and a bad saved value loads as the default', () => {
    expect(JSON.parse(saveShell(DEFAULT_SHELL))).not.toHaveProperty('chatDrawerWidth');
    const chosen = { ...DEFAULT_SHELL, chatDrawerWidth: 600 };
    expect(loadShell(saveShell(chosen)).chatDrawerWidth).toBe(600);
    expect(loadShell(JSON.stringify({ chatDrawerWidth: 'wide' })).chatDrawerWidth).toBeNull();
    expect(loadShell(JSON.stringify({ chatDrawerWidth: -4 })).chatDrawerWidth).toBeNull();
  });
});

describe('saveShell', () => {
  it('saves everything except paletteOpen, and loads back the same', () => {
    const state: ShellState = {
      railWide: true,
      drawer: 'chats',
      panelOpen: true,
      panelTab: 'details',
      panelFile: { chat: 'c', key: 'k' },
      paletteOpen: true,
      todoPanel: null,
      viewer: { item: { id: 'x' } as LibraryItem, place: 'Acme' },
      singleKeys: false,
      viewerWidth: null,
      chatDrawerWidth: null,
      panelWidth: null,
      helpReturn: null,
      section: null,
      helpPage: null,
      helpOpened: 0,
      homeCustomiseOpen: false,
    };
    const saved = JSON.parse(saveShell(state)) as Record<string, unknown>;
    expect(saved).not.toHaveProperty('paletteOpen');
    expect(saved).not.toHaveProperty('panelFile');
    expect(saved).not.toHaveProperty('viewer');
    expect(saved).toEqual({
      railWide: true,
      drawer: 'chats',
      panelOpen: true,
      panelTab: 'details',
      singleKeys: false,
    });
    expect(loadShell(saveShell(state))).toEqual({
      ...state,
      panelFile: null,
      paletteOpen: false,
      viewer: null,
    });
  });
});

describe('viewerWidth', () => {
  it('set-viewer-width stores it, and it is saved and loaded; null is not saved', () => {
    const wide = shellReducer(base, { type: 'set-viewer-width', width: 1200 });
    expect(wide.viewerWidth).toBe(1200);
    expect(JSON.parse(saveShell(wide)).viewerWidth).toBe(1200);
    expect(loadShell(saveShell(wide)).viewerWidth).toBe(1200);
    expect(
      JSON.parse(saveShell(shellReducer(wide, { type: 'set-viewer-width', width: null }))),
    ).not.toHaveProperty('viewerWidth');
  });
  it('a saved width that is not a positive number loads as the default', () => {
    for (const bad of ['wide', -5, 0, null, {}]) {
      expect(loadShell(JSON.stringify({ viewerWidth: bad })).viewerWidth).toBeNull();
    }
  });
});

describe('dockModes', () => {
  const narrowRail = { ...base, railWide: false };
  const wideRail = { ...base, railWide: true };

  it('the drawer overlays under 900px with the rail as icons', () => {
    expect(dockModes(899, narrowRail).drawerOverlays).toBe(true);
    expect(dockModes(900, narrowRail).drawerOverlays).toBe(false);
    expect(dockModes(901, narrowRail).drawerOverlays).toBe(false);
  });

  it('the drawer overlays under 1060px with the rail showing names', () => {
    expect(dockModes(1059, wideRail).drawerOverlays).toBe(true);
    expect(dockModes(1060, wideRail).drawerOverlays).toBe(false);
    expect(dockModes(1061, wideRail).drawerOverlays).toBe(false);
  });

  it('the panel overlays under 1100px with no drawer open', () => {
    expect(dockModes(1099, narrowRail).panelOverlays).toBe(true);
    expect(dockModes(1100, narrowRail).panelOverlays).toBe(false);
    expect(dockModes(1101, narrowRail).panelOverlays).toBe(false);
  });

  it('the panel overlays under 1400px while a drawer is open', () => {
    const withDrawer = { ...narrowRail, drawer: 'todos' as const };
    expect(dockModes(1399, withDrawer).panelOverlays).toBe(true);
    expect(dockModes(1400, withDrawer).panelOverlays).toBe(false);
    expect(dockModes(1401, withDrawer).panelOverlays).toBe(false);
  });
});

describe('giveWay: the docks give way when both cannot push (most recent wins)', () => {
  const panelOpen = { ...base, railWide: false, panelOpen: true };
  const drawerOpen = { ...base, railWide: false, drawer: 'todos' as const };

  it('opening a drawer closes the panel when the panel would then float', () => {
    const open = { type: 'toggle-drawer', drawer: 'chats' } as const;
    expect(giveWay(panelOpen, open, 1399)).toMatchObject({ drawer: 'chats', panelOpen: false });
    expect(giveWay(panelOpen, open, 1400)).toMatchObject({ drawer: 'chats', panelOpen: true });
    expect(giveWay(panelOpen, { type: 'open-drawer', drawer: 'skills' }, 1280)).toMatchObject({
      drawer: 'skills',
      panelOpen: false,
    });
  });

  it('closing a drawer leaves the panel alone', () => {
    const both = { ...drawerOpen, panelOpen: true };
    expect(giveWay(both, { type: 'close-drawer' }, 1000)).toMatchObject({ drawer: null, panelOpen: true });
  });

  it('opening the panel closes the drawer when the panel could push without it', () => {
    expect(giveWay(drawerOpen, { type: 'toggle-panel' }, 1100)).toMatchObject({
      drawer: null,
      panelOpen: true,
    });
    expect(giveWay(drawerOpen, { type: 'set-panel', open: true }, 1399)).toMatchObject({
      drawer: null,
      panelOpen: true,
    });
    expect(giveWay(drawerOpen, { type: 'toggle-panel' }, 1400)).toMatchObject({
      drawer: 'todos',
      panelOpen: true,
    });
  });

  it('under 1100px the panel floats over the drawer instead', () => {
    expect(giveWay(drawerOpen, { type: 'toggle-panel' }, 1099)).toMatchObject({
      drawer: 'todos',
      panelOpen: true,
    });
  });

  it('other actions pass straight through the reducer', () => {
    expect(giveWay(panelOpen, { type: 'toggle-rail' }, 1000)).toEqual(
      shellReducer(panelOpen, { type: 'toggle-rail' }),
    );
  });
});

describe('fitToWidth: after a resize, if both are open and one must float, the panel closes', () => {
  const both = { ...base, railWide: false, drawer: 'todos' as const, panelOpen: true };
  it('closes the panel below 1400px and keeps both at 1400px', () => {
    expect(fitToWidth(both, 1399).panelOpen).toBe(false);
    expect(fitToWidth(both, 1399).drawer).toBe('todos');
    expect(fitToWidth(both, 1400)).toBe(both);
  });
  it('leaves a lone dock alone', () => {
    const panel = { ...both, drawer: null };
    expect(fitToWidth(panel, 800)).toBe(panel);
  });
});

describe('layoutOf: the rail is held to icons while the panel shows', () => {
  const wide = { ...base, railWide: true };
  const live = { liveOnSheet: true, railOverride: false };

  it('the panel showing on a live chat holds the rail to icons, without changing railWide', () => {
    const state = { ...wide, panelOpen: true };
    const l = layoutOf(state, 1500, live);
    expect(l.panelShowing).toBe(true);
    expect(l.railHeld).toBe(true);
    expect(l.railShowsNames).toBe(false);
    expect(JSON.parse(saveShell(state)).railWide).toBe(true);
  });

  it('names come back when the panel closes, or when the person overrides the hold', () => {
    expect(layoutOf(wide, 1500, live).railShowsNames).toBe(true);
    const l = layoutOf({ ...wide, panelOpen: true }, 1500, { liveOnSheet: true, railOverride: true });
    expect(l.railHeld).toBe(false);
    expect(l.railShowsNames).toBe(true);
  });

  it('no live chat on the sheet: the panel is not showing and nothing is held', () => {
    const l = layoutOf({ ...wide, panelOpen: true }, 1500, { liveOnSheet: false, railOverride: false });
    expect(l.panelShowing).toBe(false);
    expect(l.railShowsNames).toBe(true);
  });

  it('a left drawer never holds the rail', () => {
    expect(layoutOf({ ...wide, drawer: 'todos' }, 1500, live).railShowsNames).toBe(true);
  });

  it('dock modes use the rail as it shows', () => {
    // Names showing: a drawer floats under 1060px. Held to icons by the panel: only under 900px.
    expect(layoutOf({ ...wide, drawer: 'todos' }, 1000, live).modes.drawerOverlays).toBe(true);
    const held = layoutOf({ ...wide, drawer: 'todos', panelOpen: true }, 1000, live);
    expect(held.modes.drawerOverlays).toBe(false);
    expect(held.panelShowing).toBe(true);
  });

  it('a panel behind a floating drawer is not showing and does not hold the rail', () => {
    const l = layoutOf({ ...wide, drawer: 'todos', panelOpen: true }, 800, live);
    expect(l.drawerModal).toBe(true);
    expect(l.panelShowing).toBe(false);
    expect(l.railHeld).toBe(false);
  });
});

describe('toggleRail: the rail toggle while the panel shows', () => {
  const live = { liveOnSheet: true };
  const icons = { ...base, railWide: false, panelOpen: true };

  function press(state: ShellState, railOverride: boolean, width: number) {
    const showing = layoutOf(state, width, { ...live, railOverride }).panelShowing;
    const next = toggleRail(state, width, { panelShowing: showing, railOverride });
    const after = { ...state, railWide: next.railWide };
    return { after, override: next.railOverride, layout: layoutOf(after, width, { ...live, ...next }) };
  }

  it('with icons as the saved choice, the first press shows the names; the second hides them', () => {
    const first = press(icons, false, 1240);
    expect(first.layout.railShowsNames).toBe(true);
    const second = press(first.after, first.override, 1240);
    expect(second.layout.railShowsNames).toBe(false);
    expect(second.after.railWide).toBe(true);
    expect(second.override).toBe(false);
  });

  it('with names as the saved choice, the press overrides the hold without changing railWide', () => {
    const held = { ...icons, railWide: true };
    expect(layoutOf(held, 1240, { ...live, railOverride: false }).railShowsNames).toBe(false);
    const first = press(held, false, 1240);
    expect(first.layout.railShowsNames).toBe(true);
    expect(first.after.railWide).toBe(true);
  });

  it('a panel showing with icons chosen is not a hold', () => {
    expect(layoutOf(icons, 1240, { ...live, railOverride: false }).railHeld).toBe(false);
  });

  it('under 900px names never show; with no panel the toggle just flips railWide', () => {
    expect(press(icons, false, 899).layout.railShowsNames).toBe(false);
    const noPanel = { ...icons, panelOpen: false };
    expect(toggleRail(noPanel, 1240, { panelShowing: false, railOverride: false })).toEqual({
      railWide: true,
      railOverride: false,
    });
  });
});

describe('Help drawer', () => {
  const open = (drawer: 'chats' | 'todos' | 'skills' | null): ShellState => ({ ...base, drawer });

  it('opening Help over another drawer records it; closing Help puts it back', () => {
    const help = shellReducer(open('todos'), { type: 'toggle-drawer', drawer: 'help' });
    expect(help).toMatchObject({ drawer: 'help', helpReturn: 'todos' });
    expect(shellReducer(help, { type: 'close-help' })).toMatchObject({ drawer: 'todos', helpReturn: null });
    // Toggling Help (the rail item, H) closes it the same way.
    expect(shellReducer(help, { type: 'toggle-drawer', drawer: 'help' })).toMatchObject({
      drawer: 'todos',
      helpReturn: null,
    });
  });

  it('opening Help with nothing open records nothing, and closing leaves nothing open', () => {
    const help = shellReducer(open(null), { type: 'open-help', page: 'home' });
    expect(help).toMatchObject({ drawer: 'help', helpReturn: null, helpPage: 'home' });
    expect(shellReducer(help, { type: 'close-help' }).drawer).toBeNull();
  });

  it('open-help counts each opening, so Help starts afresh even on the same page', () => {
    const once = shellReducer(open(null), { type: 'open-help', page: 'home' });
    const twice = shellReducer(once, { type: 'open-help', page: 'home' });
    expect(twice.helpOpened).toBe(once.helpOpened + 1);
    expect(loadShell(saveShell(twice)).helpOpened).toBe(0);
  });

  it('open-help keeps the first drawer when asked again while Help shows', () => {
    const help = shellReducer(open('chats'), { type: 'open-help', page: 'chats-drawer' });
    expect(shellReducer(help, { type: 'open-help', page: 'home' })).toMatchObject({
      drawer: 'help',
      helpReturn: 'chats',
      helpPage: 'home',
    });
    expect(shellReducer(help, { type: 'open-drawer', drawer: 'help' })).toBe(help);
  });

  it('opening another drawer, or close-drawer, clears the return', () => {
    const help = shellReducer(open('todos'), { type: 'open-help', page: null });
    expect(shellReducer(help, { type: 'open-drawer', drawer: 'skills' })).toMatchObject({
      drawer: 'skills',
      helpReturn: null,
    });
    expect(shellReducer(help, { type: 'toggle-drawer', drawer: 'chats' })).toMatchObject({
      drawer: 'chats',
      helpReturn: null,
    });
    expect(shellReducer(help, { type: 'close-drawer' })).toMatchObject({ drawer: null, helpReturn: null });
  });

  it('close-help does nothing when Help is not open', () => {
    const s = open('skills');
    expect(shellReducer(s, { type: 'close-help' })).toBe(s);
  });

  it('a saved Help drawer is never restored, and nothing about Help is saved', () => {
    expect(loadShell(JSON.stringify({ drawer: 'help' })).drawer).toBeNull();
    const saved = JSON.parse(saveShell({ ...base, drawer: 'help', helpReturn: 'todos', helpPage: 'home' }));
    expect(saved).not.toHaveProperty('helpReturn');
    expect(saved).not.toHaveProperty('helpPage');
    expect(loadShell(saveShell({ ...base, drawer: 'help', helpReturn: 'todos' }))).toMatchObject({
      helpReturn: null,
      helpPage: null,
    });
  });
});

describe('the task panel in the shell', () => {
  const todos: ShellState = { ...DEFAULT_SHELL, drawer: 'todos' };
  const open = (s: ShellState = todos) => shellReducer(s, { type: 'open-todo', key: 'a.md', mode: 'read' });
  const ordered = (s: ShellState) =>
    shellReducer(s, { type: 'set-todo-order', order: ['a.md', 'b.md', 'c.md'] });

  it('opens on a task, reading, and closes', () => {
    const s = open();
    expect(s.todoPanel).toEqual({
      key: 'a.md',
      mode: 'read',
      dirty: false,
      ask: null,
      order: [],
      start: null,
    });
    expect(shellReducer(s, { type: 'close-todo' }).todoPanel).toBeNull();
    expect(shellReducer(todos, { type: 'close-todo' })).toBe(todos);
  });

  it('opens on the add form with a null key', () => {
    expect(shellReducer(todos, { type: 'open-todo', key: null, mode: 'add' }).todoPanel).toMatchObject({
      key: null,
      mode: 'add',
    });
  });

  it('opens the add form where a page says (a project), and keeps that start only while adding', () => {
    const start = { project: 'acme/spring', personal: false };
    const s = shellReducer(todos, { type: 'open-todo', key: null, mode: 'add', start });
    expect(s.todoPanel).toMatchObject({ key: null, mode: 'add', start });
    // Reading or editing has no start, even when one is sent.
    expect(
      shellReducer(todos, { type: 'open-todo', key: 'a.md', mode: 'read', start }).todoPanel?.start,
    ).toBeNull();
  });

  it('leaves an add form with typing alone when the same start is asked for again', () => {
    const start = { project: 'acme/spring', personal: false };
    const adding = shellReducer(todos, { type: 'open-todo', key: null, mode: 'add', start });
    const typed = shellReducer(adding, { type: 'set-todo-dirty', dirty: true });
    expect(shellReducer(typed, { type: 'open-todo', key: null, mode: 'add', start: { ...start } })).toBe(
      typed,
    );
    // The drawer's own add (no start) on top of it is the same too.
    const plain = shellReducer(shellReducer(todos, { type: 'open-todo', key: null, mode: 'add' }), {
      type: 'set-todo-dirty',
      dirty: true,
    });
    expect(shellReducer(plain, { type: 'open-todo', key: null, mode: 'add' })).toBe(plain);
    // Another project is a new form.
    const other = shellReducer(typed, {
      type: 'open-todo',
      key: null,
      mode: 'add',
      start: { project: 'acme/autumn', personal: false },
    });
    expect(other.todoPanel).toMatchObject({ start: { project: 'acme/autumn' }, dirty: false });
  });

  it('keeps its order when another task replaces the open one', () => {
    const s = shellReducer(ordered(open()), { type: 'open-todo', key: 'b.md', mode: 'edit' });
    expect(s.todoPanel).toMatchObject({ key: 'b.md', mode: 'edit', order: ['a.md', 'b.md', 'c.md'] });
  });

  it('steps through the order, back to reading, and stops at the ends', () => {
    let s = ordered(shellReducer(open(), { type: 'set-todo-mode', mode: 'edit' }));
    s = shellReducer(s, { type: 'todo-step', dir: 1 });
    expect(s.todoPanel).toMatchObject({ key: 'b.md', mode: 'read' });
    s = shellReducer(shellReducer(s, { type: 'todo-step', dir: 1 }), { type: 'todo-step', dir: 1 });
    expect(s.todoPanel?.key).toBe('c.md');
    s = shellReducer(shellReducer(s, { type: 'todo-step', dir: -1 }), { type: 'todo-step', dir: -1 });
    expect(shellReducer(s, { type: 'todo-step', dir: -1 })).toBe(s);
    expect(s.todoPanel?.key).toBe('a.md');
  });

  it('holds a question and drops it with the dirty flag', () => {
    let s = shellReducer(open(), { type: 'set-todo-dirty', dirty: true });
    s = shellReducer(s, { type: 'ask-todo', after: { type: 'close-todo' } });
    expect(s.todoPanel?.ask).toEqual({ type: 'close-todo' });
    expect(shellReducer(s, { type: 'keep-todo' }).todoPanel?.ask).toBeNull();
    expect(shellReducer(s, { type: 'set-todo-dirty', dirty: false }).todoPanel?.ask).toBeNull();
  });

  it('shuts whenever the Tasks drawer is closed or replaced', () => {
    const s = open();
    expect(shellReducer(s, { type: 'toggle-drawer', drawer: 'chats' }).todoPanel).toBeNull();
    expect(shellReducer(s, { type: 'close-drawer' }).todoPanel).toBeNull();
    expect(shellReducer(s, { type: 'open-help', page: null }).todoPanel).toBeNull();
    expect(shellReducer(s, { type: 'toggle-rail' }).todoPanel).not.toBeNull();
  });

  it('is never saved', () => {
    expect(JSON.parse(saveShell(open()))).not.toHaveProperty('todoPanel');
    expect(loadShell(JSON.stringify({ todoPanel: { key: 'a.md' } })).todoPanel).toBeNull();
  });
});

describe('section drawer', () => {
  it('open-section opens the one fixed drawer and records which section', () => {
    const s = shellReducer(base, { type: 'open-section', section: 'workbench' });
    expect(s.drawer).toBe('section');
    expect(s.section).toBe('workbench');
  });

  it('toggle-section opens, closes on the same section, and switches to another', () => {
    const open = shellReducer(base, { type: 'toggle-section', section: 'workbench' });
    expect(open.drawer).toBe('section');
    expect(shellReducer(open, { type: 'toggle-section', section: 'workbench' }).drawer).toBeNull();
    const other = shellReducer(open, { type: 'toggle-section', section: 'processes' });
    expect(other.drawer).toBe('section');
    expect(other.section).toBe('processes');
  });

  it('opens over another drawer and is replaced by one, like any drawer', () => {
    const chats = shellReducer(base, { type: 'open-drawer', drawer: 'chats' });
    expect(shellReducer(chats, { type: 'open-section', section: 'workbench' }).drawer).toBe('section');
    const sect = shellReducer(base, { type: 'open-section', section: 'workbench' });
    expect(shellReducer(sect, { type: 'toggle-drawer', drawer: 'todos' }).drawer).toBe('todos');
    expect(shellReducer(sect, { type: 'close-drawer' }).drawer).toBeNull();
  });

  it('is never saved and never restored on reload', () => {
    const open = shellReducer(base, { type: 'open-section', section: 'workbench' });
    expect(JSON.parse(saveShell(open)).section).toBeUndefined();
    const back = loadShell(
      JSON.stringify({ ...JSON.parse(saveShell(open)), drawer: 'section', section: 'workbench' }),
    );
    expect(back.drawer).toBeNull();
    expect(back.section).toBeNull();
  });
});

describe('Customise Home (plan 2026-11-25-home-card-library, decision 15)', () => {
  const closed = { ...base, railWide: false };
  const open = { ...closed, homeCustomiseOpen: true };
  const show = { type: 'set-customise-home', open: true } as const;

  it('starts shut, and opening it leaves panelOpen untouched', () => {
    expect(DEFAULT_SHELL.homeCustomiseOpen).toBe(false);
    expect(shellReducer(closed, show)).toMatchObject({ homeCustomiseOpen: true, panelOpen: false });
    expect(shellReducer({ ...closed, panelOpen: true }, show)).toMatchObject({
      homeCustomiseOpen: true,
      panelOpen: true,
    });
    expect(shellReducer(open, { type: 'set-customise-home', open: false })).toMatchObject({
      homeCustomiseOpen: false,
      panelOpen: false,
    });
  });

  it('set-panel false shuts it too', () => {
    expect(shellReducer(open, { type: 'set-panel', open: false }).homeCustomiseOpen).toBe(false);
    expect(shellReducer({ ...open, panelOpen: true }, { type: 'set-panel', open: false })).toMatchObject({
      homeCustomiseOpen: false,
      panelOpen: false,
    });
  });

  it('is never saved, and always loads shut', () => {
    const saved = JSON.parse(saveShell(open)) as Record<string, unknown>;
    expect(saved).not.toHaveProperty('homeCustomiseOpen');
    expect(loadShell(JSON.stringify({ ...saved, homeCustomiseOpen: true })).homeCustomiseOpen).toBe(false);
  });

  it('give-way: opening a drawer shuts it when it would then float', () => {
    const drawer = { type: 'toggle-drawer', drawer: 'chats' } as const;
    expect(giveWay(open, drawer, 1399)).toMatchObject({ drawer: 'chats', homeCustomiseOpen: false });
    expect(giveWay(open, drawer, 1400)).toMatchObject({ drawer: 'chats', homeCustomiseOpen: true });
  });

  it('give-way: opening it closes the drawer when it could push without it, and floats under 1100px', () => {
    const drawerOpen = { ...closed, drawer: 'todos' as const };
    expect(giveWay(drawerOpen, show, 1200)).toMatchObject({
      drawer: null,
      homeCustomiseOpen: true,
      panelOpen: false,
    });
    expect(giveWay(drawerOpen, show, 1099)).toMatchObject({ drawer: 'todos', homeCustomiseOpen: true });
    expect(giveWay(drawerOpen, show, 1400)).toMatchObject({ drawer: 'todos', homeCustomiseOpen: true });
  });

  it('fit-to-width: a resize that makes a dock float shuts it', () => {
    const both = { ...open, drawer: 'todos' as const };
    expect(fitToWidth(both, 1399)).toMatchObject({
      drawer: 'todos',
      homeCustomiseOpen: false,
      panelOpen: false,
    });
    expect(fitToWidth(both, 1400)).toBe(both);
    expect(fitToWidth(open, 800)).toBe(open);
  });

  it('leaving Home shuts it; staying on Home leaves it alone', () => {
    expect(followHome(open, false).homeCustomiseOpen).toBe(false);
    expect(followHome(open, true)).toBe(open);
    expect(followHome(closed, false)).toBe(closed);
  });

  it('layout: on Home it is a panel wanted, with the same rules as This chat', () => {
    const home = { liveOnSheet: false, railOverride: false, onHome: true };
    const wide = { ...open, railWide: true };
    const l = layoutOf(wide, 1500, home);
    expect(l.panelShowing).toBe(true);
    expect(l.railHeld).toBe(true);
    expect(l.panelModal).toBe(false);
    // Under 1100px it floats over Home instead of squeezing it.
    expect(layoutOf(open, 1099, home)).toMatchObject({ panelShowing: true, panelModal: true });
    // Behind a floating drawer it is not showing.
    expect(layoutOf({ ...open, drawer: 'todos' }, 800, home).panelShowing).toBe(false);
  });

  it('layout: off Home it never shows, and panelOpen alone never shows it on Home', () => {
    expect(
      layoutOf(open, 1500, { liveOnSheet: false, railOverride: false, onHome: false }).panelShowing,
    ).toBe(false);
    expect(
      layoutOf({ ...closed, panelOpen: true }, 1500, {
        liveOnSheet: false,
        railOverride: false,
        onHome: true,
      }).panelShowing,
    ).toBe(false);
  });
});

describe('panelWidth', () => {
  it('is saved only once chosen, and a bad saved value loads as the default', () => {
    expect(JSON.parse(saveShell(DEFAULT_SHELL))).not.toHaveProperty('panelWidth');
    expect(loadShell(saveShell({ ...DEFAULT_SHELL, panelWidth: 900 })).panelWidth).toBe(900);
    expect(loadShell(JSON.stringify({ panelWidth: 'wide' })).panelWidth).toBeNull();
    expect(loadShell(JSON.stringify({ panelWidth: -4 })).panelWidth).toBeNull();
    expect(loadShell('not json').panelWidth).toBeNull();
  });
  it('set-panel-width stores a width or clears it, leaving the other widths alone', () => {
    const wide = shellReducer({ ...base, viewerWidth: 1100 }, { type: 'set-panel-width', width: 880 });
    expect(wide).toMatchObject({ panelWidth: 880, viewerWidth: 1100, chatDrawerWidth: null });
    expect(shellReducer(wide, { type: 'set-panel-width', width: null }).panelWidth).toBeNull();
    expect(shellReducer(wide, { type: 'set-panel-width', width: 880 })).toBe(wide);
  });
});

describe('a floating panel (AppSlot.panelFloats)', () => {
  const panelOpen = { ...base, panelOpen: true };
  const drawerOpen = { ...base, drawer: 'chats' as const };
  const both = { ...base, drawer: 'todos' as const, panelOpen: true };

  it('giveWay: opening it keeps the drawer, where a pushing panel would close it', () => {
    const open = { type: 'set-panel', open: true } as const;
    expect(giveWay(drawerOpen, open, 1399)).toMatchObject({ drawer: null, panelOpen: true });
    expect(giveWay(drawerOpen, open, 1399, drawerOpen.railWide, true)).toMatchObject({
      drawer: 'chats',
      panelOpen: true,
    });
  });

  it('giveWay: opening a drawer closes it at any width, even where a pushing panel would stay', () => {
    const open = { type: 'open-drawer', drawer: 'chats' } as const;
    expect(giveWay(panelOpen, open, 1800)).toMatchObject({ drawer: 'chats', panelOpen: true });
    expect(giveWay(panelOpen, open, 1800, panelOpen.railWide, true)).toMatchObject({
      drawer: 'chats',
      panelOpen: false,
    });
  });

  it('fitToWidth: a resize leaves it open beside a pushing drawer, and closes it for a floating one', () => {
    expect(fitToWidth(both, 1399).panelOpen).toBe(false);
    expect(fitToWidth(both, 1399, both.railWide, true)).toBe(both);
    expect(fitToWidth(both, 700, both.railWide, true).panelOpen).toBe(false);
  });

  it('layoutOf: it is modal at any width and never holds the rail to icons', () => {
    const wideRail = { ...panelOpen, railWide: true };
    const plain = layoutOf(wideRail, 1800, { liveOnSheet: true, railOverride: false });
    expect(plain).toMatchObject({ panelModal: false, railHeld: true });
    const floats = layoutOf(wideRail, 1800, { liveOnSheet: true, railOverride: false, panelFloats: true });
    expect(floats).toMatchObject({ panelModal: true, railHeld: false, railShowsNames: true });
    expect(floats.modes.panelOverlays).toBe(true);
    const shut = layoutOf({ ...wideRail, panelOpen: false }, 1800, {
      liveOnSheet: true,
      railOverride: false,
      panelFloats: true,
    });
    expect(shut.panelModal).toBe(false);
  });
});
