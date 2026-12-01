import type { LibraryItem } from '../../../../shared/contract.ts';
import {
  isLoginLink,
  LINK_TYPE_LABELS,
  type LinkSource,
  linkDomain,
  validLink,
} from '../../../../shared/links.ts';
import { validArtifact } from '../shared/artifact-words.ts';
import { dateWords } from '../shared/words.ts';

/**
 * The address a link row or the viewer may open, or null. A saved web link passes `validLink` (the same check the
 * server makes); a claude.ai link card passes the artifact check. Nothing else ever becomes an href.
 */
export function linkTarget(item: LibraryItem): string | null {
  const link = validLink(item.link);
  if (link) return link.url;
  const artifact = validArtifact(item.artifact);
  return artifact?.kind === 'link' ? artifact.url : null;
}

/** Whether a document item belongs under Links: a saved web link, or a claude.ai link card. */
export function isLinkItem(item: LibraryItem): boolean {
  return linkTarget(item) !== null;
}

/** "Opens" words for the domain, for a claude.ai card too. */
export function targetDomain(item: LibraryItem): string {
  const url = linkTarget(item);
  return url ? linkDomain(url) : '';
}

/** "Staging", "Login page", "5 Nov 2026" parts of a link row's meta line. */
export function linkMeta(item: LibraryItem): string[] {
  const link = validLink(item.link);
  const parts = [targetDomain(item)];
  if (link) {
    parts.push(LINK_TYPE_LABELS[link.type]);
    if (isLoginLink(link.url)) parts.push('Login page');
  } else parts.push('claude.ai page');
  return parts.filter(Boolean);
}

/** "Link to example.com", for a link file in Documents and the viewer. */
export function linkToWords(link: LinkSource): string {
  const domain = linkDomain(link.url);
  return domain ? `Link to ${domain}` : 'Link';
}

/** The details panel's Source line: "Link to example.com, added 5 Nov 2026". */
export function linkSourceWords(link: LinkSource): string {
  const added = link.added ? dateWords(link.added) : '';
  return added ? `${linkToWords(link)}, added ${added}` : linkToWords(link);
}
