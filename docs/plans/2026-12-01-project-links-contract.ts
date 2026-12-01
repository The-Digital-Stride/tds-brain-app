/**
 * Project links R1 contract (plan docs/plans/2026-12-01-project-links.md, incl. "Pre-review changes").
 * Builder A implements shared/links.ts and the server pieces; Builder B builds the client against these signatures.
 */

// ---- shared/links.ts (pure, browser-safe; ported byte-for-byte where noted to tdsapp-files.cjs) ----

export const LINK_TYPES = ['live', 'staging', 'cms', 'analytics', 'ads', 'design', 'docs', 'hosting', 'other'] as const;
export type LinkType = (typeof LINK_TYPES)[number];
/** 'Live site', 'Staging', 'CMS or admin', 'Analytics', 'Ads', 'Design', 'Docs', 'Hosting or domain', 'Other'. */
export declare const LINK_TYPE_LABELS: Record<LinkType, string>;
export const LINK_URL_MAX = 2048;
export const LINK_TITLE_MAX = 200;
export const LINK_NOTE_MAX = 300;

export const LINK_META = {
  source: 'tds-link-source',
  added: 'tds-link-added',
  type: 'tds-link-type',
  title: 'tds-link-title',
  note: 'tds-link-note',
} as const;

export type LinkRefusal =
  | 'empty'
  | 'too-long'
  | 'not-a-link' // doesn't parse, spaces or control characters
  | 'scheme' // not http(s)
  | 'credentials' // user:pass@
  | 'local' // isLoopbackHost
  | 'secret' // param names/values, ;jsessionid, webhook hosts
  | 'artifact'; // a claude.ai artifact address (the client sends these to projectArtifact)

export type CleanLink =
  | { ok: true; url: string; insecure: boolean } // url = WHATWG href (<= LINK_URL_MAX); insecure = http:
  | { ok: false; reason: LinkRefusal };

export declare function cleanLinkUrl(input: string): CleanLink;
/** UK English, says what to do. Used under the Address field and as the route's 400 message. */
export declare function linkRefusalWords(reason: LinkRefusal): string;
export declare function guessLinkType(url: string): LinkType;
export declare function isLoginLink(url: string): boolean;
/** Host without a leading "www.", punycode kept (never decoded). '' if it doesn't parse. */
export declare function linkDomain(url: string): string;
/** True for brain paths shaped like a project's files folder: <...>/projects/<slug>/files/<name>.html */
export declare function isLinkFilePath(rel: string): boolean;

export interface LinkSource {
  url: string; // passes cleanLinkUrl
  title: string; // 1..LINK_TITLE_MAX
  note: string; // '' when none
  added: string | null; // YYYY-MM-DD or null
  type: LinkType; // unknown stored slug reads as 'other'
}
/**
 * Exact block written at linkScriptOffset (after the doctype). Every value attribute-escaped; the note line only
 * when note !== ''. Order: source, added, type, title, note. The skill's .cjs copy must match byte for byte.
 */
export declare function linkMetaBlock(meta: { url: string; added: string; type: string; title: string; note: string }): string;
/** Null unless the exact block sits at linkScriptOffset(head) and the URL passes cleanLinkUrl. One-pass entity decode. */
export declare function linkSource(head: string): LinkSource | null;
/** Client guard before any href: the link only when cleanLinkUrl(link.url) is ok. */
export declare function validLink(link: LinkSource | undefined): LinkSource | null;

// ---- shared/contract.ts: LibraryItem gains ----
//   link?: LinkSource;   // only for isLinkFilePath files with a valid block; absent from older servers

// ---- shared/projects-contract.ts ----
export interface ProjectWebLinkRequest {
  key: string; // ProjectKey
  url: string;
  title: string;
  type?: LinkType; // default guessLinkType(url)
  note?: string;
}
export interface ProjectWebLinkResponse {
  path: string;
  url: string;
}
//   ProjectList gains: canAddWebLink?: boolean   (true only: canChange and the skill lists 'files-link-v1')
//   ROUTES.projectWebLink = '/api/projects/web-link'  (POST JSON)
//   Errors: 400 bad-request (linkRefusalWords / title / note words), 403 not-allowed, 404 not-found,
//   409 exists ("Already in this project as “<title>”.").

// ---- client/src/api.ts ----
//   projectWebLink(req: ProjectWebLinkRequest): Promise<ProjectWebLinkResponse>

// ---- tdsapp-files 0.5 ----
//   add-link {url, path, title, type?, note?, via?, by_name?} -> {ok:true, action:'add-link', path, url}
//   capabilities.features gains 'files-link-v1'. Every 0.4 action unchanged.
