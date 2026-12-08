/**
 * Share with client: the contract both repos build against.
 * Plan: docs/plans/2026-12-07-share-with-clients.md (decision numbers in brackets).
 *
 * THIS FILE: Cortex copy (parts 1 and 3). Master: docs/plans/2026-12-07-share-with-clients-contract.ts. Do not edit PART 1 here without changing the master and the other repo's copy.
 * PART 1 (wire) is copied verbatim to Toolbox apps/portal/lib/share/contract.ts and Cortex shared/share-contract.ts.
 * A fixture test in each repo pins it. PART 2 is Toolbox-only signatures; PART 3 is Cortex-only.
 * Types only, plus constants. No imports, so it can be copied as it is.
 */

// ---------------------------------------------------------------------------------------------
// PART 1: the wire between Cortex's server and Toolbox (JSON over HTTPS, Authorization: Bearer)
// ---------------------------------------------------------------------------------------------

export const SHARE_API_VERSION = 1;

export const SHARE_KINDS = ['html', 'pdf'] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];

/** File extensions (lower case, no dot) a share accepts, and the kind each gives [4]. */
export const SHARE_EXTENSIONS: Readonly<Record<string, ShareKind>> = {
  html: 'html',
  htm: 'html',
  pdf: 'pdf',
};

/** Bare types: what the upload is limited to [49]. Serving adds "; charset=utf-8" to HTML. */
export const SHARE_CONTENT_TYPES: Readonly<Record<ShareKind, string>> = {
  html: 'text/html',
  pdf: 'application/pdf',
};

/** The only places Cortex may PUT a file [48]. */
export const SHARE_UPLOAD_BLOB_ORIGIN = 'https://vercel.com';
export const SHARE_UPLOAD_BLOB_PATH_PREFIX = '/api/blob/';
export const SHARE_UPLOAD_TOOLBOX_PATH_PREFIX = '/api/share/uploads/';

export const SHARE_EXPIRY_DAYS = [30, 90, 180] as const;
export type ShareExpiryDays = (typeof SHARE_EXPIRY_DAYS)[number];

export const SHARE_LIMITS = {
  htmlMaxBytes: 5 * 1024 * 1024,
  pdfMaxBytes: 25 * 1024 * 1024,
  recipientsPerSend: 5,
  recipientsPerDocument: 10,
  messageMax: 1000,
  titleMax: 160,
  fileNameMax: 200,
  pathMax: 600,
  clientNameMax: 200,
  clientSlugMax: 120,
  recipientNameMax: 80,
  emailMax: 254,
  responderNameMax: 80,
  commentMax: 2000,
  bodyMaxBytes: 64 * 1024,
  /** Client emails one person may cause, counted per recipient; refused when the limiter is down [59]. */
  emailsPerHour: 30,
  emailsPerDay: 100,
  /** Days after a document stops or expires that its record, links, answers and audit lines are deleted [62]. */
  recordRetentionDays: 730,
  defaultExpiryDays: 90,
  /** Days a stopped or expired document's file is kept before the sweep deletes it [36]. */
  purgeAfterDays: 30,
  /** Hours an upload that was never sent is kept [36]. */
  pendingUploadHours: 24,
  uploadUrlMinutes: 10,
  fileTicketMinutes: 10,
} as const;

/** Every error body is { error: ShareErrorCode, message: string } with a message a person can read. */
export type ShareErrorCode =
  | 'invalid_request'
  | 'unauthorised' // 401: no token, bad token, expired, account off
  | 'scope_missing' // 403: the token was made before sharing existed; connect again [6]
  | 'forbidden' // 403: not this person's share
  | 'not_found' // 404: also the answer for every route while CLIENT_SHARE_ENABLED is off [5]
  | 'conflict' // 409: wrong state (already stopped, upload missing, version moved on)
  | 'file_rejected' // 422: the stored file failed a check [14]
  | 'too_large' // 413
  | 'rate_limited' // 429
  | 'email_failed' // 502: used per recipient inside a 200 answer, never as the whole answer
  | 'server_error';

export interface ShareErrorBody {
  error: ShareErrorCode;
  message: string;
  /** With 409 conflict from POST /api/share/documents: this person's live share of the same file [O11]. */
  documentId?: string;
}

export interface ShareRecipientInput {
  /** Lower-cased and trimmed by Toolbox. One address, strict shape. */
  email: string;
  /** Plain text. */
  name?: string;
}

/** GET /api/share/status → 200. Cheap: Cortex calls it to choose what the Share button says. */
export interface ShareStatusAnswer {
  apiVersion: number;
  /** The Toolbox account this connection belongs to. */
  person: { name: string; email: string; admin: boolean };
  limits: typeof SHARE_LIMITS;
}

/** POST /api/share/documents → 201 (or 200 when requestId was seen before: same answer) [11, 15]. */
export interface ShareCreateRequest {
  /** UUID v4 made per press of Send. Unique per person. */
  requestId: string;
  client: { slug: string; name: string };
  /** The brain project the file sits in, when it has one. Shown to staff only. */
  project?: { name: string };
  file: {
    /** "acme-audit.pdf" */
    name: string;
    /** What people call it: "Google Ads audit". Shown to the client. */
    title: string;
    kind: ShareKind;
    bytes: number;
    /** Lower-case hex of the bytes Cortex is about to upload. */
    sha256: string;
    /** Brain-relative path with forward slashes. Used only so Cortex can match a share to a file [43]. */
    path: string;
  };
  recipients: ShareRecipientInput[];
  /** Plain text, line breaks kept. */
  message?: string;
  expiryDays: ShareExpiryDays;
  /** True when the client may Approve or Ask for changes [27]. */
  allowResponse: boolean;
}

export interface ShareUploadTarget {
  /**
   * Absolute. Either https://vercel.com/api/blob/?pathname=… (a presigned put) or
   * <Toolbox origin>/api/share/uploads/<ticket> (the disk driver, never in production) [48].
   */
  url: string;
  method: 'PUT';
  /** Every header Cortex must send with the PUT, as the store wants them (x-content-type and the like) [49]. Never an Authorization header. */
  headers: Record<string, string>;
  /** ISO time the address stops working. */
  expiresAt: string;
}

export interface ShareCreateAnswer {
  documentId: string;
  /** The version this upload will become. 1 for a new document. */
  version: number;
  upload: ShareUploadTarget;
}

/** POST /api/share/documents/:id/send → 200 ShareSendAnswer. Body: */
export interface ShareSendRequest {
  version: number;
}

/** POST /api/share/documents/:id/versions → 201 ShareCreateAnswer (then PUT, then .../versions/:n/ready) [2]. */
export interface ShareNewVersionRequest {
  requestId: string;
  file: { bytes: number; sha256: string };
}

/** POST /api/share/documents/:id/versions/:n/ready → 200 ShareDocumentWire. Body: */
export interface ShareVersionReadyRequest {
  /** Email every live recipient that the document was updated. Cortex ticks this by default [O10]. */
  notify: boolean;
}

/** POST /api/share/documents/:id/recipients → 200 ShareSendAnswer. Body: */
export interface ShareAddRecipientsRequest {
  requestId: string;
  recipients: ShareRecipientInput[];
  message?: string;
}

export type ShareDecision = 'approved' | 'changes';

export interface ShareResponseWire {
  decision: ShareDecision;
  /** The name the client typed. Plain text. */
  name: string;
  /** Plain text or null. */
  comment: string | null;
  /** The version it was given on. */
  version: number;
  at: string;
}

/** 'sending' is the claim taken before an email goes out, so two sends at once email once [58]. */
export type ShareEmailState = 'pending' | 'sending' | 'sent' | 'failed';

export interface ShareLinkWire {
  id: string;
  recipient: { email: string; name: string | null };
  status: 'live' | 'off';
  emailState: ShareEmailState;
  sentAt: string | null;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  openCount: number;
  /** The latest answer, or null. It counts as Approved / Changes asked only when response.version === document.version [O10]. */
  response: ShareResponseWire | null;
}

export type ShareDocumentStatus = 'pending' | 'live' | 'stopped' | 'expired';

export interface ShareDocumentWire {
  id: string;
  title: string;
  fileName: string;
  kind: ShareKind;
  client: { slug: string; name: string };
  /** Of the current version. Cortex compares sha256 with the file now to offer "Update shared copy". */
  source: { path: string; sha256: string; bytes: number };
  version: number;
  status: ShareDocumentStatus;
  allowResponse: boolean;
  createdAt: string;
  expiresAt: string;
  sharedBy: { name: string };
  /** True when the caller made it. */
  mine: boolean;
  links: ShareLinkWire[];
}

/** The answer to send and to adding recipients: the document, plus what happened to each new email. */
export interface ShareSendAnswer {
  document: ShareDocumentWire;
  sent: { linkId: string; email: string; emailState: ShareEmailState }[];
}

/** GET /api/share/documents?client=<slug> → 200. The caller's own shares for that client (admins: everyone's) [17]. */
export interface ShareListAnswer {
  documents: ShareDocumentWire[];
}

/** GET /api/share/documents/:id → 200 ShareDocumentWire. */
/** POST /api/share/documents/:id/stop → 200 ShareDocumentWire. Body {}. */
/** POST /api/share/links/:id/off → 200 ShareDocumentWire. Body {}. */
/** POST /api/share/links/:id/resend → 200 ShareSendAnswer. Body {}. Same link, new email [21]. */

/** POST /api/share/links/:id/url → 200. Body {}. The secret link, on request, to its creator or an admin [21]. */
export interface ShareLinkUrlAnswer {
  url: string;
}

export const SHARE_PATHS = {
  status: '/api/share/status',
  documents: '/api/share/documents',
  document: (id: string) => `/api/share/documents/${encodeURIComponent(id)}`,
  send: (id: string) => `/api/share/documents/${encodeURIComponent(id)}/send`,
  versions: (id: string) => `/api/share/documents/${encodeURIComponent(id)}/versions`,
  versionReady: (id: string, n: number) =>
    `/api/share/documents/${encodeURIComponent(id)}/versions/${n}/ready`,
  recipients: (id: string) => `/api/share/documents/${encodeURIComponent(id)}/recipients`,
  stop: (id: string) => `/api/share/documents/${encodeURIComponent(id)}/stop`,
  linkOff: (id: string) => `/api/share/links/${encodeURIComponent(id)}/off`,
  linkResend: (id: string) => `/api/share/links/${encodeURIComponent(id)}/resend`,
  linkUrl: (id: string) => `/api/share/links/${encodeURIComponent(id)}/url`,
} as const;

// ---------------------------------------------------------------------------------------------
// PART 3: Cortex only. The browser talks to Cortex's own server; it never holds the Toolbox token.
// ---------------------------------------------------------------------------------------------

/** Added to ROUTES in shared/contract.ts. All JSON; every changing call is a POST with a JSON body. */
export const CORTEX_SHARE_ROUTES = {
  /** GET → CortexShareState */
  state: '/api/share/state',
  /** GET ?item=<LibraryItem.id> → CortexShareForFile */
  forFile: '/api/share/file',
  /** GET ?scope=<LibraryScope.id> → CortexShareForScope */
  forScope: '/api/share/scope',
  /** POST CortexShareSendRequest → CortexShareForFile */
  send: '/api/share/send',
  /** POST { item, documentId, notify } → CortexShareForFile */
  update: '/api/share/update',
  /** POST { item, documentId, recipients, confirmedOffList, message? } → CortexShareForFile */
  addRecipients: '/api/share/recipients',
  /** POST { item, documentId } → CortexShareForFile */
  stop: '/api/share/stop',
  /** POST { item, linkId } → CortexShareForFile */
  linkOff: '/api/share/link-off',
  /** POST { item, linkId } → CortexShareForFile */
  resend: '/api/share/resend',
  /** POST { linkId } → ShareLinkUrlAnswer */
  linkUrl: '/api/share/link-url',
} as const;

/** What the Share button and sheet should say [40]. */
export type CortexShareState =
  | { state: 'ready'; person: { name: string; email: string } }
  /** No Toolbox address in Settings. */
  | { state: 'no-address' }
  /** An address, but never connected, or the connection was lost or has expired. */
  | { state: 'not-connected' }
  /** Connected with a token made before sharing existed [6]. */
  | { state: 'reconnect' }
  /** Toolbox answered 404: sharing is not switched on there, or it is an older Toolbox [5, 47]. */
  | { state: 'off' }
  /** Could not reach Toolbox, or it answered 5xx or 429. */
  | { state: 'unreachable' };

export interface CortexShareContact {
  name: string | null;
  email: string;
  main: boolean;
}

export interface CortexShareForFile {
  /** False when this file can't be shared (wrong type, too big, not in a client's area): the button is not shown. */
  shareable: boolean;
  /** Why not, for a tooltip, when shareable is false and the reason is worth saying (too big). */
  reason?: string;
  client: { slug: string; name: string } | null;
  /** The client's contacts from business.md [19]. Empty when none were read. */
  contacts: CortexShareContact[];
  /** This person's shares of this file (matched by brain path), newest first. Usually none or one. */
  shares: ShareDocumentWire[];
  /** True when the file on disk no longer matches the newest live share's sha256 [42]. */
  changedSinceShared: boolean;
  /** Set when Toolbox could not be asked; the rest is then what Cortex knows without it. */
  toolbox: CortexShareState['state'];
}

/** For the marks on file rows: one entry per shared file in the scope [42]. */
export interface CortexShareForScope {
  toolbox: CortexShareState['state'];
  marks: { path: string; mark: 'shared' | 'approved' | 'changes' }[];
}

export interface CortexShareSendRequest {
  /** LibraryItem.id. The server finds and reads the file itself [18]. */
  item: string;
  /** UUID v4 made by the sheet when it opens; kept across retries of the same press [15]. */
  requestId: string;
  recipients: ShareRecipientInput[];
  /** True when the person ticked "This is the right person at <client>" [19]. Required when any address is off the contact list. */
  confirmedOffList: boolean;
  message?: string;
  /** "Title the client sees": the email subject and the page heading. Absent means the file's display name. */
  title?: string;
  expiryDays: ShareExpiryDays;
  allowResponse: boolean;
}

/** Errors from Cortex's share routes use the app's usual error body, with these codes. */
export type CortexShareErrorCode =
  | 'share-not-ready' // see CortexShareState
  | 'share-not-shareable'
  | 'share-off-list' // an off-list address without the tick
  | 'share-file-changed' // the file changed while it was being sent
  | 'share-upload-failed'
  | 'share-refused' // Toolbox said no; its message is passed on
  | 'share-rate-limited';
