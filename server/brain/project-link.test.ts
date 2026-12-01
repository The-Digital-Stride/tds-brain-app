import { describe, expect, it } from 'vitest';
import type { Identity } from '../../shared/contract.ts';
import { FilesChangeError } from '../../shared/files-contract.ts';
import type { LinkSource } from '../../shared/links.ts';
import type { ProjectCard } from '../../shared/projects-contract.ts';
import { createProjectLink, linkSlug, linkTarget } from './project-link.ts';

const sam: Identity = {
  name: 'Sam Example',
  slug: 'sam-example',
  email: null,
  role: 'scout',
  knownMember: true,
};
const card = { folder: 'clients/acme/projects/web' } as ProjectCard;

describe('linkSlug and linkTarget', () => {
  it.each([
    ['Weightmans: Umbraco staging login', 'weightmans-umbraco-staging-login'],
    ['!!!', 'link'],
    ['', 'link'],
    ['../../etc/passwd', 'etc-passwd'],
    ['a'.repeat(100), 'a'.repeat(60)],
  ])('%j gives %j', (title, slug) => expect(linkSlug(title)).toBe(slug));
  it('builds <folder>/files/<slug>.html', () => {
    expect(linkTarget(card, 'Live site')).toBe('clients/acme/projects/web/files/live-site.html');
  });
});

describe('createProjectLink', () => {
  const link = (url: string, title = 'Existing'): LinkSource => ({
    url,
    title,
    note: '',
    added: null,
    type: 'other',
  });
  function make(over: { caps?: string[]; saved?: string; links?: LinkSource[]; mayUse?: boolean } = {}) {
    const sent: unknown[] = [];
    const saved: string[] = [];
    const service = createProjectLink('/nonexistent', {
      files: {
        capabilities: async () => over.caps ?? ['files-link-v1'],
        addLink: async (r) => {
          sent.push(r);
          return { path: over.saved ?? r.path, url: r.url };
        },
      },
      links: async () => over.links ?? [],
      onSaved: (p) => saved.push(p),
      mayUseFiles: async () => over.mayUse ?? true,
    });
    return { service, sent, saved };
  }
  const req = { url: 'https://example.com/a', title: 'Live site', type: 'live', note: 'Public' };

  it('files at a server-built path and reports the saved path', async () => {
    const t = make({ saved: 'clients/acme/projects/web/files/live-site (2).html' });
    expect(await t.service.add(card, req, sam)).toEqual({
      path: 'clients/acme/projects/web/files/live-site (2).html',
      url: 'https://example.com/a',
    });
    expect(t.sent).toEqual([
      {
        url: 'https://example.com/a',
        path: 'clients/acme/projects/web/files/live-site.html',
        title: 'Live site',
        type: 'live',
        note: 'Public',
        by: { name: 'Sam Example', slug: 'sam-example' },
      },
    ]);
    expect(t.saved).toEqual(['clients/acme/projects/web/files/live-site (2).html']);
  });

  it('refuses a result outside the project files folder', async () => {
    for (const saved of [
      'clients/other/projects/web/files/x.html',
      'clients/acme/projects/web/files/sub/x.html',
    ]) {
      const t = make({ saved });
      await expect(t.service.add(card, req, sam)).rejects.toMatchObject({ code: 'internal' });
      expect(t.saved).toEqual([]);
    }
  });

  it('needs the capability and the roles check', async () => {
    expect(await make({ caps: [] }).service.canAdd(sam)).toBe(false);
    expect(await make({ mayUse: false }).service.canAdd(sam)).toBe(false);
    expect(await make().service.canAdd(sam)).toBe(true);
    const t = make({ caps: [] });
    await expect(t.service.add(card, req, sam)).rejects.toBeInstanceOf(FilesChangeError);
    expect(t.sent).toEqual([]);
  });

  it('finds a duplicate by cleaned address, and ignores a stored link that no longer passes the rules', async () => {
    const t = make({
      links: [
        link('https://other.example/', 'Other'),
        link('https://example.com/a', 'Live site'),
        link('https://example.com/b?token=x', 'Bad'),
      ],
    });
    expect(await t.service.duplicateOf(card, 'https://example.com/a')).toBe('Live site');
    expect(await t.service.duplicateOf(card, 'https://example.com/b?token=x')).toBeNull();
    expect(await t.service.duplicateOf(card, 'https://example.com/c')).toBeNull();
  });
});
