---
id: picking-the-client
title: Picking the client
area: home
order: 2
summary: Tell Claude which client a chat is about, or let Cortex work it out.
benefit: Claude uses the right client's notes, so answers fit the job.
roles: all
related: [home, talking-to-claude, project-chats, settings, pinned]
since: 0.38.0
reviewed: 2026-12-04
---

## What it does

Each new chat can be about one client. The **Chat for** picker, inside the message box, tells Claude which one. Claude then reads that client's notes. The list has a heading for each client, with **No project** first and then its open projects. Finished projects are left out. A chat for a project is filed under that project. The chat shows the same "Client · Project" before and after you press **Send**.

Chat for starts from **Working on**, the chip in the top bar. Cortex keeps **Working on** after a reload. A chat opened from a project or task starts on that project. Changing Chat for never changes **Working on**.

If a kept **Working on** can't be used, Cortex clears it and says why.

## Why it helps

- Answers use the right client's facts.
- Filed notes and files go to the right place.
- You don't have to name the client in every message.

## How to use it

1. Click the **Chat for** picker on Home.
2. Leave it on **Auto** to let Cortex guess from your first message.
3. Or pick a client (**No project** under its name) or a project. Type to search.
4. Choose **No client** if the job isn't about one.
5. Type your message and press **Send**.

![The message box on Home, with Chat for set to Auto.](images/home-start.webp)

If Cortex isn't sure, it asks **Which client is this for?** Pick a name, pick **No client**, or press **Cancel** to change your message.

## Good to know

- Auto only works on the first message of a new chat. Cortex first looks for a client's name in your message. If it can't tell, it sends that message and the client list to Jev, a TypeSafe service.
- If you pick a client, a project or **No client** yourself, nothing is sent to Jev. Nor is it when **Working on** set it.
- The picker remembers the clients you used recently.
- You can read this note in Settings, on the **General** tab, under **Working out the client**.
- Auto can also pick the project when your message names its code or full title.

## Try this

Type "What did we agree with Northwind last time?" with the picker on **Auto**, and see which client Cortex picks.
