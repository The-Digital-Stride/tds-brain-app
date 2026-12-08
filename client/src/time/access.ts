import type { Role } from '../../../shared/contract.ts';
import { useStore } from '../store.tsx';
import { useTime } from './store.ts';

/**
 * Who sees Log time, Start timer and the timer bar: the same people My day is for (its `roles` in
 * `shell/apps.ts`; Time.test.tsx fails if the two drift apart). Kept here, not read from the app list, so a project
 * page doesn't pull every app into its imports.
 */
export const TIME_ROLES: readonly Role[] = ['owner', 'scout'];

/**
 * Who sees the Toolbox address and connection in Settings, and may share files with clients: every known team member
 * (plan 2026-12-07-share-with-clients, decision 9). My day, Log time and the timer stay with TIME_ROLES.
 */
export const TOOLBOX_ROLES: readonly Role[] = ['owner', 'scout', 'team'];

export function useTimeAllowed(): boolean {
  const { boot } = useStore();
  const role = boot?.identity.role;
  return role !== undefined && TIME_ROLES.includes(role);
}

/** Allowed and Toolbox connected: the Log time and Start timer controls show only then. */
export function useTimeVisible(): boolean {
  const allowed = useTimeAllowed();
  const { connected } = useTime();
  return allowed && connected === true;
}
