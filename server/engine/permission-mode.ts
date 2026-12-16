/**
 * Which approval mode a chat runs in: the person's choice in Settings → Claude → Approvals, else their own Claude
 * Code setting (A18). With neither, the app asks, though the terminal may not: newer Claude Code starts in `auto`
 * there. Modes that stop asking altogether are never passed on.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppPermissionMode, ApprovalsChoice } from '../../shared/contract.ts';

/** `permissions.defaultMode` from one settings file, or undefined when the file does not set it. */
function readDefaultMode(file: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const permissions = (parsed as Record<string, unknown>).permissions;
  if (typeof permissions !== 'object' || permissions === null || Array.isArray(permissions)) return undefined;
  return (permissions as Record<string, unknown>).defaultMode;
}

/**
 * Reads `~/.claude/settings.json`, then the brain's `.claude/settings.json`, then its
 * `.claude/settings.local.json`; the last file that sets the mode wins. `acceptEdits` may come from
 * any of them, `auto` only from the person's own file (a brain file saying `auto` counts as
 * `default`). Only those two pass through; everything else (including `bypassPermissions`, `dontAsk` and `plan`)
 * becomes `default`. Reads that one field only and never logs file contents.
 */
export function resolvePermissionMode(brainPath: string, homeDir: string): AppPermissionMode {
  let value: unknown;
  const files: { file: string; shared: boolean }[] = [
    { file: join(homeDir, '.claude', 'settings.json'), shared: false },
    // The brain's files sync to the whole team: one shared file must never switch everyone to `auto`.
    { file: join(brainPath, '.claude', 'settings.json'), shared: true },
    { file: join(brainPath, '.claude', 'settings.local.json'), shared: true },
  ];
  for (const { file, shared } of files) {
    const found = readDefaultMode(file);
    if (found === undefined) continue;
    value = shared && found === 'auto' ? 'default' : found;
  }
  return value === 'auto' || value === 'acceptEdits' ? value : 'default';
}

export interface ApprovalMode {
  /** The choice in Settings on this Mac; null follows Claude Code. */
  choose(choice: ApprovalsChoice | null): void;
  /** The mode to use now. The Claude Code files are read afresh each time. */
  resolve(brainPath: string, homeDir: string): AppPermissionMode;
}

/** Holds the Settings choice, so the engine and Settings always give the same answer. */
export function createApprovalMode(initial: ApprovalsChoice | null): ApprovalMode {
  let chosen = initial;
  return {
    choose(choice) {
      chosen = choice;
    },
    resolve: (brainPath, homeDir) => chosen ?? resolvePermissionMode(brainPath, homeDir),
  };
}
