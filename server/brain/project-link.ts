/**
 * "Add link" in a project (plan docs/plans/2026-12-01-project-links.md, decision 5). The route checks the request
 * and the project; this builds the target path (never taken from the browser) and files a link page through
 * `tdsapp-files`' `add-link`. Copied from project-artifact.ts. Nothing here writes a file or visits the address.
 */
import type { Identity, LibraryItem } from '../../shared/contract.ts';
import { FilesChangeError } from '../../shared/files-contract.ts';
import { type LinkSource, validLink } from '../../shared/links.ts';
import { isArtifactUrl } from '../../shared/pages.ts';
import type {
  ProjectCard,
  ProjectLinkEditResponse,
  ProjectWebLinkResponse,
} from '../../shared/projects-contract.ts';
import { type FilesSkillRunner, hasLinkCapability, hasLinkEditCapability } from './files-skill.ts';
import { mayUseFilesSkill } from './project-artifact.ts';

const SLUG_MAX = 60;
const SLUG_FALLBACK = 'link';

/** File name stem from a title: lower-case a-z, 0-9 and hyphens, at most 60 characters, "link" when empty. */
export function linkSlug(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
  return slug === '' ? SLUG_FALLBACK : slug;
}

/** The brain-relative target, built only here: `<card folder>/files/<slug>.html`. */
export function linkTarget(card: Pick<ProjectCard, 'folder'>, title: string): string {
  return `${card.folder}/files/${linkSlug(title)}.html`;
}

/** A link item's address: a saved web link's, or a claude.ai link card's; null for anything else. */
export function linkAddress(item: Pick<LibraryItem, 'link' | 'artifact'>): string | null {
  const web = validLink(item.link);
  if (web) return web.url;
  return item.artifact?.kind === 'link' && isArtifactUrl(item.artifact.url) ? item.artifact.url : null;
}

export interface ProjectLinkService {
  /** The `tdsapp-files` skill is here, its `roles:` allow this person and it lists `files-link-v1`. */
  canAdd(identity: Identity): Promise<boolean>;
  /** The title of a link already in the project with this (cleaned) address, or null. `except`: a path to skip. */
  duplicateOf(card: ProjectCard, url: string, except?: string): Promise<string | null>;
  /** Edit project links: the skill lists `files-link-edit-v1` and its `roles:` allow this person. */
  canEdit(identity: Identity): Promise<boolean>;
  /** The project's link at exactly this path (a web link or a claude.ai link card), or null. */
  find(card: ProjectCard, path: string): Promise<LibraryItem | null>;
  /**
   * Changes a link in place through `edit-link`. The route has checked the project, the path (via `find`), the
   * kind and the address. Throws FilesChangeError.
   */
  edit(
    req: {
      path: string;
      expect: string;
      url: string;
      title: string;
      kind: 'web' | 'card';
      type?: string;
      note: string;
    },
    identity: Identity,
  ): Promise<ProjectLinkEditResponse>;
  /** Files a link page in the project. Throws FilesChangeError. The card must already have passed `artifactRefusal`. */
  add(
    card: Pick<ProjectCard, 'folder'>,
    req: { url: string; title: string; type: string; note?: string },
    identity: Identity,
  ): Promise<ProjectWebLinkResponse>;
}

export function createProjectLink(
  root: string,
  deps: {
    files: Pick<FilesSkillRunner, 'capabilities' | 'addLink'> & Partial<Pick<FilesSkillRunner, 'editLink'>>;
    /** The links the project's Files tab lists now (a link file in its folder, or linked into it). */
    links: (card: ProjectCard) => Promise<readonly LinkSource[]>;
    /** The project's document items (for Edit: find by path, duplicates by path). Absent: no Edit. */
    items?: (card: ProjectCard) => Promise<readonly LibraryItem[]>;
    onSaved?: (path: string) => void;
    /** Injectable for tests. Default: `mayUseFilesSkill`. */
    mayUseFiles?: (identity: Identity) => Promise<boolean>;
  },
): ProjectLinkService {
  const mayUseFiles = deps.mayUseFiles ?? ((identity: Identity) => mayUseFilesSkill(root, identity));
  const canAdd = async (identity: Identity): Promise<boolean> => {
    try {
      return (await mayUseFiles(identity)) && (await hasLinkCapability(deps.files));
    } catch {
      return false;
    }
  };
  const canEdit = async (identity: Identity): Promise<boolean> => {
    if (!deps.items || !deps.files.editLink) return false;
    try {
      return (await mayUseFiles(identity)) && (await hasLinkEditCapability(deps.files));
    } catch {
      return false;
    }
  };
  return {
    canAdd,
    canEdit,
    async duplicateOf(card, url, except) {
      if (except !== undefined && deps.items) {
        const other = (await deps.items(card)).find((i) => i.path !== except && linkAddress(i) === url);
        return other ? other.title : null;
      }
      const found = (await deps.links(card)).map(validLink).find((l) => l?.url === url);
      return found?.title ?? null;
    },
    async find(card, path) {
      if (!deps.items) return null;
      const item = (await deps.items(card)).find((i) => i.path === path);
      return item && linkAddress(item) !== null ? item : null;
    },
    async edit(req, identity) {
      const run = deps.files.editLink;
      if (!run || !(await canEdit(identity))) throw new FilesChangeError('not-allowed');
      const saved = await run({
        path: req.path,
        expect: req.expect,
        url: req.url,
        title: req.title,
        ...(req.kind === 'web' && req.type !== undefined ? { type: req.type } : {}),
        ...(req.kind === 'web' ? { note: req.note } : { description: req.note }),
        by: { name: identity.name, slug: identity.slug },
      });
      if (saved.path !== req.path || saved.kind !== req.kind) throw new FilesChangeError('internal');
      deps.onSaved?.(saved.path);
      return saved;
    },
    async add(card, req, identity) {
      if (!(await canAdd(identity))) throw new FilesChangeError('not-allowed');
      const path = linkTarget(card, req.title);
      const folder = path.slice(0, path.lastIndexOf('/') + 1);
      const saved = await deps.files.addLink({
        url: req.url,
        path,
        title: req.title,
        type: req.type,
        ...(req.note ? { note: req.note } : {}),
        by: { name: identity.name, slug: identity.slug },
      });
      // The script may pick a free name, never another folder.
      if (!saved.path.startsWith(folder) || saved.path.slice(folder.length).includes('/'))
        throw new FilesChangeError('internal');
      deps.onSaved?.(saved.path);
      return { path: saved.path, url: saved.url };
    },
  };
}
