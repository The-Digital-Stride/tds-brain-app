# Share with client: send a document to a client from Cortex, through Toolbox

Date: 2026-12-07 · Size: XL · Branch: `share-with-clients` (both repos) · Explainer: `docs/share-with-clients-explainer.html` (also published as a private page)

Repos: **Toolbox** = `tds-app-portal` (GitHub `The-Digital-Stride/tds-toolbox`), **Cortex** = `tds-brain-app`. This file is the master plan; a copy goes in Toolbox's `docs/plans/` with the same name.

## Objective

A person at TDS presses **Share with client** on an HTML or PDF file in Cortex, picks or types the client's email, and
Toolbox emails that person a secret link. The link opens a TDS-branded page showing the document, with **Download**,
**Approve** and **Ask for changes**. No sign-in for the client. The sharer sees in Cortex who has opened it and what
they answered, and can stop sharing at any time.

## User decisions (fixed)

- **U1. Whole team from day one.** Every known team member can share, not only owners and scouts.
- **U2. The client can Approve or Ask for changes in release 1**, as well as view and download.
- **U3. Secret link only.** Whoever holds the link can view. No sign-in, no email code.
- **U4. Toolbox sends the email; Cortex triggers it.**
- **U5. Visual explainer: yes.**
- **U6. The overseer makes the remaining product and design calls** (Ian, 2026-12-07 goal: "provide the overseer to make the calls"). Finish only when fully tested.
- Standing rules that bind this build: Cortex never writes brain files itself; nothing from a client reaches a project without the owner's yes; backward compatibility first; UK English in everything people read; land through pull requests; never push or merge without Ian.

## Facts established (2026-12-07, read from the code)

- Cortex already connects to Toolbox: PKCE "Connect to Toolbox", `tds_time_<64 hex>` token in the macOS Keychain, `server/time/toolbox-client.ts` (redirect refused, 10 s timeout, 2 MB answer cap). Cortex side is owners and scouts only (`server/http/time-routes.ts`); Toolbox side is admins only (`canUseTimeTool`) and 404s unless `TIME_TOOL_ENABLED=true`, which is **unset in production**.
- Toolbox has Resend (`lib/services/email-service.ts`; existing templates put names into HTML unescaped), a private Vercel Blob store (`PRIVATE_BLOB_READ_WRITE_TOKEN`, used by site backups), `@vercel/blob` 2.8 with `issueSignedToken` + `presignUrl` for `get` and `put` (size and content-type limits on put), `lib/secrets.ts` (`encryptSecret`), a Mongo-backed rate limiter, hashed single-use invite tokens (`lib/staff-invite.ts`), a monitored-cron wrapper, and shell-less public pages (`/status/[slug]`). Every response already carries `X-Robots-Tag: noindex, nofollow`.
- Vercel caps a function's request body at 4.5 MB, so a PDF cannot be posted through a Toolbox route.
- Cortex shows HTML in a sealed frame under `PAGE_PREVIEW_CSP` (`server/http/security.ts`) and PDFs in the browser's reader. An HTML file over 5 MB has no view.
- Cortex reads a client's contacts (name, email, main) from `business.md` (`server/brain/business-contacts.ts`).
- Toolbox's `apps/portal/.env.local` points at the live database, and a dev server creates new indexes there. Nothing in this build runs against it: tests and browser checks use an in-memory MongoDB.

## Decisions

### A. Shape

1. **Toolbox owns sharing; Cortex is the button.** The copy of the file, the links, the opens, the answers and the audit log live in Toolbox's database and private storage. Cortex keeps no record of its own and writes nothing to the brain.
   Plain: stop sharing in one place and it is stopped everywhere; a lost laptop loses nothing.
2. **A share is a copy, with versions.** Sharing uploads the file's bytes as version 1. Later edits in the brain do not change what the client sees until the sharer presses **Update shared copy**, which adds a version on the same links. An answer records which version it was given on.
   Plain: the client never sees a half-finished edit, and "Approved" always says which copy was approved.
3. **One secret link per recipient.** Each recipient of a document gets their own link, so opens, answers and switching off are per person.
   Plain: you can see that Sam opened it and Alex did not, and switch off only Alex's link.
4. **Release 1 shares files from a client's area only**: HTML (`.html`, `.htm`) up to 5 MB and PDF up to 25 MB, in a `client:<slug>` scope (project files included). Personal files, templates, images, Word files and chat pages are later releases.
   Plain: the button shows on client HTML and PDF files; everything else is unchanged.
5. **Off by default behind its own switch.** Toolbox: every share route and `/d/*` page answers 404 unless `CLIENT_SHARE_ENABLED=true`. It does not depend on `TIME_TOOL_ENABLED`.
   Plain: the new public page does not exist on the live site until Ian switches it on. Switching it on or off means changing the setting in Vercel and redeploying (a few minutes); one share can be stopped at once from the admin page.

### B. The connection (who Cortex is)

6. **One connection, with scopes.** `TimeToken` gains `scopes: ('time' | 'share')[]`; a token with no field reads as `['time']`. The prefix stays `tds_time_` so installed Cortex copies keep working. At exchange, scopes are worked out from what is switched on and what the person's role allows: `share` for any active staff user when sharing is on; `time` for admins when the time tool is on. Share routes need `share`; time routes are unchanged (admin role + their flag) and additionally need `time`.
   Plain: people press Connect to Toolbox once. Someone who connected before this release connects again once, because they never agreed to let Cortex send client emails.
7. **Connect is open when either feature is on.** `/time-connect`, `POST /api/time/connect` and `POST /api/time/token` answer when `isTimeToolEnabled() || isClientShareEnabled()`, for any active staff user who would get at least one scope. The Allow page lists exactly the powers the token will get.
   Plain: the Allow page tells each person the truth about what they are allowing.
8. **`resolveShareActor(request)`** (new, `lib/share/actor.ts`): bearer token (scope `share`) or staff session; role and active status re-read from `User` on every request; with an `Authorization` header there is no cookie fallback. The sharer's name and email always come from `User`, never from Cortex.
   Plain: a leaver's Cortex stops being able to share the moment their Toolbox account is switched off.
9. **Cortex opens the connection to the whole team.** `/api/time/status|connect|disconnect|address` and the callback work for every known team member; My day and every other time route stay owners and scouts. Settings shows the Toolbox connection to everyone.
   Plain: any teammate can connect; only owners and scouts still see time recording.
10. **Toolbox address default.** Order stays `TDS_TOOLBOX_URL` → `settings.toolboxUrl` → none. Release 1 does not hard-code the live address (it is not in either repo); the share sheet says how to set it, and Ian can give the address for a default in a follow-up.
    Plain: each teammate pastes the Toolbox address once in Settings, until we ship it as the default.

### C. Sending (Cortex → Toolbox)

11. **Three calls, one press.** (a) `POST /api/share/documents` with the details and a `requestId` → a pending document and an upload address. (b) Cortex's server `PUT`s the bytes to that address. (c) `POST /api/share/documents/:id/send` → Toolbox checks the stored file, makes the links and sends the emails. Emails are only ever sent in (c), after the file is proven to be there.
    Plain: a client can never get a link to a document that failed to upload.
12. **Upload address.** Production: a presigned `put` URL on the private Blob store, scoped to one pathname, 10 minutes, with `maximumSizeInBytes` and `allowedContentTypes`. Development and tests: a disk driver (`SHARE_STORAGE_DIR`) whose address is `PUT /api/share/uploads/<ticket>`; the disk driver refuses to load when `VERCEL` is set or `NODE_ENV=production`.
    Plain: big PDFs go straight to storage, and tests never need the real storage.
13. **Cortex only uploads to an address it trusts.** `https` and a host ending `.blob.vercel-storage.com`, or the connected Toolbox origin itself. Redirects refused. The bearer token is sent only to the Toolbox origin, never to the storage host.
    Plain: a wrong or hostile answer cannot make Cortex send a client's file, or its key, somewhere else.
14. **Toolbox checks the stored file before sending.** Size within the cap and equal to what was declared; a PDF starts `%PDF-`; an HTML file is valid UTF-8 with no NUL byte; sha256 of the stored bytes equals the declared one. A failed check deletes the blob and refuses.
    Plain: only real PDFs and web pages are ever shown to a client.
15. **Idempotent.** `requestId` (a UUID made per press) is unique per person: a repeated create returns the same document, and a repeated send never emails twice.
    Plain: a flaky connection or a double click cannot send the client two emails.
16. **Limits.** At most 5 recipients per send and 10 per document; message 1,000 characters, plain text; expiry 30, 90 (default) or 180 days; per person 30 sends an hour (`share-sends`), 600 reads an hour (`share-reads`). Bodies capped at 64 KB and read from the stream.
    Plain: nobody, and no stolen laptop, can use Toolbox to mail-bomb people from our address.
17. **Who may see and change a share.** Its creator and Toolbox admins. A teammate does not see other people's shares in release 1.
    Plain: you manage your own shares; owners can see and stop any of them in Toolbox.
18. **Cortex shares only what the person can see.** The file is found through the library's own checked read (`libraryFile` + `openChecked`), which already hides restricted projects and refuses links out of the brain. The server re-reads the file and hashes it itself; the browser sends only the item id.
    Plain: the Share button cannot be used to send a file the person isn't allowed to open.
19. **Wrong-client guard.** The sheet lists the client's contacts from `business.md`. A typed address that is not one of them needs a tick: "This is the right person at <client>". The server enforces the tick (`confirmedOffList`).
    Plain: sending Client A's report to Client B takes a deliberate extra step, not a slip.

### D. The client's page

20. **`/d/<token>`**, shell-less, `force-dynamic`, `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`, `noindex`. The token is 32 random bytes (base64url, 43 characters); only its sha256 is the lookup key.
    Plain: the link cannot be guessed, is never listed by Google, and is never passed on to other sites.
21. **The link also stored encrypted** (`encryptSecret`, `select: false`) so the sharer can **Copy link** and **Send again** without the old email's link dying. Lists never carry links; `POST /api/share/links/:id/url` returns one on request, to the creator or an admin, and logs it.
    Plain: "Send again" re-sends the same link, so the client's first email still works.
22. **The document never sees the link's secret.** The page embeds `/d/file/<ticket>`, where the ticket is a 10-minute HMAC-signed pass for one version of one file (key derived from `ENCRYPTION_KEY`). Scripts inside a shared HTML page can read only their own address, which holds the ticket, never the token that can Approve.
    Plain: even a hijacked script inside a document cannot approve it or keep access after ten minutes.
23. **HTML runs sealed.** `/d/file/<ticket>` sends HTML with the same policy Cortex uses, so it looks as it did for the sharer: `sandbox allow-scripts allow-popups`, `default-src 'none'`, the same CDN allow-list for scripts, inline styles, Google Fonts, `data:`/`blob:` images, `connect-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `frame-ancestors 'self'`; plus `nosniff`, `no-store`, `no-referrer`. The header carries `sandbox`, so the page is sealed even when opened on its own.
    Plain: a shared page cannot read Toolbox's sign-in, call out to the internet, or pretend to be Toolbox.
24. **PDF.** Sent as `application/pdf`, `inline`, `nosniff`, `default-src 'none'; frame-ancestors 'self'` (no sandbox: browsers refuse a sandboxed PDF). Desktop shows it in the page; every size also gets **Open PDF** and **Download**, because phones do not show PDFs inside a page.
    Plain: the client can always read it, on a phone too.
25. **Serving the bytes.** The route streams from storage (`get(pathname, { access: 'private' })`). To verify before building: that a streamed function response may exceed 4.5 MB on Vercel. If not, PDFs over 4 MB are served by a 302 to a 5-minute presigned `get` URL and HTML sharing is capped at 4 MB.
    Plain: large PDFs still open; the plan has a fallback if the platform says no.
26. **Opened means a person opened it.** The page posts `/d/<token>/opened` from the browser after it loads; a plain fetch of the page by an email scanner does not count. Stored as first opened, last opened and a count.
    Plain: "Opened" in Cortex is not set off by the client's spam filter.
27. **Approve / Ask for changes.** `POST /d/<token>/respond` with `{ decision, name, comment?, version }`: never on GET; `Origin` must match; JSON only; name 1–80 characters; comment up to 2,000, required for "changes"; refused if `version` is not the current one (the page says "this document was updated, reload"). Answers are append-only; the latest is the status. Limits: 10 an hour per link, 60 per 10 minutes per address.
    Plain: a client can change their mind, every answer is kept, and nobody can approve by accident or by a scanner following a link.
28. **Not a signature.** The page and the Cortex help say the answer is a record that the link's holder pressed the button, with the name they typed.
    Plain: we do not promise more proof than a secret link gives.
29. **One message for every dead link.** Unknown, stopped and expired links all answer 404 with the same page: "This link isn't available any more. Ask your contact at The Digital Stride for a new one." Rate limit: 120 page loads per 10 minutes per address.
    Plain: nobody can tell from the outside whether a guessed link ever existed.
30. **Link address.** Built from `SHARE_PUBLIC_ORIGIN` when set, else `NEXTAUTH_URL`.
    Plain: a nicer client-facing address can be added later with one setting.

### E. Email

31. **Invite.** From `The Digital Stride <RESEND_FROM_EMAIL>`, `replyTo` the sharer. Subject: "<Sharer> at The Digital Stride shared “<title>” with you". HTML and plain-text parts. Says who shared it, the client's name, the optional message, a **View document** button, the date the link stops working, and "Anyone with this link can view the document, so only forward it to people who should see it."
    Plain: the client sees a named person, and Reply goes to that person.
32. **Everything put into an email is escaped** (`escapeHtml`), subjects have control characters stripped and are capped at 200 characters, and the personal message is plain text with line breaks kept and no links made.
    Plain: nobody can smuggle a fake button or a hidden link into an email from our address.
33. **Answer email to the sharer** when a client responds: the decision, the name typed, the comment, the document's title and client. No link secret in it.
    Plain: you hear about an approval at once, even with Cortex closed.
34. **A failed email does not lose the share.** The link is made, `emailState: 'failed'` is shown, and **Send again** retries. Resend outcomes go through the existing service-incident tracking.
    Plain: if email is down you can copy the link and send it yourself.

### F. Stopping, expiry and tidy-up

35. **Stop sharing** (whole document) and **Switch off this link** (one recipient) take effect on the next request. Expiry is checked on every request, not only by the sweep.
    Plain: stopped means stopped, at once.
36. **Sweep.** New monitored cron `/api/cron/share-sweep`, daily at 03:20: marks documents past `expiresAt`, deletes stored files 30 days after a document stopped or expired, deletes uploads never sent after 24 hours. Records stay (title, recipients, answers, audit), without the file.
    Plain: old client documents do not sit in storage for ever, but the record of what was approved is kept.
37. **Audit log.** `ShareEvent`, add-only: created, sent, re-sent, opened, downloaded, answered, updated, recipient added, link switched off, stopped, expired, purged, link copied; with the actor and time. No document content, no link secret, no IP address (a salted hash of the address only for rate limits, in the existing limiter).
    Plain: for any shared document we can say who sent it to whom, when, and what happened to it.

### G. Toolbox screens

38. **Admin page `/admin/shared-documents`** (admins): every share, newest first, with client, sharer, recipients, state, opens and answers, and **Stop sharing**. No client-page tab in release 1.
    Plain: owners can see and stop anything shared in the agency's name.
39. **Client matching is soft.** A share stores the brain's client `{ slug, name }` and, when exactly one active Toolbox `Client` has that name (case-insensitive), its id. Nothing is blocked when there is no match.
    Plain: sharing never fails because the client is spelled differently in Toolbox; the match is a head start for the CRM work.

### H. Cortex screens

40. **Share with client** button in the Files detail panel for a shareable file (decision 4), and in the file viewer's bar. Not connected: the sheet explains and offers **Connect to Toolbox**. Old token: **Connect again to share**. Sharing switched off in Toolbox (404): "Sharing isn't switched on in Toolbox yet."
    Plain: the button always says what to do next.
41. **The sheet** (a normal Cortex form sheet using `useSheetHold`): who (contact ticks plus "Add another address"), an optional message, "Link works for" (30 / 90 / 180 days), "They can approve or ask for changes" (on), a plain summary line, **Send**. After sending: each recipient with **Copy link**.
    Plain: two choices and a button for the usual case.
42. **Shared with client** section in the detail panel: per recipient, sent date, Opened / Not opened yet, the latest answer with its comment; **Copy link**, **Send again**, **Switch off**; for the document, **Add someone**, **Update shared copy** (shown with "This file has changed since you shared it" when the hash differs), **Stop sharing**. A small **Shared** mark on the file's row, turning to **Approved** or **Changes asked**.
    Plain: everything about a shared file is on the file.
43. **Fresh on demand.** Cortex asks Toolbox when Files opens on a client, when a file's panel opens, after every action, and on **Refresh**. Matching a share to a file is by brain path. No background polling in release 1; the answer email is the alert.
    Plain: no new background work on anyone's Mac.
44. **Nothing from the client goes into the brain.** Answers and comments are shown from Toolbox only. Filing an answer in a project's updates is a later release and will need the sharer's click (the email rule).
    Plain: a client's comment cannot land in a project without a person choosing to put it there.
45. **Demo mode** has a built-in fake share service (two shared files, one approved) so help pictures and browser checks need no Toolbox.
46. **Help standard.** `help/share-with-client.md`, a picture, a What's new note and, if the overseer says so, a tour step. Toolbox: a release note for admins and `docs/architecture/client-sharing.md`.

### I. Backward compatibility

47. Old Cortex + new Toolbox: unchanged (time tokens keep working, new field optional). New Cortex + old Toolbox: share calls get 404 → "not switched on yet"; time unchanged. Old tokens + new Toolbox: time works, share says connect again. No brain file format changes, no brain skill changes. New Toolbox collections only; one new optional field on `TimeToken`; no change to an existing index.

## Pre-review additions (binding; where one differs from a decision above, this wins)

Overseer (Fable) and security expert (Opus), 2026-12-07. Each claim was checked in the code by the lead.

### Overseer's calls (U6)

- **O1 Share with client.** "Publish" sounds public. Plain: the button says what it does.
- **O2 Scopes on the token.** Plain: no old connection quietly gains the power to email clients.
- **O3 Creator and admins only.** Toolbox cannot see Cortex's restricted projects, so wider would leak them. Plain: you manage your own shares.
- **O4 Keep the encrypted link.** Plain: Send again never breaks the first email, and Copy link is the fallback when email fails.
- **O5 On demand only.** Plain: the answer email is the alert.
- **O6 No tour step.** Plain: it is a button, not a new place.
- **O7 New daily cron.** Plain: if tidy-up fails it shows under its own name.
- **O8 Admin page only.** Plain: owners look in one place.
- **O9 Limits accepted, counting emails not presses:** 30 emails an hour and 100 a day per person. Plain: a stolen laptop can send far fewer emails.
- **O10 Update shared copy ticks "Tell them" by default; an answer given on an older copy shows as Shared, not Approved.** Plain: "Approved" always means the copy the client can see now.
- **O11 One live share per file per person.** Sharing a file that is already shared adds people to it. Toolbox answers `409 conflict` with the existing `documentId` when a live share by the same person has the same client slug and path. Plain: no duplicates of one file.
- **O12 Toolbox address as the built-in default: needs Ian** (the address is in neither repo). Until he gives it, decision 10 stands. Plain: teammates paste the address once, or not at all once Ian confirms it.

### Changes to the decisions

48. **(replaces 13) The upload address.** A presigned `put` goes to `https://vercel.com/api/blob/?pathname=…` (`defaultVercelBlobApiUrl` in `@vercel/blob` 2.8.2), not the storage host. Cortex allows exactly: origin `https://vercel.com` with a path starting `/api/blob/`, or the connected Toolbox origin with a path starting `/api/share/uploads/`. Nothing else. A fixture made by calling the real `presignUrl` with a made-up signed token pins the shape in both repos' tests.
    Plain: Cortex sends a client's file to exactly two places and refuses anywhere else.
49. **(adds to 12) Presign options.** `allowOverwrite: false`, `addRandomSuffix: false`, bare content types (`text/html`, `application/pdf`), `maximumSizeInBytes` = the kind's cap. `ShareUploadTarget.headers` carries every header the store needs (including `x-content-type`). Because a second PUT is refused, Cortex treats a refused PUT as "may already be there" and goes on to send; Toolbox's hash check (14) decides.
    Plain: once Toolbox has checked a file, nobody can swap it.
50. **(replaces 25) Stream, no fallback.** Vercel: "The response body size limit is 4.5 MB, except for streamed responses". `/d/file/<ticket>` returns the storage stream itself and never buffers.
    Plain: big PDFs open through Toolbox.
51. **(replaces 24's policy) PDFs go out under Cortex's own tested policy:** `default-src 'none'; object-src 'self'; frame-ancestors 'self'`. Proved in headed Chrome, Firefox and Safari (headless Chromium has no PDF reader).
    Plain: without it Chrome can show a blank box instead of the PDF.
52. **Download and Open PDF never use an old ticket.** They go to `GET /d/<token>/file[?download=1]`, which checks the link, makes a fresh ticket and redirects (302) to `/d/file/<ticket>`. The frame on the page is rendered with a ticket address directly, so the document inside never sees the token.
    Plain: a client who reads for twenty minutes can still press Download.
53. **The file route checks the link too.** A ticket is refused when its link is off, or its document is stopped, expired or on another version (35).
    Plain: switching a link off also cuts off a page that is already open.
54. **HTML only inside the frame.** `/d/file/<ticket>` refuses HTML when `Sec-Fetch-Dest` is present and is not `iframe` (absent, on an old browser, is allowed). PDFs may open on their own. Every answer from `/d/*`, errors and HEAD included, sets its security headers in the route code. The `next.config.ts` rule for `/d/:token` must not match `/d/file/*` (two policies would block the frame). The page copies Cortex's "this page tried to leave" notice when the frame loads a second time (`client/src/apps/shared/Viewer.tsx`).
    Plain: a shared page cannot be opened on its own to pose as a Toolbox page, and cannot quietly send its contents elsewhere.
55. **Approve and Opened use `fetch`, never a form.** The page is `no-referrer`, so a form post would send `Origin: null` and be refused.
    Plain: otherwise Approve would fail in real browsers.
56. **(tightens 6 and 7) Consent is recorded.** The scopes shown on the Allow page are stored with the one-time code (`TimeConnectCode.scopes`). At exchange the token gets only those that are still allowed. `lib/time/tokens.ts:77` (admins only) becomes "at least one scope allowed".
    Plain: Cortex gets exactly the powers the person saw and agreed to.
57. **Disconnect works for everyone.** `DELETE /api/time/token`, `GET /api/time/connections` and `DELETE /api/time/connections/[id]` answer for any token or session owner when either feature is on. TB-1 owns those routes.
    Plain: otherwise Disconnect would not really disconnect, and after five connects a teammate is locked out for three months.
58. **One email per press, guaranteed.** Each link is claimed with a conditional update (`emailState: 'pending' → 'sending'`) before its email is sent, and Resend is given an `idempotencyKey` (document, link and send id). `ensureShareCollections()` (pattern: `ensureTimeCollections`) builds the unique indexes before the first write.
    Plain: two presses at the same moment still send one email.
59. **The send limit fails closed.** `share-emails` (30 an hour, 100 a day per person, counted per recipient) refuses when the limiter itself cannot be reached. Every other limit keeps the existing fail-open behaviour.
    Plain: if the counter is down, no client emails go out, rather than unlimited ones.
60. **Test drivers cannot run on the live site.** The disk storage driver and the folder mailer both refuse to load when `VERCEL` is set or `NODE_ENV=production`.
61. **Cortex upload.** Its own 5-minute timeout (the Toolbox client's 10 s is for JSON calls). The file is read once into memory (cap 25 MB) through the checked read; that same buffer is hashed and sent.
    Plain: a 25 MB PDF on home broadband gets time to finish, and what was checked is what is sent.
62. **Records are not kept for ever.** Two years after a document stops or expires, the sweep deletes its record, links, answers and audit lines (`recordRetentionDays: 730`). The lead's call, to be confirmed by the overseer at sign-off.
    Plain: clients' names, emails and comments are deleted after two years.
63. **Known and accepted:** the link is in the web address, so Vercel's request logs hold it; anyone who can read the hosting logs can see live links. Written into `docs/architecture/client-sharing.md`. A separate address for shared files (`SHARE_FILE_ORIGIN`) is the first hardening for release 2. The claim in 23 is reworded: a sealed page cannot read anyone's sign-in or call Toolbox; it could still *look* like Toolbox, which 54 limits.
64. **A real-storage check before merge, with Ian's yes:** one script that presigns, PUTs, reads back and deletes a test file in the private Blob store. Laptop tests use the disk driver and cannot prove this.

### Ownership changes

- TB-1 also owns `app/api/time/connections/**` and `packages/database/src/models/time-connect-code.ts`.
- TB-3 also owns `__tests__/shell-routes.test.ts`, `lib/shell-routes.ts` and the local start-up script `apps/portal/scripts/share-local.mjs` (in-memory MongoDB, disk storage, folder mailer, a seeded admin and a seeded user).
- CX-2 also owns `client/src/apps/documents/kind.tsx`, `client/src/apps/projects/ProjectFiles.tsx` and `client/src/apps/shared/library.css` (the row mark).

### Tests added

| Proves | Owner |
|---|---|
| a `team` role can connect and share in Cortex; My day stays owners and scouts (9) | CX-1 |
| disk driver and folder mailer refuse under `VERCEL` / production (60) | TB-2 |
| the server refuses an off-list address without the tick (19) | CX-1 |
| the link is given only to its creator or an admin, and logged (21) | TB-2 |
| the answer email: sent once, escaped, to the sharer (33) | TB-2 |
| a ticket dies when its link is switched off or its document stopped (35, 53) | TB-3 |
| client matching: one exact match sets the id, none or two leave it empty (39) | TB-2 |
| demo mode's fake share service answers every Cortex share route (45) | CX-1 |
| the presigned upload address shape, from the real SDK (48) | TB-2 and CX-1 |
| scopes stored at Allow are the most a token can get (56); Disconnect works for a non-admin (57) | TB-1 |
| two sends at once email once; limiter down = send refused (58, 59) | TB-2 |
| HTML refused outside a frame; headers on errors and HEAD (54) | TB-3 |
| the security expert's abuse checklist (kept in `docs/architecture/client-sharing.md`) | security reviewers |

## Calls for the overseer (decided above; kept for the record)

- O1. Name in the UI: **Share with client** (recommended) or "Publish to client".
- O2. Decision 6: scopes on the token (recommended) or role-only.
- O3. Decision 17: creator + admins only (recommended) or everyone who can see the file.
- O4. Decision 21: keep the link encrypted for Copy link / Send again (recommended) or hash-only with a new link on re-send.
- O5. Decision 43: on-demand refresh only (recommended) or a Home card / background check for answers.
- O6. Decision 46: tour step or not (recommended: no; it is a button inside Files, not a new place).
- O7. Decision 36: a new daily cron (recommended) or fold the sweep into an existing job.
- O8. Decision 38: admin page only (recommended) or also a tab on the client page.
- O9. Sizes and limits in decisions 4, 16 and 27.

## Contract

`docs/plans/2026-12-07-share-with-clients-contract.ts`: the wire between Cortex and Toolbox, the limits, and the service signatures each side builds against. Copied to Toolbox as `apps/portal/lib/share/contract.ts` and to Cortex as `shared/share-contract.ts`; a test in each repo pins the wire part to the same fixture file.

## Team and file ownership

Lead: Fable (this session). Code Mode on, inherited by every agent.

| Role | Agent and model | Why this model | Owns (files) |
|---|---|---|---|
| Overseer | `overseer`, fable, high | plan critique, product calls (U6), sign-off | (read-only) |
| Security expert | `expert`, opus, high | public no-sign-in surface, tokens, email | (read-only) |
| TB-1 foundation | `builder`, opus | auth, tokens, data model | Toolbox: `packages/database/src/models/share-*.ts`, `time-token.ts`, the models index; `lib/share/{feature,access,actor,link-tokens,tickets,validate,http}.ts`; `lib/time/{tokens,actor,connect}.ts`; `app/time-connect/page.tsx`; `app/api/time/{connect,token}/route.ts`; `lib/rate-limit.ts`; `turbo.json` + their tests |
| TB-2 service | `builder`, opus | data integrity (send-once state machine), outside email | Toolbox: `lib/share/{storage,storage-blob,storage-disk,mailer,email-templates,service,sweep,wire}.ts`; `app/api/share/**`; `app/api/cron/share-sweep/route.ts`; `lib/cron-monitor/jobs.ts`; `vercel.json` + their tests |
| TB-3 public page | `builder`, opus | no-sign-in surface: permissions and headers | Toolbox: `lib/share/public.ts`; `app/d/**`; `next.config.ts`; `e2e/share-*.spec.ts` + their tests |
| TB-4 staff screen + docs | `builder`, sonnet | default (UI, docs) | Toolbox: `app/admin/shared-documents/**`; `lib/admin-pages.ts`; `lib/whats-new/release-notes.ts`; `docs/architecture/client-sharing.md`; `TECH_STACK.md`; `apps/portal/.env.example`; `CLAUDE.md` (one section) |
| CX-1 server | `builder`, opus | permissions (role gate split), upload allow-list | Cortex: `server/share/**`; `server/http/share-routes.ts`; `server/http/time-routes.ts`; route wiring in `server/http/routes.ts` / `server.ts`; `server/time/index.ts`; `ROUTES` in `shared/contract.ts` + their tests |
| CX-2 screens | `builder`, sonnet | default (UI) | Cortex: `client/src/apps/share/**`; `client/src/api.ts`; `client/src/apps/documents/FilesPanel.tsx`; `client/src/apps/shared/parts.tsx` and `Viewer.tsx` (button only); `client/src/styles/share.css`; `client/src/time/access.ts`; `client/src/components/SettingsView.tsx` + their tests |
| CX-3 help | `builder`, sonnet | default (copy) | Cortex: `help/share-with-client.md`; `client/src/help/topics.ts`; `help/shots.json`; `scripts/help-shots.ts` (one scene); `help/whats-new/<version>.md`; `client/src/help/whats-new.test.ts` |
| Reviewers | `reviewer` ×5: correctness (opus) and security (opus) per repo, UI + accessibility (sonnet) across both | per the lens table | (read-only) |
| UX/UI expert | `expert`, opus, high | Cortex design-system sign-off (standing rule) | (read-only) |

The contract files and the plan are the lead's. No file appears in two rows. Order: TB-1 and CX-1 first, in parallel; then TB-2 and CX-2; then TB-3, TB-4 and CX-3.

## Tests

| Test file | Proves | Owner |
|---|---|---|
| Toolbox `__tests__/share-connect-scopes.test.ts` | scopes by role and flags; an old token has `time` only; a `share`-less token is refused on share routes; time routes unchanged | TB-1 |
| Toolbox `__tests__/share-link-tokens.test.ts`, `share-tickets.test.ts` | token shape, hash lookup, encrypt round trip; a ticket is refused when late, altered, or for another version | TB-1 |
| Toolbox `__tests__/share-validate.test.ts` | every input limit; operator objects and arrays refused | TB-1 |
| Toolbox `__tests__/share-service.test.ts` (in-memory MongoDB, disk storage, fake mailer) | create → upload → send; repeat create and send are idempotent; file checks (size, magic bytes, hash) refuse and delete; stop, switch off, expiry; update adds a version; only creator or admin | TB-2 |
| Toolbox `__tests__/share-routes.test.ts` | each staff route's status codes, flag off = 404, rate limits, body caps | TB-2 |
| Toolbox `__tests__/share-email.test.ts` | hostile title, name and message come out escaped; subject has no line breaks; plain-text part present | TB-2 |
| Toolbox `__tests__/share-sweep.test.ts` | expiry marked, files purged after 30 days, stale uploads removed, records kept | TB-2 |
| Toolbox `__tests__/share-public.test.ts` | dead links are indistinguishable; headers on page, HTML and PDF; opened only on POST; respond rules (Origin, version, limits, append-only) | TB-3 |
| Toolbox `e2e/share-viewer.spec.ts` (Playwright + axe) | a real browser shows the HTML sealed (script runs, fetch blocked, no cookie access) and the PDF; Approve and Ask for changes; dead link page; no accessibility violations | TB-3 |
| Cortex `server/share/*.test.ts` | upload allow-list; token never sent to storage; hash and size from the server's own read; restricted or hidden file refused; error mapping (404 off, 401 lost, 403 scope) | CX-1 |
| Cortex `server/http/share-routes.test.ts` | routes through the real `checkRequest` gate; every role but `unknown` may share; time routes still owners and scouts | CX-1 |
| Cortex `client/src/apps/share/*.test.tsx` | sheet states (not connected, old token, off); off-list tick; summary line; panel section states; wording | CX-2 |
| Both: `share-wire-fixture` test | each repo's copy of the wire types accepts the same fixture | lead |
| End to end (lead, Playwright) | local Toolbox (in-memory MongoDB, disk storage, email written to a folder) + a Cortex preview: connect, share an HTML and a PDF, read the email, open the link, approve, see Approved in Cortex, update the copy, stop sharing, dead link | lead |

## Gates

- [ ] Toolbox: `pnpm type-check` · `pnpm test` · `pnpm lint` · `pnpm build` (never over a running dev server; never against `.env.local`)
- [ ] Cortex: `pnpm check`
- [ ] No unintended large deletions in either repo: `git diff origin/main --numstat | awk '$2 > 40'`
- [ ] Domain gates: security (both repos), UX/UI expert sign-off (Cortex, standing rule) and UI + accessibility review (both)
- [ ] Browser checks: the client page (desktop and phone widths), the admin page, the Cortex sheet and panel, the end-to-end run above
- [ ] Help page, picture and What's new note (Cortex); release note and architecture doc (Toolbox)

## Steps that are Ian's

- Say yes before the Toolbox branch is pushed: the first deployment with this code (a preview included, if previews use the live database) creates four empty collections and their indexes. Nothing existing changes.
- Merge the two pull requests (Toolbox first). Sharing stays switched off.
- Prove real storage: in Toolbox, `pnpm dlx tsx scripts/share-storage-check.ts --apply` from `apps/portal`, with the private Blob token set in the shell for that one command. Every line must say `ok`.
- In Vercel, production: set `CLIENT_SHARE_ENABLED=true`; confirm `PRIVATE_BLOB_READ_WRITE_TOKEN`, `ENCRYPTION_KEY`, `RESEND_API_KEY` and `RESEND_FROM_EMAIL` are set there.
- One real send to his own address on the live site, since real email cannot be proven on a laptop. Open the link, click a link inside the page, approve, then stop sharing.
- Give the team the Toolbox address (or say it should be built in as the default).

## Review outcomes

Filled 2026-12-08, before the pull requests were opened.

### Late additions (after the reviews; each ruled by the overseer at sign-off)

- **Title the client sees.** The sheet's first field, prefilled with the file's display name, 160 characters, editable; sent as an optional `title` on Cortex's send request (absent = the display name, so older callers keep working). The title is part of the deterministic request id, so a retry with a changed title is a new request.
  Plain: the client's email subject and page heading can read "Your December proposal" instead of a file name.
- **A switched-off link never comes back.** Adding a switched-off person again turns the same link record on with a new secret; the old address stays dead.
  Plain: if a link was switched off because it went to the wrong place, that address never works again.
- **The document's title in the browser tab** for a live link; the plain title for every link that isn't available.
  Plain: a client with several tabs open can tell which one is the document.
- **`scripts/share-storage-check.ts` in Toolbox** (decision 64): proves the real private file store accepts Cortex's upload, reads it back, refuses an overwrite and deletes. Dry run unless `--apply`. Ian runs it before switching sharing on.
  Plain: real storage is proved before any client is sent a link, not after.
- **The frame's sandbox is `allow-scripts allow-popups`** only (the unused "escape" flag was removed), and a test compares our Blob API version with the installed library's.
- **Toolbox tests:** hooks get 60 seconds (the in-memory database's start and stop were timing out at random when the whole suite ran).

### Links inside a shared page (seen in Chrome, 2026-12-08)

- A link that opens in a new tab works; the new tab is still sealed, so a site that needs sign-in or stored settings may not work there.
- An ordinary link, or an email link, cannot open in the viewer. The client sees: "Links in this document can't open in this viewer. To follow one, use the download button above and open the document on your computer.", with **Show the document again**.
- Jump links inside the page work.
- **Release 2 candidates** (not built; to weigh with `SHARE_FILE_ORIGIN`): (b) serve the framed copy with `<base target="_blank">` so every link opens in a new tab; (c) also let those tabs leave the sandbox so sign-in sites work. Both change the sealed-frame design that the security reviews passed, so they were left out of release 1.
  Plain: for now, put key links in the message as well; the help page says so.

### Reviews

| Lens | Confirmed and fixed | Notes |
|---|---|---|
| Overseer, plan pre-review | 3 blocking | Upload allow-list in Cortex, who may disconnect and list connections, fresh ticket on redirect. All in the "Pre-review additions" above. |
| Toolbox security | 2 should | Admin check honours a restricted admin's page access; download audit lines capped per link. |
| Toolbox correctness | 1 should, 2 missing tests | A repeated create never adds people; the 10-person cap holds when two adds arrive at once. |
| Client page security | 0 (1 nice fixed) | The sealed frame, tickets and headers held up. |
| Client page UI and accessibility | 5 should, plus nice items | Busy buttons, error wiring, labels, contrast, long comments, focus after actions. Declined then ruled: tab title (added), "too many opens" stays a normal page. |
| Fix-round re-check | 3 nice | Fixed with tests. |
| Cortex correctness, security, UI | findings fixed in their rounds | UX/UI expert signed off the Cortex screens; a second look signed off the title field (2 nice, both fixed). |
| Vercel Security Review (on the pull request) | 1 low | A ten-minute file pass made through a leaked link worked again if the person was switched off and re-added within those ten minutes. Passes are now stamped with the link's secret and die when it changes. |
| Overseer, sign-off | 2 blocking, then **SIGN-OFF** | Link secret on re-add; the storage check script. Signed off 2026-12-08. |

### Seen running (both apps together, on a laptop)

Connect; share an HTML page and a PDF; the invite email and its link; the client's page signed out; the sealed frame; download; approve and ask for changes; the answer email; update the shared copy; switch off one link; stop sharing; share again; copy link; send again; add someone; the admin list; a 360-pixel-wide phone screen.

### Not proved on a laptop (Ian's steps)

- Real file storage: run the storage check with `--apply`.
- Real email: one real send to his own address on the live site.
- Sharing stays switched off in Toolbox until both pass.
