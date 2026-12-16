import type { AppPermissionMode } from '../../shared/contract.ts';

/** The short name of each mode: the choices in Settings → Claude → Approvals, and the value in "This chat" → Details. */
export const APPROVALS_SHORT: Record<AppPermissionMode, string> = {
  default: 'Ask each time',
  acceptEdits: 'Ask for commands',
  auto: 'Safety check',
};

const SENTENCES: Record<AppPermissionMode, string> = {
  default:
    'Claude asks before most commands, and before it changes a file unless your Brain already allows it.',
  acceptEdits:
    'Claude creates, changes, moves and deletes files in the brain folder without asking, and asks before other commands.',
  auto: "Claude Code's own safety check decides. Claude saves and changes files in the brain folder without asking, and those changes sync to the team. Risky steps are blocked or put to you.",
};

export function approvalsSentence(mode: AppPermissionMode): string {
  return SENTENCES[mode];
}
