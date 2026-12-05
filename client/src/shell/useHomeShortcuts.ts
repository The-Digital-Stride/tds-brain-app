import { useMemo } from 'react';
import { HOME_SHORTCUT_DRAWERS, HOME_SHORTCUT_PLACES } from '../../../shared/contract.ts';
import { skillsMenuVisible } from '../help/visibility.ts';
import type { ShortcutSources } from '../state/home-layout.ts';
import { useStore, useToolSnapshot } from '../store.tsx';
import { APP_ALIASES, APPS } from './apps.ts';
import { DRAWER_LABELS } from './Rail.tsx';
import { useShell } from './ShellProvider.tsx';
import { SECTIONS, toolFor, toolView, visibleTools } from './sections.ts';

/** The places and drawers a shortcut can open, in rail order, each named as the rail names it. */
const PLACES = HOME_SHORTCUT_PLACES.flatMap((id) => {
  // Images is Files now (an alias): a saved Images shortcut keeps its name and opens Files on the Images tab, but
  // is no longer offered for a new one (`legacy`).
  if (APP_ALIASES[id]) return [{ id, title: 'Images', legacy: true }];
  const app = APPS.find((a) => a.id === id);
  return app ? [{ id, title: app.title }] : [];
});
const DRAWERS = HOME_SHORTCUT_DRAWERS.map((id) => ({ id, title: DRAWER_LABELS[id] }));

/**
 * What a shortcut can point at, for Home and the Customise Home panel: the tools this person may see, the rail's
 * places and the Chats and Tasks drawers. Never a skill. `tools` stays null while the ads list has loaded nothing
 * yet, so a tool shortcut waits instead of looking gone. `hasSkills`: the Pinned skills card is this person's
 * (owners and scouts, `skillsMenuVisible`).
 */
export function useHomeShortcuts(): {
  sources: ShortcutSources;
  hasGm: boolean;
  hasAds: boolean;
  hasSkills: boolean;
} {
  const { boot, openTool, openView } = useStore();
  const { dispatch } = useShell();
  const snap = useToolSnapshot();
  const skills = boot?.skills;
  const sources = useMemo<ShortcutSources>(
    () => ({
      tools:
        snap.ads === null
          ? null
          : SECTIONS.flatMap((section) =>
              visibleTools(section, snap).map((tool) => ({
                section: section.id,
                tool: tool.id,
                title: toolFor(toolView(section.id, tool.id))?.tool.title ?? tool.title,
              })),
            ),
      toolTitle: (section, tool) => toolFor(toolView(section, tool))?.tool.title,
      places: PLACES,
      drawers: DRAWERS,
      actions: {
        openTool: (section, tool) => openTool(section, tool),
        openPlace: (id) => openView(`app:${id}`),
        openDrawer: (id) => dispatch({ type: 'open-drawer', drawer: id }),
      },
    }),
    [snap, openTool, openView, dispatch],
  );
  return {
    sources,
    hasGm: (skills ?? []).some((s) => s.name === 'gm'),
    hasAds: snap.ads?.visible === true,
    hasSkills: skillsMenuVisible(boot?.identity.role ?? 'unknown'),
  };
}
