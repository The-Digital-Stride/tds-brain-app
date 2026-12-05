import { lazy } from 'react';
import { documentsSearch } from '../apps/documents/search.ts';
import { imagesSearch } from '../apps/images/search.ts';
import type { AppSlot } from './contract.ts';

/**
 * The Files app (`client/src/apps/documents`): the images, documents and links the server lists from the brain.
 * Images used to be an app of its own; it is an alias now (`APP_ALIASES`), so old shortcuts and links still work.
 * The Projects app (`client/src/apps/projects`) is the next. They share `client/src/apps/shared` and are always on
 * the rail. Each loads its code only when first opened; its search source sits outside that lazy chunk
 * (`search.ts` in each app), so the global search never loads the screens. Search keeps two result groups, Images
 * and Documents, and both open Files.
 */
function filesApp(): AppSlot {
  const ui = () => import('../apps/documents/ui.ts');
  return {
    id: 'documents',
    title: 'Files',
    icon: 'doc',
    Sheet: lazy(() => ui().then((m) => ({ default: m.FilesSheet }))),
    Panel: lazy(() => ui().then((m) => ({ default: m.FilesPanel }))),
    panelLabel: 'File details',
    // Search reads two kinds from the server, so Files has two result groups, Images then Documents (plan
    // 2026-12-05-files-area, decision 10); both open Files.
    search: imagesSearch,
    extraSearch: [documentsSearch],
  };
}

/**
 * Old app ids that open another app: `app:images` is Files on its Images tab. `openView` rewrites the view
 * (`client/src/store.tsx`); an old shortcut, link or help page that names the old id keeps working.
 */
export const APP_ALIASES: Readonly<Record<string, string>> = { images: 'documents' };

function projectsApp(): AppSlot {
  const ui = () => import('../apps/projects/ui.ts');
  return {
    id: 'projects',
    title: 'Projects',
    // The projects' own search group lives in search-sources.ts (plan 2026-11-20-projects-system, decision 14).
    icon: 'folder',
    Sheet: lazy(() => ui().then((m) => ({ default: m.ProjectsSheet }))),
    search: null,
  };
}

function myDayApp(): AppSlot {
  const ui = () => import('../apps/my-day/ui.ts');
  return {
    id: 'my-day',
    title: 'My day',
    icon: 'clock',
    // Owners and scouts only until release (plan 2026-11-28-time-my-day, decision 1).
    roles: ['owner', 'scout'],
    Sheet: lazy(() => ui().then((m) => ({ default: m.MyDaySheet }))),
    Panel: lazy(() => ui().then((m) => ({ default: m.MyDayPanel }))),
    panelLabel: 'Entry',
    // Entries hold the person's own work notes; the global search doesn't read them.
    search: null,
  };
}

/**
 * Apps on the rail. The rail shows an "Apps" group only when this has entries, and the view
 * `app:<id>` shows the matching `Sheet`. A new app needs a tour step too (`client/src/tour/steps.ts`);
 * `client/src/tour/steps.test.ts` fails until it has one.
 */
export const APPS: AppSlot[] = [filesApp(), projectsApp(), myDayApp()];
