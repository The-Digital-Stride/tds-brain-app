/**
 * Share with client, the server side (plan docs/plans/2026-12-07-share-with-clients.md): what server/index.ts builds.
 * The real service talks to Toolbox over My day's connection (decision 9); demo mode's fake never leaves the
 * process (decision 45, demo.ts).
 */
import type { BrainReaders } from '../../shared/contract.ts';
import type { ProjectKey } from '../../shared/projects-contract.ts';
import { readClientContacts } from './contacts.ts';
import { type CortexShareService, createShareService, type ShareToolbox } from './service.ts';

export { createDemoShare } from './demo.ts';
export type { CortexShareService, ShareToolbox } from './service.ts';
export { ShareServiceError } from './service.ts';

export interface RealShareDeps {
  /** The brain's root: contacts are read from its client folders, read only. */
  root: string;
  brain: Pick<BrainReaders, 'libraryFile' | 'libraryScopes' | 'library'> & {
    projectsIndex?: () => Promise<{ byKey(key: ProjectKey): { title: string } | null }>;
  };
  toolbox: ShareToolbox;
  log?: (line: string) => void;
}

export function createRealShare(deps: RealShareDeps): CortexShareService {
  return createShareService({
    toolbox: deps.toolbox,
    brain: deps.brain,
    contacts: (slug) => readClientContacts(deps.root, slug),
    // Shown to staff in Toolbox only (contract: ShareCreateRequest.project). The file is one this person can see,
    // so its project is too. The item's own project keys, when the library filled them.
    projectName: async (item) => {
      const key = item.projects?.[0];
      if (!key) return null;
      return (await deps.brain.projectsIndex?.())?.byKey(key)?.title ?? null;
    },
    ...(deps.log ? { log: deps.log } : {}),
  });
}
