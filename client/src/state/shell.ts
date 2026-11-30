/**
 * Shell state: the rail, the drawers, the panel, the palette and the single-key switch.
 * Separate from the data store; held by `ShellProvider` and saved to localStorage.
 * Contract: client/src/shell/contract.ts.
 */
import type {
  DockModes,
  DockModesOf,
  DrawerName,
  LoadShell,
  PanelTab,
  SaveShell,
  ShellAction,
  ShellReducer,
  ShellState,
  TodoAddStart,
} from '../shell/contract.ts';

export const DEFAULT_SHELL: ShellState = {
  railWide: false,
  drawer: null,
  helpReturn: null,
  section: null,
  helpPage: null,
  helpOpened: 0,
  panelOpen: false,
  panelTab: 'files',
  panelFile: null,
  paletteOpen: false,
  viewer: null,
  todoPanel: null,
  singleKeys: true,
  viewerWidth: null,
  chatDrawerWidth: null,
  panelWidth: null,
  homeCustomiseOpen: false,
};

/** Below this width the rail is always icons only. */
export const RAIL_NAMES_FROM = 900;

// The drawers a saved state may restore. Help and a section are never one: it opens on a person's action, on a page chosen then.
const DRAWERS: readonly DrawerName[] = ['chats', 'todos', 'skills'];
// A saved tab not listed here (the removed `steps`) loads as the default.
const TABS: readonly PanelTab[] = ['files', 'details'];

/** Opens `drawer`. Help over another drawer remembers it; any other drawer forgets the return. */
function withDrawer(state: ShellState, drawer: DrawerName): ShellState {
  if (drawer === 'help') {
    return { ...state, drawer, helpReturn: state.drawer === 'help' ? state.helpReturn : state.drawer };
  }
  return { ...state, drawer, helpReturn: null };
}

/** Shuts Help and reopens the drawer it replaced. */
function closeHelp(state: ShellState): ShellState {
  return state.drawer === 'help' ? { ...state, drawer: state.helpReturn, helpReturn: null } : state;
}

/** The to-do panel belongs to the To-dos drawer: with any other drawer (or none), it is shut. */
function withPanelRule(state: ShellState): ShellState {
  return state.todoPanel !== null && state.drawer !== 'todos' ? { ...state, todoPanel: null } : state;
}

/** Two add-form starting points are the same: the same project and scope, or neither set. */
export function sameStart(a: TodoAddStart | null, b: TodoAddStart | null): boolean {
  return a === b || (a !== null && b !== null && a.project === b.project && a.personal === b.personal);
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

/** The panel's own actions. A to-do panel that isn't open ignores all but `open-todo`. */
function todoPanelReducer(state: ShellState, action: ShellAction): ShellState {
  const panel = state.todoPanel;
  switch (action.type) {
    case 'open-todo':
      // The add form already open where this one would start: leave it as it is, typing and all.
      if (
        action.mode === 'add' &&
        panel?.mode === 'add' &&
        sameStart(panel.start ?? null, action.start ?? null)
      ) {
        return state;
      }
      return {
        ...state,
        todoPanel: {
          key: action.key,
          mode: action.mode,
          dirty: false,
          ask: null,
          order: panel?.order ?? [],
          start: action.mode === 'add' ? (action.start ?? null) : null,
        },
      };
    case 'set-todo-mode':
      return panel === null || panel.mode === action.mode
        ? state
        : { ...state, todoPanel: { ...panel, mode: action.mode } };
    case 'set-todo-dirty':
      return panel === null || panel.dirty === action.dirty
        ? state
        : { ...state, todoPanel: { ...panel, dirty: action.dirty, ...(action.dirty ? {} : { ask: null }) } };
    case 'set-todo-order':
      return panel === null || sameOrder(panel.order, action.order)
        ? state
        : { ...state, todoPanel: { ...panel, order: action.order } };
    case 'todo-step': {
      if (panel === null || panel.key === null) return state;
      const at = panel.order.indexOf(panel.key);
      const next = panel.order[at + action.dir];
      if (at < 0 || next === undefined) return state;
      return { ...state, todoPanel: { ...panel, key: next, mode: 'read', dirty: false, ask: null } };
    }
    case 'close-todo':
      return panel === null ? state : { ...state, todoPanel: null };
    case 'ask-todo':
      return panel === null ? state : { ...state, todoPanel: { ...panel, ask: action.after } };
    case 'keep-todo':
      return panel === null || panel.ask === null ? state : { ...state, todoPanel: { ...panel, ask: null } };
    default:
      return state;
  }
}

export const shellReducer: ShellReducer = (state, action) => withPanelRule(coreReducer(state, action));

const coreReducer: ShellReducer = (state, action) => {
  switch (action.type) {
    case 'open-todo':
    case 'set-todo-mode':
    case 'set-todo-dirty':
    case 'set-todo-order':
    case 'todo-step':
    case 'close-todo':
    case 'ask-todo':
    case 'keep-todo':
      return todoPanelReducer(state, action);
    case 'toggle-rail':
      return { ...state, railWide: !state.railWide };
    case 'toggle-drawer':
      if (state.drawer !== action.drawer) return withDrawer(state, action.drawer);
      return action.drawer === 'help' ? closeHelp(state) : { ...state, drawer: null };
    case 'open-drawer':
      return state.drawer === action.drawer ? state : withDrawer(state, action.drawer);
    case 'open-section':
      return { ...withDrawer(state, 'section'), section: action.section };
    case 'toggle-section':
      return state.drawer === 'section' && state.section === action.section
        ? { ...state, drawer: null }
        : { ...withDrawer(state, 'section'), section: action.section };
    case 'open-help':
      return { ...withDrawer(state, 'help'), helpPage: action.page, helpOpened: state.helpOpened + 1 };
    case 'close-help':
      return closeHelp(state);
    case 'close-drawer':
      return state.drawer === null ? state : { ...state, drawer: null, helpReturn: null };
    case 'toggle-panel':
      return { ...state, panelOpen: !state.panelOpen };
    case 'set-panel':
      // Closing the right panel closes it whatever it shows, Customise Home included.
      if (!action.open && state.homeCustomiseOpen)
        return { ...state, panelOpen: false, homeCustomiseOpen: false };
      return state.panelOpen === action.open ? state : { ...state, panelOpen: action.open };
    case 'set-customise-home':
      return state.homeCustomiseOpen === action.open ? state : { ...state, homeCustomiseOpen: action.open };
    case 'set-panel-tab':
      return state.panelTab === action.tab && state.panelFile === null
        ? state
        : { ...state, panelTab: action.tab, panelFile: null };
    case 'show-chat-file':
      return {
        ...state,
        panelOpen: true,
        panelTab: 'files',
        panelFile: action.key === null ? null : { chat: action.chat, key: action.key },
      };
    case 'set-palette':
      return state.paletteOpen === action.open ? state : { ...state, paletteOpen: action.open };
    case 'open-viewer':
      return { ...state, viewer: action.viewer };
    case 'update-viewer': {
      const shown = state.viewer;
      if (shown === null || shown.kind === 'page' || shown.item.id !== action.viewer.item.id) return state;
      return { ...state, viewer: action.viewer };
    }
    case 'close-viewer':
      return state.viewer === null ? state : { ...state, viewer: null };
    case 'set-single-keys':
      return state.singleKeys === action.on ? state : { ...state, singleKeys: action.on };
    case 'set-viewer-width':
      return state.viewerWidth === action.width ? state : { ...state, viewerWidth: action.width };
    case 'set-chat-drawer-width':
      return state.chatDrawerWidth === action.width ? state : { ...state, chatDrawerWidth: action.width };
    case 'set-panel-width':
      return state.panelWidth === action.width ? state : { ...state, panelWidth: action.width };
    default:
      return state;
  }
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export const loadShell: LoadShell = (raw) => {
  if (raw === null) return { ...DEFAULT_SHELL };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_SHELL };
  }
  if (!isRecord(parsed)) return { ...DEFAULT_SHELL };
  const bool = (key: keyof ShellState, fallback: boolean) =>
    typeof parsed[key] === 'boolean' ? (parsed[key] as boolean) : fallback;
  const drawer = DRAWERS.find((d) => d === parsed.drawer) ?? null;
  const panelTab = TABS.find((t) => t === parsed.panelTab) ?? DEFAULT_SHELL.panelTab;
  return {
    railWide: bool('railWide', DEFAULT_SHELL.railWide),
    drawer,
    helpReturn: null,
    section: null,
    helpPage: null,
    helpOpened: 0,
    panelOpen: bool('panelOpen', DEFAULT_SHELL.panelOpen),
    panelTab,
    panelFile: null,
    paletteOpen: false,
    viewer: null,
    todoPanel: null,
    singleKeys: bool('singleKeys', DEFAULT_SHELL.singleKeys),
    viewerWidth: savedWidth(parsed.viewerWidth),
    chatDrawerWidth: savedWidth(parsed.chatDrawerWidth),
    panelWidth: savedWidth(parsed.panelWidth),
    // Never saved: Customise Home is always shut after a reload.
    homeCustomiseOpen: false,
  };
};

export const saveShell: SaveShell = (state) =>
  JSON.stringify({
    railWide: state.railWide,
    drawer: state.drawer,
    panelOpen: state.panelOpen,
    panelTab: state.panelTab,
    singleKeys: state.singleKeys,
    // Only a chosen width is saved; the default is the absence of one.
    ...(state.viewerWidth === null ? {} : { viewerWidth: state.viewerWidth }),
    ...(state.chatDrawerWidth === null ? {} : { chatDrawerWidth: state.chatDrawerWidth }),
    ...(state.panelWidth === null ? {} : { panelWidth: state.panelWidth }),
  });

/** A saved width in px, or null for anything that isn't one (a hand-edited or older save). */
function savedWidth(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
}

/** Push or float, so pushing never squeezes the sheet below 480px. */
export const dockModes: DockModesOf = (width, state) => ({
  drawerOverlays: width < (state.railWide ? 1060 : RAIL_NAMES_FROM),
  panelOverlays: width < (state.drawer ? 1400 : 1100),
});

/** The right panel is wanted: This chat's (`panelOpen`) or Customise Home. Which one shows depends on the sheet. */
function panelWanted(state: ShellState): boolean {
  return state.panelOpen || state.homeCustomiseOpen;
}

/** Shuts the right panel, whatever it shows. */
function withoutPanel(state: ShellState): ShellState {
  return { ...state, panelOpen: false, homeCustomiseOpen: false };
}

/**
 * The reducer plus the rule that the two docks give way to each other when both cannot push:
 * the most recent wins. Opening a drawer closes a panel that would then float. Opening the panel
 * closes the drawer when the panel could push without it; under 1100px the panel floats instead.
 * Customise Home is the right panel too, so the same rules apply to it.
 * `panelFloats`: the sheet's tool always floats its panel (`AppSlot.panelFloats`). It floats whatever the width, so
 * opening it never closes the drawer, and opening a drawer closes it as it would any floating panel.
 */
export function giveWay(
  state: ShellState,
  action: ShellAction,
  width: number,
  railShowsNames = state.railWide,
  panelFloats = false,
): ShellState {
  const next = shellReducer(state, action);
  const shown = (s: ShellState) => ({ ...s, railWide: railShowsNames });
  const openedDrawer = next.drawer !== null && next.drawer !== state.drawer;
  const openedPanel =
    (next.panelOpen && !state.panelOpen) || (next.homeCustomiseOpen && !state.homeCustomiseOpen);
  if (openedDrawer && panelWanted(next) && (panelFloats || dockModes(width, shown(next)).panelOverlays)) {
    return withoutPanel(next);
  }
  if (
    !panelFloats &&
    openedPanel &&
    next.drawer !== null &&
    dockModes(width, shown(next)).panelOverlays &&
    !dockModes(width, shown({ ...next, drawer: null })).panelOverlays
  ) {
    return { ...next, drawer: null };
  }
  return next;
}

/** After a resize: when both docks are open and one of them must float, the panel closes. */
export function fitToWidth(
  state: ShellState,
  width: number,
  railShowsNames = state.railWide,
  panelFloats = false,
): ShellState {
  if (state.drawer === null || !panelWanted(state)) return state;
  const modes = dockModes(width, { ...state, railWide: railShowsNames });
  // A panel that always floats sits over a pushing drawer at any width; only a floating drawer shuts it.
  if (panelFloats) return modes.drawerOverlays ? withoutPanel(state) : state;
  return modes.drawerOverlays || modes.panelOverlays ? withoutPanel(state) : state;
}

/** Customise Home belongs to Home: once another page is on the sheet, it is shut (decision 15). */
export function followHome(state: ShellState, onHome: boolean): ShellState {
  return !onHome && state.homeCustomiseOpen ? { ...state, homeCustomiseOpen: false } : state;
}

/** How the desk is laid out right now: the rail as it shows, the dock modes, and what is modal. */
export interface Layout {
  /** The rail shows names: chosen, wide enough, and not held to icons by the panel. */
  railShowsNames: boolean;
  /** The panel is showing, so the rail is held to icons (unless the person overrode it). */
  railHeld: boolean;
  /** Dock modes for the rail as it shows. */
  modes: DockModes;
  /** A drawer is open and floating. */
  drawerModal: boolean;
  /** The panel is open, a live chat (or, for Customise Home, Home) is on the sheet, and no floating drawer is over it. */
  panelShowing: boolean;
  /** The panel is showing and floating. */
  panelModal: boolean;
}

export function layoutOf(
  state: ShellState,
  width: number,
  {
    liveOnSheet,
    railOverride,
    onHome = false,
    panelFloats = false,
  }: {
    liveOnSheet: boolean;
    railOverride: boolean;
    /** The sheet's tool always floats its panel (`AppSlot.panelFloats`): modal at any width, and the rail isn't held. */
    panelFloats?: boolean;
    /** Home is on the sheet, where the right panel is Customise Home (`homeCustomiseOpen`), not This chat. */
    onHome?: boolean;
  },
): Layout {
  const chosen = state.railWide && width >= RAIL_NAMES_FROM;
  const panelWanted = (state.panelOpen && liveOnSheet) || (state.homeCustomiseOpen && onHome);
  const pass = (held: boolean) => {
    const railShowsNames = chosen && !held;
    const natural = dockModes(width, { ...state, railWide: railShowsNames });
    const modes = panelFloats ? { ...natural, panelOverlays: true } : natural;
    const drawerModal = state.drawer !== null && modes.drawerOverlays;
    return { railShowsNames, modes, drawerModal, panelShowing: panelWanted && !drawerModal };
  };
  // A narrower rail only makes a drawer less likely to float, so a second pass settles it.
  // A floating panel takes no room from the sheet, so it never holds the rail to icons.
  let p = pass(panelWanted && !railOverride && !panelFloats);
  // Only names can be held: with icons chosen there is nothing to tuck away.
  const railHeld = chosen && p.panelShowing && !railOverride && !panelFloats;
  if (!railHeld) p = pass(false);
  return { ...p, railHeld, panelModal: p.panelShowing && p.modes.panelOverlays };
}

/**
 * The rail toggle (button or `[`). With no panel showing, or under 900px, it flips the person's
 * choice. While the panel shows: if names are showing because the person overrode the hold, the
 * press re-hides them (override off, choice kept); otherwise it shows the names now (override on)
 * and records names as the choice, so a person who had icons sees the names they asked for.
 */
export function toggleRail(
  state: ShellState,
  width: number,
  { panelShowing, railOverride }: { panelShowing: boolean; railOverride: boolean },
): { railWide: boolean; railOverride: boolean } {
  if (!panelShowing || width < RAIL_NAMES_FROM) return { railWide: !state.railWide, railOverride };
  if (railOverride) return { railWide: state.railWide, railOverride: false };
  return { railWide: true, railOverride: true };
}
