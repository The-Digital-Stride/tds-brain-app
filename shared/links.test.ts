import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cleanLinkUrl,
  guessLinkType,
  isLinkFilePath,
  isLoginLink,
  LINK_TYPE_LABELS,
  LINK_TYPES,
  type LinkRefusal,
  linkDomain,
  linkMetaBlock,
  linkRefusalWords,
  linkSource,
  validLink,
} from './links.ts';
import { linkScriptOffset, openableLink } from './page-links.ts';

interface Vectors {
  good: { input: string; url: string; insecure: boolean }[];
  refused: { input: string; pad?: number; reason: LinkRefusal }[];
}
const vectors = JSON.parse(readFileSync(new URL('./links-vectors.json', import.meta.url), 'utf8')) as Vectors;
const padded = (v: { input: string; pad?: number }) => v.input + 'a'.repeat(v.pad ?? 0);

describe('cleanLinkUrl vectors', () => {
  it.each(vectors.good)('accepts %j', (v) => {
    expect(cleanLinkUrl(v.input)).toEqual({ ok: true, url: v.url, insecure: v.insecure });
  });
  it.each(vectors.refused)('refuses %j', (v) => {
    expect(cleanLinkUrl(padded(v))).toEqual({ ok: false, reason: v.reason });
  });
  it('has a UK sentence for every refusal', () => {
    for (const r of new Set(vectors.refused.map((v) => v.reason)))
      expect(linkRefusalWords(r).length).toBeGreaterThan(10);
    expect(linkRefusalWords('secret')).toBe(
      'This link has a password or key in it. Save the page address without it.',
    );
  });
  it('refuses an href over 2,048 characters after parsing, and non-strings', () => {
    expect(cleanLinkUrl('https://example.com/' + 'é'.repeat(700))).toEqual({ ok: false, reason: 'too-long' });
    expect(cleanLinkUrl(undefined as unknown as string)).toEqual({ ok: false, reason: 'empty' });
  });
  it('gives an href the page-link opener also accepts', () => {
    for (const v of vectors.good) {
      const clean = cleanLinkUrl(v.input);
      if (!clean.ok) throw new Error('vector should pass');
      expect(openableLink({ type: 'tds-page-open-link', url: clean.url }, 'http://app.test')?.href).toBe(
        clean.url,
      );
    }
  });
});

describe('types and login', () => {
  it('labels every type', () => {
    for (const t of LINK_TYPES) expect(LINK_TYPE_LABELS[t]).toBeTruthy();
    expect(LINK_TYPE_LABELS.hosting).toBe('Hosting or domain');
  });
  const weightmans = 'https://app-weightmans-umbraco-prod-slot-staging.azurewebsites.net/umbraco/login';
  it.each([
    [weightmans, 'staging'],
    ['https://www.figma.com/file/abc', 'design'],
    ['https://analytics.google.com/analytics/web/', 'analytics'],
    ['https://ads.google.com/aw/overview', 'ads'],
    ['https://docs.google.com/document/d/abc', 'docs'],
    ['https://dcc.godaddy.com/domains', 'hosting'],
    ['https://example.com/wp-admin/', 'cms'],
    ['https://example.com/umbraco', 'cms'],
    ['https://example.com/administrator', 'other'],
    ['https://example.com/', 'other'],
    ['https://testimonials.example.com/', 'other'],
    ['https://devon-plumbers.example.com/', 'other'],
    ['https://dev.example.com/wp-admin', 'staging'],
    ['https://uat-shop.example.com/', 'staging'],
    ['not a url', 'other'],
  ])('guesses %s as %s', (url, type) => {
    expect(guessLinkType(url)).toBe(type);
  });
  it('spots login pages', () => {
    expect(isLoginLink(weightmans)).toBe(true);
    expect(isLoginLink('https://example.com/wp-login.php')).toBe(true);
    expect(isLoginLink('https://example.com/account/sign-in')).toBe(true);
    expect(isLoginLink('https://example.com/user/login')).toBe(true);
    expect(isLoginLink('https://example.com/admin')).toBe(true);
    expect(isLoginLink('https://example.com/blog/loginess')).toBe(false);
    expect(isLoginLink('https://example.com/')).toBe(false);
  });
  it('gives the domain without www, keeping punycode', () => {
    expect(linkDomain('https://www.example.com/a')).toBe('example.com');
    expect(linkDomain('https://xn--bcher-kva.example/')).toBe('xn--bcher-kva.example');
    expect(linkDomain('nope')).toBe('');
  });
  it('knows a project link file path', () => {
    expect(isLinkFilePath('clients/acme/projects/site/files/staging.html')).toBe(true);
    expect(isLinkFilePath('personal/projects/p/files/x.html')).toBe(true);
    expect(isLinkFilePath('clients/acme/projects/site/files/sub/x.html')).toBe(false);
    expect(isLinkFilePath('clients/acme/files/x.html')).toBe(false);
    expect(isLinkFilePath('clients/acme/projects/site/files/x.md')).toBe(false);
  });
});

const meta = {
  url: 'https://example.com/a?x=1&y=2',
  added: '2026-12-01',
  type: 'staging',
  title: 'Acme <staging> "login" & more',
  note: "It's the one for the team",
};
const page = (block: string) => '<!doctype html>' + block + '<html><head><title>x</title></head></html>';

describe('link file tags', () => {
  it('writes the block in a fixed shape with every value escaped', () => {
    expect(linkMetaBlock(meta)).toBe(
      '<meta name="tds-link-source" content="https://example.com/a?x=1&amp;y=2">\n' +
        '<meta name="tds-link-added" content="2026-12-01">\n' +
        '<meta name="tds-link-type" content="staging">\n' +
        '<meta name="tds-link-title" content="Acme &lt;staging&gt; &quot;login&quot; &amp; more">\n' +
        '<meta name="tds-link-note" content="It&#39;s the one for the team">\n',
    );
    expect(linkMetaBlock({ ...meta, note: '' })).not.toContain('tds-link-note');
  });
  it('round-trips, decoding once', () => {
    expect(linkSource(page(linkMetaBlock(meta)))).toEqual({
      url: 'https://example.com/a?x=1&y=2',
      title: meta.title,
      note: meta.note,
      added: '2026-12-01',
      type: 'staging',
    });
    const once = linkSource(page(linkMetaBlock({ ...meta, title: 'a &amp;lt; b', note: '' })));
    expect(once?.title).toBe('a &amp;lt; b');
    expect(linkSource(page(linkMetaBlock({ ...meta, note: '' })))?.note).toBe('');
  });
  it('round-trips every good vector', () => {
    for (const v of vectors.good) {
      const clean = cleanLinkUrl(v.input);
      if (!clean.ok) throw new Error('vector should pass');
      expect(linkSource(page(linkMetaBlock({ ...meta, url: clean.url })))?.url).toBe(clean.url);
    }
  });
  it('drops a bad address, secret or artifact address', () => {
    for (const url of [
      'javascript:alert(1)',
      'https://example.com/?token=abc',
      'https://claude.ai/artifact/abc',
      'http://localhost/',
    ]) {
      expect(linkSource(page(linkMetaBlock({ ...meta, url })))).toBeNull();
    }
  });
  it('reads an unknown type as other and a bad date as null', () => {
    const s = linkSource(page(linkMetaBlock({ ...meta, type: 'weird', added: '2026-02-30' })));
    expect(s?.type).toBe('other');
    expect(s?.added).toBeNull();
  });
  it('needs an acceptable title and note', () => {
    expect(linkSource(page(linkMetaBlock({ ...meta, title: '' })))).toBeNull();
    expect(linkSource(page(linkMetaBlock({ ...meta, title: 'a'.repeat(201) })))).toBeNull();
    expect(linkSource(page(linkMetaBlock({ ...meta, note: 'a'.repeat(301) })))).toBeNull();
  });
  it('accepts the block only where the skill writes it', () => {
    const block = linkMetaBlock(meta);
    expect(linkSource(block + '<html></html>')).not.toBeNull();
    expect(linkSource('<!doctype html>\n<html><head>' + block + '</head></html>')).toBeNull();
    expect(linkSource('<!doctype html>\n<p>hi</p>' + block)).toBeNull();
    expect(linkSource(page(block.replace('tds-link-added', 'tds-link-other')))).toBeNull();
    expect(linkSource('')).toBeNull();
    expect(linkScriptOffset('<!doctype html>\n')).toBe('<!doctype html>'.length);
  });
  it('validLink passes only a link whose address is still clean', () => {
    const ok = { url: 'https://example.com/', title: 't', note: '', added: null, type: 'other' as const };
    expect(validLink(ok)).toBe(ok);
    expect(validLink({ ...ok, url: 'javascript:alert(1)' })).toBeNull();
    expect(validLink(undefined)).toBeNull();
  });
});
