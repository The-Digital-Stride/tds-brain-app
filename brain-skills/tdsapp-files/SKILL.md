---
name: tdsapp-files
description: Delete an image or document from the library the way TDS Cortex does, put a deleted file back, see what's been deleted, or add a new file to a client's (or your personal) Files or Images folder - through one small script that moves a deleted file into tdsapp-deleted/, keeps it for 30 days, then erases it, copies an added file in without overwriting anything, and writes every client delete, put-back, erase and add to a team log. USE WHEN someone says "delete that file", "delete the old logo from Acme's folder", "put back the file I deleted", "restore the report I deleted yesterday", "what was deleted?", "who deleted that file?", "save this PDF to Acme's files", "add this image to the client's images", or asks to bin a client file or a template. Deletes: only client files (anyone on the team) and templates (the owner and scouts). Not for to-dos (use tdsapp-todo). TDS Cortex also runs this script for its bin buttons, its daily clear-out and its to-do uploads.
version: 0.7
last_updated: 2026-12-08
roles: owner, scout, team
maturity: draft
members: false
agency: true
---

# tdsapp-files

One script that deletes library files, puts them back and erases them for good after 30 days, and
adds new files to the library. TDS Cortex runs it for the bin button on library files and for files
uploaded to a to-do, so a change made here or in the app comes out the same, and nothing else moves,
adds or erases these files.

Released to the whole team for the first release (Ian, 2026-11-25).

## How it works

- **Delete** moves the file into its own folder in `tdsapp-deleted/`, named for the time it was
  deleted, such as `tdsapp-deleted/20261115-102030-a1b2c3/clients/acme/brand/logo.png`. Next to it,
  `record.json` says where it came from, who deleted it, when, and when it will be erased.
- **Put back** moves it to where it was, making its folder again if that has gone.
- **Erase** happens 30 days after the delete. The app does it when it starts and once a day; run
  `purge` to do it now. Git history still has the file, so it isn't gone from the brain's history.
- **Add** copies a file from outside the brain into `clients/<client>/files/` (documents) or
  `clients/<client>/images/` (images), or into `personal/files/` or `personal/images/`, making the
  `files` or `images` folder if it isn't there yet. It never overwrites: if the name is taken, it saves
  `quote (2).pdf`, then `quote (3).pdf`, and so on, and replies with the name it used. Personal files
  stay on this Mac: they never sync, so nobody else can open them. It also takes web pages (`.html`,
  `.htm`) into `files/`, at most 5 MB and not UTF-16, saved byte for byte (version 0.7).
- **The log**: every delete, put-back and erase, and every add to a client folder, adds one line to
  `tdsapp-deleted/log/<your-name>.<this-mac>.jsonl`, which syncs to the whole team. One file per person
  per Mac, so two Macs never write to the same file.

`tdsapp-deleted/` is deleted files, not sources. Don't quote them, search them for facts or use them
as current work.

## How to run it

Send one JSON object on stdin and name the action:

```bash
echo '{"path":"clients/acme/brand/old-logo.png"}' \
  | node .claude/skills/tdsapp-files/scripts/tdsapp-files.cjs delete
```

| Action | Fields | What it does |
|---|---|---|
| `delete` | `path`; optional `expect`, `via`, `by_name` | Moves the file at `path` (from the brain folder, forward slashes) into a new holding folder and logs it. Replies with its `holding` id and `purge_after`. |
| `restore` | `holding`; optional `via`, `by_name` | Puts that holding folder's file back where it was and logs it. |
| `list-deleted` | none | Lists what's waiting in `tdsapp-deleted/`, newest first: path, who, when, when it will be erased, its `holding` id, and `changed_after_deletion` when the file's size no longer matches the record. |
| `purge` | optional `via` | Erases every holding folder more than 30 days old and logs each file erased. |
| `add` | `source`, `path`; optional `via`, `by_name` | Copies the file at `source` (a full path outside the brain) to `path`, such as `clients/acme/files/quote.pdf`. Replies with the `path` it was saved at, which has a number added when the name was taken. Logs client adds only. |
| `add-artifact` | `url`, `path`; optional `source`, `title`, `description`, `partial`, `copied`, `via`, `by_name` | Files a claude.ai artifact in a project: `path` is exactly `clients/<client>/projects/<project>/files/<name>.html` or `personal/projects/<project>/files/<name>.html` (the project folder and its `project.md` card must already exist). With `source` (a full path to an `.html` or `.htm` file outside the brain, at most 5 MB, not UTF-16) it saves a copy with the artifact's address written into it; without, it saves a link card and needs a `title`. Never overwrites (a number is added). Replies `{"ok":true,"action":"add-artifact","path":…,"kind":"copy"|"link"}`. |
| `add-link` | `url`, `path`, `title`; optional `type`, `note`, `via`, `by_name` | Saves a web address in a project as a small link page: `path` is the same shape as for `add-artifact`. The address must be an ordinary `https://` or `http://` web address: it refuses a user name or password in it, a local address, a claude.ai artifact address (use `add-artifact`), and anything with a password, key or token in it. `title` is 1-200 characters, `note` up to 300, `type` a short lower-case word (`live`, `staging`, `cms`, `analytics`, `ads`, `design`, `docs`, `hosting` or `other`; `other` when not sent). Never visits the address and never overwrites (a number is added). Replies `{"ok":true,"action":"add-link","path":…,"url":…}`. |
| `edit-link` | `path`, `expect`, `url`, `title`; optional `type`, `note` (web link), `description` (claude.ai card), `via`, `by_name` | Changes a saved link in place: a web link saved by `add-link` or a claude.ai link card saved by `add-artifact`. `expect` is required (the library's version of the file). The file keeps its name and its added date. It must be exactly as the skill wrote it: a copied claude.ai page, a hand-made page or a link changed by hand is refused, never overwritten. A web link stays a web link (the same address rules as `add-link`) and a card stays a claude.ai address. `type` not sent keeps the saved type. Refused while the brain is syncing. Replies `{"ok":true,"action":"edit-link","path":…,"url":…,"kind":"web"|"card"}`. |
| `capabilities` | none | `{"ok":true,"action":"capabilities","version":"0.7","features":["files-delete-v1","files-add-v1","files-artifact-v1","files-link-v1","files-link-edit-v1","files-add-html-v1"]}` |

`via` names the tool (such as `TDS Cortex`); it's `tdsapp-files skill` when not sent. `expect` is
the library's version of the file (`<bytes>-<modified time in ms>`): if the file has changed since,
nothing is deleted.

It prints one line of JSON: `{"ok":true,…}` or `{"ok":false,"code":…,"error":…}`. Exit 0 means it
worked, exit 2 means it refused, anything else means something went wrong. The codes are
`bad-request`, `not-found`, `not-allowed`, `changed` (the file changed since it was listed), `exists`
(something is already where the file would go back) and `internal`. Tell the person in a plain
sentence what happened, or why it didn't.

### From a chat

- **"Delete that file"**: confirm the exact file with the person first, then run `delete`. Tell them
  it's kept for 30 days and can be put back.
- **"Put back the file I deleted"**: run `list-deleted`, find the right one by path, person and time,
  check with the person if more than one could fit, then run `restore` with its `holding` id. If it
  says `exists`, a file is already at that path: ask what they want, and never move or overwrite it
  yourself.
- **"Save this to Acme's files"**: check which client with the person, then run `add` with the
  file's full path as `source` and `clients/<client>/files/<name>` (or `images/` for an image) as
  `path`. Tell them the name it was saved under. A file for no client goes in `personal/files/` or
  `personal/images/`; say it stays on this Mac only.
- **"What was deleted?"**: run `list-deleted` and give the file names, who deleted each and when, and
  when each will be erased. Mention any marked `changed_after_deletion`: someone edited it after it was
  deleted, so the copy waiting is their newer one.

Never move, copy or erase anything in `tdsapp-deleted/` by hand, and never edit `record.json` or the
log.

### From Claude Code

When someone in Claude Code asks to save a claude.ai artifact into a project (they give its
`https://claude.ai/artifact/…` or `https://claude.ai/code/artifact/…` address):

1. Read it with the Artifact tool's `read` action, or use the published local file if there is one.
2. **Copy it** (pass the page as `source`) only when the read says all three: no runtime
   capabilities, no artifact type, and no published files besides the page itself. Add `partial`
   when some parts only work on claude.ai.
3. **Otherwise run without `source`**: it files a link card (give a `title`, and a `description` if
   useful) that opens the artifact on claude.ai. Don't save a copy that would be broken.
4. A Claude Docs document may instead be exported to PDF or Markdown and added with `add`.

Tell the person the path it was saved at and whether it's a copy or a link.

To save an ordinary web address (a staging login, a live site, a dashboard) in a project, run `add-link`
with a `title` the person would recognise, such as "Weightmans: Umbraco staging login". Never put a
password, key or token in the note or the address; if the address has one, ask for the plain page address.

To change a saved link (a new address, name, type, note or description), run `edit-link` with its `path` and
the `expect` version from the library (`<bytes>-<modified ms>`), sending every field as it should end up.

## What it refuses

It says no rather than guessing. For `delete` and `restore`:

- anything outside `clients/<client>/` and `templates/`: personal files, to-dos, `tdsapp-deleted/`
  itself, and the places the library never lists (folders starting with a dot, `node_modules`,
  `clients/_…`, a client's `config/`, `crm/data/` and `context/google-ads/data/`), in any mix of
  capitals;
- templates, unless you're the owner or a scout. Who you are comes from this Mac's git email (or name, when no
  email is set) in `.team-config/roles.json`, never from what the caller sends;
- `CLAUDE.md`, `AGENTS.md` and `README.md` anywhere, and a client's `profile.md`;
- deleting a project's own record inside `clients/<client>/projects/<project>/`: its card
  (`project.md`), its contract terms (`retainer.md`) and anything in its `updates/` or `months/`
  folders (since 0.3). Other files in a project folder delete as usual, and one deleted before 0.3
  can still be put back;
- anything that isn't an image or document the library lists (png, jpg, jpeg, webp, gif, avif, svg,
  pdf, md, txt, docx, html, htm, csv, xlsx, pptx);
- folders, links, and paths that go through a link;
- files git ignores (kept on one Mac only, such as `clients/*/data/semrush-rankings.csv`), because a
  copy moved into `tdsapp-deleted/` would sync to everyone. It also refuses when git can't check, or
  the brain isn't a git folder;
- putting back over something: it replies `exists` and changes nothing. A `record.json` that's been
  changed by hand gets the same checks as a delete, so it can't put a file anywhere else.

For `add`:

- any `path` but `clients/<client>/files/<name>`, `clients/<client>/images/<name>`,
  `personal/files/<name>` or `personal/images/<name>` (exactly those folder names, one level deep);
- a client folder that isn't there (it never makes one) or a `personal/` folder that isn't there;
  either one, or its `files`/`images` folder, being a link or a file;
- in `images/`, anything but png, jpg, jpeg, webp and gif; in `files/`, anything but pdf, md, txt,
  docx, csv, xlsx, pptx, html and htm (no svg or avif, which can carry code); a web page over 5 MB
  or starting with a UTF-16 byte-order mark; and a `source` whose type
  differs from the name it's saved under;
- a `source` that isn't a full path to a regular file, is a link, is already inside the brain, or is
  over 32 MB;
- `CLAUDE.md`, `AGENTS.md` and `README.md`, names starting with a dot, and the places the library
  never lists;
- a client file git would ignore (it has to reach the team), and a personal file git wouldn't ignore
  (it must never sync). It also refuses when git can't check, the brain isn't a git folder, or the
  folder is inside a separate git project;
- a client file from someone who isn't on the team in `.team-config/roles.json`.

`purge` erases nothing while a git merge or rebase is under way or the brain's sync is running
(`.claude/sync.lockdir`). It only erases a holding folder whose name and `record.json` both say it's
more than 30 days old, and it never touches `log/` or `tdsapp-deleted/README.md`.

## Backward compatibility

Everything it writes is versioned (`"v": 1`), and readers skip fields and actions they don't know.
An app without this skill doesn't show a bin. Older copies of the app and the brain's other skills
don't read `tdsapp-deleted/`.

Version 0.2 only adds `add`. `delete`, `restore`, `purge` and `list-deleted` work exactly as in 0.1.
Its log lines use the new action `add`, with `holding` empty; readers that only know delete,
restore and purge skip them. An older script answers `add` with `unknown action`, which is why the
app checks `capabilities` for `files-add-v1` before it offers an upload. Added files are ordinary
library files, so older apps list and open them as before.

Version 0.4 only adds `add-artifact`; every other action works exactly as in 0.3. It logs client
adds as `add`, like `add` does, so readers need no change. An older script answers `add-artifact`
with `unknown action`, which is why the app checks `capabilities` for `files-artifact-v1` first.
The saved files are ordinary `.html` library files with a few `tds-artifact-*` meta tags, so older
apps list and open them as before.

Version 0.5 only adds `add-link`; every other action, `add-artifact` included, works exactly as in 0.4. It
logs client adds as `add`. An older script answers `add-link` with `unknown action`, which is why the app
checks `capabilities` for `files-link-v1` first. The saved files are ordinary `.html` library files with a
few `tds-link-*` meta tags straight after the doctype and an "Open link" button, so older apps list and open
them as before.

Version 0.6 only adds `edit-link`; every other action works exactly as in 0.5. It logs a client change as
`edit`, with `holding` empty; readers that don't know it skip it. An older script answers `edit-link` with
`unknown action`, which is why the app checks `capabilities` for `files-link-edit-v1` before it shows Edit.
A changed file is byte for byte what `add-link` or `add-artifact` would write for its new values and its
original date, so older apps read it as before.

Version 0.7 only lets `add` take `.html` and `.htm` into `files/` (checks: at most 5 MB, not UTF-16; the
bytes are saved unchanged), and lists `files-add-html-v1` in `capabilities`. Every other action and type works
exactly as in 0.6. An older script refuses a web page as a type it doesn't take, which is why the app checks
`capabilities` for `files-add-html-v1` before it sends one.
