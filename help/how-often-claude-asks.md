---
id: how-often-claude-asks
title: How often Claude asks
area: settings
order: 6
summary: Choose whether Claude asks before most steps, or only the risky ones.
benefit: Fewer cards to press, and you still get a say on the risky steps.
roles: all
related: [approvals-and-questions, settings, levels]
since: 0.126.0
reviewed: 2026-12-16
---

## What it does

Claude shows a card when it needs your yes. **Approvals**, on the **Claude** tab in Settings, sets how often that happens.

## Why it helps

- Routine work carries on without you.
- You can go back to seeing every card at any time.

## How to use it

1. Open Settings from the rail, then the **Claude** tab.
2. Find **Approvals**.
3. Press one of the three choices.

- **Same as Claude Code**: Cortex follows the Claude Code settings on this Mac. It stays on this until you choose.
- **Ask each time**: Claude asks before most commands. It also asks before it changes a file, unless your Brain already allows it.
- **Safety check**: Claude Code looks at each step itself. Safe steps run without a card. Risky ones are stopped, or Claude asks you. Claude changes files in the Brain without asking, and those changes sync to the team.

![The Approvals part of Settings, with its three choices.](images/approvals-setting.webp)

## Good to know

- Your choice works at once, in open chats too.
- The safety check can miss things. For work on a client's live account, ask Claude to show you the change first.
- Merging and pushing always ask, whichever you choose.
- Your choice is kept on this Mac. It doesn't change the terminal.

## Try this

Press **Safety check**, then ask Claude to list the files in a client's folder.
