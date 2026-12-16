---
id: approvals-and-questions
title: Approvals and questions
area: chats
order: 3
summary: Say yes or no when Claude asks to change something, or answer its questions.
benefit: You stay in control, and Claude never changes things behind your back.
roles: all
related: [talking-to-claude, how-often-claude-asks, chats-drawer, home]
since: 0.36.0
reviewed: 2026-12-16
---

## What it does

Sometimes Claude needs to check with you. It shows a card in the chat. You answer, and Claude carries on.

## Why it helps

- Nothing important changes without your say-so.
- You can say no, and tell Claude what to do instead.
- Claude can ask when it isn't sure, rather than guess.

## How to use it

An approval card says **Needs your approval**. It names what Claude wants to do, such as run a command.

1. Read what Claude wants to do.
2. Press **Allow** to say yes.
3. Press **Don't allow** to say no. Use **If you say no, tell Claude why (optional)** to explain.

![Claude asking permission to change a file, with Allow and Don't allow buttons.](images/approval-card.webp)

When Claude asks a question, a card shows the answers to pick from. Pick one, or use **Or type your own answer**. Then press **Send answer**. Some questions let you pick more than one.

Before Claude merges or pushes work, a card asks **Are you sure you want to merge and push?** That means sending the work to GitHub, where the team shares it. The card lists the changes going out. Say yes to go ahead, or press **No, not now**. These cards ask every time.

## Good to know

- Too many cards? See [How often Claude asks](help:how-often-claude-asks).
- Claude saves files and makes folders in the Brain without asking. Commands still ask.
- Still asked about every Brain file? In the Terminal app, type `cd ~/agencybrain`, then `claude`. Say yes when it asks if you trust the folder.
- Brain folder somewhere else? See [Choosing your Brain folder](help:choosing-your-brain-folder).
- Cortex keeps a list of what Claude asked and what you chose. It stays on your Mac.
- Some cards also offer **Allow for this chat**. That says yes to this kind of change for the rest of the chat. The card says what it covers.
- Claude waits until you answer.
- A force push can overwrite work already on GitHub, so its card starts with a **Take care** warning. The brain's own daily sync doesn't ask.
- Only owners and scouts can change Cortex itself. Ask Claude for a change and it offers to add your idea to the TDS Cortex Feedback project.

## Try this

Ask Claude to "Rename my notes file", then press **Don't allow** and say why.
