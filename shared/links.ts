/**
 * Project links (plan docs/plans/2026-12-01-project-links.md, incl. "Pre-review changes"; contract
 * docs/plans/2026-12-01-project-links-contract.ts). Pure helpers for a web address saved in a project as a
 * small link file. No node: imports: this file is shared with the browser. The `tdsapp-files` skill keeps its own
 * copy of `cleanLinkUrl` and `linkMetaBlock`; both are tested against shared/links-vectors.json.
 */
import { isLoopbackHost, linkScriptOffset } from './page-links.ts';
import { ARTIFACT_HEAD_BYTES, cleanArtifactUrl } from './pages.ts';

export const LINK_TYPES = [
  'live',
  'staging',
  'cms',
  'analytics',
  'ads',
  'design',
  'docs',
  'hosting',
  'other',
] as const;
export type LinkType = (typeof LINK_TYPES)[number];

export const LINK_TYPE_LABELS: Record<LinkType, string> = {
  live: 'Live site',
  staging: 'Staging',
  cms: 'CMS or admin',
  analytics: 'Analytics',
  ads: 'Ads',
  design: 'Design',
  docs: 'Docs',
  hosting: 'Hosting or domain',
  other: 'Other',
};

export const LINK_URL_MAX = 2048;
export const LINK_TITLE_MAX = 200;
export const LINK_NOTE_MAX = 300;

/** The meta tag names written in a link file's head. */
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
  | 'not-a-link'
  | 'scheme'
  | 'credentials'
  | 'local'
  | 'secret'
  | 'artifact';

export type CleanLink = { ok: true; url: string; insecure: boolean } | { ok: false; reason: LinkRefusal };

// -- secrets ----------------------------------------------------------------------------------

const SECRET_CONTAINS =
  /token|secret|passw|pwd|signature|credential|apikey|api_key|api-key|session|sessid|auth/;
const SECRET_EQUALS = new Set([
  'sig',
  'key',
  'code',
  'otp',
  'pw',
  'pass',
  'sid',
  'ticket',
  'assertion',
  'samlresponse',
  'jwt',
  'hmac',
  'rlkey',
  'googleaccessid',
]);
const SECRET_VALUE =
  /eyJ[\w-]+\.[\w-]+\.|(?:AKIA|ASIA)[0-9A-Z]{16}|ghp_|gho_|github_pat_|xox[abpr]-|sk_live_|AIza[\w-]{35}/;

function secretName(raw: string): boolean {
  const name = raw.trim().toLowerCase();
  // A bracket key such as auth[token]: the whole name and each part are checked.
  const parts = [name, ...name.split(/[[\]]+/).filter((p) => p !== '')];
  return parts.some((p) => SECRET_EQUALS.has(p) || SECRET_CONTAINS.test(p));
}

function decoded(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
}

function hasSecret(u: URL): boolean {
  // A dot at the end of a host name ("hooks.slack.com.") reaches the same site, so it is taken off first.
  const host = u.hostname.toLowerCase().replace(/\.+$/, '');
  const path = decoded(u.pathname).toLowerCase();
  if (host === 'hooks.slack.com' || host.endsWith('.webhook.office.com')) return true;
  if (/(?:^|\.)discord(?:app)?\.com$/.test(host) && /^\/api(?:\/v\d+)?\/webhooks(?:\/|$)/.test(path))
    return true;
  if (path.includes(';jsessionid')) return true;
  for (const [name, value] of u.searchParams) {
    if (secretName(name) || SECRET_VALUE.test(value)) return true;
  }
  const fragment = u.hash.slice(1);
  if (fragment !== '') {
    for (const piece of fragment.split(/[?&;/]/)) {
      if (piece === '') continue;
      const eq = piece.indexOf('=');
      if (eq !== -1 && secretName(decoded(piece.slice(0, eq)))) return true;
      if (SECRET_VALUE.test(decoded(eq === -1 ? piece : piece.slice(eq + 1)))) return true;
    }
  }
  return false;
}

// -- the address ------------------------------------------------------------------------------

// biome-ignore lint/suspicious/noControlCharactersInRegex: refusing control characters is the point
const BAD_CHARS = /[\s\x00-\x1f\x7f-\x9f]/;

/**
 * Pure. The address as it is stored: trimmed, at most LINK_URL_MAX characters (as typed and as parsed), http or
 * https only, no user name or password, not a local host, nothing that looks like a password or key in it. Gives
 * the WHATWG href (fragment kept). A claude.ai artifact address is refused as 'artifact': it is added as a page.
 */
export function cleanLinkUrl(input: string): CleanLink {
  if (typeof input !== 'string') return { ok: false, reason: 'empty' };
  const text = input.trim();
  if (text === '') return { ok: false, reason: 'empty' };
  if (text.length > LINK_URL_MAX) return { ok: false, reason: 'too-long' };
  if (BAD_CHARS.test(text)) return { ok: false, reason: 'not-a-link' };
  if (cleanArtifactUrl(text) !== null) return { ok: false, reason: 'artifact' };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, reason: 'not-a-link' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'scheme' };
  if (u.username !== '' || u.password !== '') return { ok: false, reason: 'credentials' };
  if (isLoopbackHost(u.hostname)) return { ok: false, reason: 'local' };
  if (u.href.length > LINK_URL_MAX) return { ok: false, reason: 'too-long' };
  if (hasSecret(u)) return { ok: false, reason: 'secret' };
  return { ok: true, url: u.href, insecure: u.protocol === 'http:' };
}

const REFUSAL_WORDS: Record<LinkRefusal, string> = {
  empty: 'Paste the address of the page.',
  'too-long': 'This address is too long. Use a shorter one (up to 2,048 characters).',
  'not-a-link': 'This isn’t a web address. It should start with https://.',
  scheme: 'Only web addresses that start with https:// or http:// can be saved.',
  credentials: 'This address has a user name or password in it. Save the page address without it.',
  local:
    'This address only works on one computer, so others cannot open it. Use the live or staging address.',
  secret: 'This link has a password or key in it. Save the page address without it.',
  artifact: 'This is a claude.ai page. It is added as a page rather than a link.',
};

/** UK English, says what to do. Used under the Address field and as the route's 400 message. */
export function linkRefusalWords(reason: LinkRefusal): string {
  return REFUSAL_WORDS[reason];
}

// -- type and login guesses -------------------------------------------------------------------

function parsed(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function onHost(host: string, domains: readonly string[]): boolean {
  return domains.some((d) => host === d || host.endsWith('.' + d));
}

const DESIGN_HOSTS = [
  'figma.com',
  'canva.com',
  'miro.com',
  'sketch.com',
  'invisionapp.com',
  'zeplin.io',
  'framer.com',
  'penpot.app',
];
const ANALYTICS_HOSTS = [
  'analytics.google.com',
  'search.google.com',
  'tagmanager.google.com',
  'lookerstudio.google.com',
  'datastudio.google.com',
  'hotjar.com',
  'clarity.microsoft.com',
  'semrush.com',
  'ahrefs.com',
  'mixpanel.com',
  'amplitude.com',
  'plausible.io',
];
const ADS_HOSTS = [
  'ads.google.com',
  'adsmanager.facebook.com',
  'business.facebook.com',
  'ads.linkedin.com',
  'ads.microsoft.com',
  'ads.tiktok.com',
  'ads.x.com',
  'ads.twitter.com',
];
const DOCS_HOSTS = [
  'docs.google.com',
  'drive.google.com',
  'sheets.google.com',
  'slides.google.com',
  'notion.so',
  'notion.site',
  'dropbox.com',
  'sharepoint.com',
  'airtable.com',
  'coda.io',
  'gitbook.io',
];
const HOSTING_HOSTS = [
  'godaddy.com',
  'namecheap.com',
  'cloudflare.com',
  'vercel.com',
  'netlify.com',
  'portal.azure.com',
  'console.aws.amazon.com',
  'wpengine.com',
  'kinsta.com',
  'cloudways.com',
  '123-reg.co.uk',
  'ionos.com',
  'ovh.com',
  'digitalocean.com',
  'heroku.com',
];
const STAGING_WORDS = new Set(['staging', 'stage', 'uat', 'dev', 'test', 'preview', 'sandbox', 'slot']);
const CMS_PATHS = ['/umbraco', '/wp-admin', '/wp-login.php', '/admin', '/ghost', '/sitecore', '/user/login'];

function cmsPath(path: string): boolean {
  const p = path.toLowerCase();
  return CMS_PATHS.some((c) => p === c || p.startsWith(c + '/'));
}

/** A suggested type; the first match wins: design, analytics, ads, docs, hosting, staging words in the host, CMS paths. */
export function guessLinkType(url: string): LinkType {
  const u = parsed(url);
  if (!u) return 'other';
  const host = u.hostname.toLowerCase().replace(/\.+$/, '');
  if (onHost(host, DESIGN_HOSTS)) return 'design';
  if (onHost(host, ANALYTICS_HOSTS)) return 'analytics';
  if (onHost(host, ADS_HOSTS)) return 'ads';
  if (onHost(host, DOCS_HOSTS)) return 'docs';
  if (onHost(host, HOSTING_HOSTS)) return 'hosting';
  if (host.split(/[.-]/).some((w) => STAGING_WORDS.has(w))) return 'staging';
  if (cmsPath(u.pathname)) return 'cms';
  return 'other';
}

const LOGIN_PATH = /(?:^|[/_.-])(?:login|signin|sign-in|wp-login)(?:$|[/_.-])/;

/** The path looks like a login page. Shown as a note in the app; never stored. */
export function isLoginLink(url: string): boolean {
  const u = parsed(url);
  if (!u) return false;
  const path = u.pathname.toLowerCase();
  return LOGIN_PATH.test(path) || cmsPath(path);
}

/** Host without a leading "www.", punycode kept (never decoded). '' if it doesn't parse. */
export function linkDomain(url: string): string {
  const u = parsed(url);
  return u ? u.hostname.replace(/^www\./i, '') : '';
}

const LINK_FILE = /^(?:.*\/)?projects\/[^/]+\/files\/[^/]+\.html$/i;

/** True for brain paths shaped like a project's files folder: <...>/projects/<slug>/files/<name>.html */
export function isLinkFilePath(rel: string): boolean {
  return typeof rel === 'string' && LINK_FILE.test(rel);
}

// -- the file's tags --------------------------------------------------------------------------

export interface LinkSource {
  url: string;
  title: string;
  note: string;
  added: string | null;
  type: LinkType;
}

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

function unescapeAttr(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|#39);/g, (m, e: string) => ENTITIES[e] ?? m);
}

function metaTag(name: string, content: string): string {
  return '<meta name="' + name + '" content="' + escapeAttr(content) + '">\n';
}

/**
 * The exact block written at `linkScriptOffset(html)` (straight after the doctype), and the only form the reader
 * accepts. Order: source, added, type, title, note (the note line only when not empty). Every value is
 * attribute-escaped. The skill's `.cjs` copy must match byte for byte.
 */
export function linkMetaBlock(meta: {
  url: string;
  added: string;
  type: string;
  title: string;
  note: string;
}): string {
  return (
    metaTag(LINK_META.source, meta.url) +
    metaTag(LINK_META.added, meta.added) +
    metaTag(LINK_META.type, meta.type) +
    metaTag(LINK_META.title, meta.title) +
    (meta.note !== '' ? metaTag(LINK_META.note, meta.note) : '')
  );
}

const tag = (name: string) => '<meta name="' + name + '" content="([^"<>]*)">\\n';
const BLOCK = new RegExp(
  '^' +
    tag(LINK_META.source) +
    tag(LINK_META.added) +
    tag(LINK_META.type) +
    tag(LINK_META.title) +
    '(?:' +
    tag(LINK_META.note) +
    ')?',
);

function realDate(s: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? s : null;
}

function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) return true;
  }
  return false;
}

/** Null unless the exact block sits at `linkScriptOffset(head)` and the address passes `cleanLinkUrl`. */
export function linkSource(head: string): LinkSource | null {
  if (typeof head !== 'string') return null;
  const text = head.slice(0, ARTIFACT_HEAD_BYTES);
  const m = BLOCK.exec(text.slice(linkScriptOffset(text)));
  if (!m) return null;
  const clean = cleanLinkUrl(unescapeAttr(m[1] ?? ''));
  if (!clean.ok) return null;
  const title = unescapeAttr(m[4] ?? '').trim();
  const note = unescapeAttr(m[5] ?? '').trim();
  if (title.length < 1 || title.length > LINK_TITLE_MAX || hasControl(title)) return null;
  if (note.length > LINK_NOTE_MAX || hasControl(note)) return null;
  const type = unescapeAttr(m[3] ?? '');
  return {
    url: clean.url,
    title,
    note,
    added: realDate(unescapeAttr(m[2] ?? '')),
    type: (LINK_TYPES as readonly string[]).includes(type) ? (type as LinkType) : 'other',
  };
}

/** Client guard before any href: the link only when `cleanLinkUrl(link.url)` is ok. */
export function validLink(link: LinkSource | undefined): LinkSource | null {
  return link && cleanLinkUrl(link.url).ok ? link : null;
}
