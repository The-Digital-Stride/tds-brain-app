/**
 * Contract for plan 2026-12-02-edit-project-links. Both sides build against these shapes.
 */
import type { LinkType } from '../../shared/links.ts';
import type { ProjectKey } from '../../shared/projects-contract.ts';

// shared/files-contract or server/brain/files-skill.ts
export const FILES_LINK_EDIT_CAPABILITY = 'files-link-edit-v1';
export interface FilesEditLinkRequest {
  path: string; // brain-relative, built/checked by the server
  expect: string; // LibraryItem.version
  url: string;
  title: string;
  type?: string; // web links only
  note?: string; // web links
  description?: string; // claude.ai cards
  by: { name: string; slug: string };
}
export interface FilesEditLinkReply { path: string; url: string; kind: 'web' | 'card' }

// shared/projects-contract.ts
export interface ProjectLinkEditRequest {
  key: ProjectKey;
  path: string;
  expect: string;
  url: string;
  title: string;
  type?: LinkType;
  note?: string; // '' or absent clears it
}
export interface ProjectLinkEditResponse { path: string; url: string; kind: 'web' | 'card' }
// ProjectList gains: canEditLink?: boolean
// shared/contract.ts ROUTES gains: projectLinkEdit: '/api/projects/link-edit'
// shared/pages.ts ArtifactSource gains: description?: string  (kind 'link' only)
// client/src/api.ts gains: projectLinkEdit(req): Promise<ProjectLinkEditResponse>
