import type { LibraryItem } from '../../../../shared/contract.ts';
import type {
  CortexShareForFile,
  ShareDocumentWire,
  ShareLinkWire,
} from '../../../../shared/share-contract.ts';

/** Builders for the Share with client tests. */
export function libraryItem(over: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id: 'client:acme.abc',
    kind: 'doc',
    format: 'pdf',
    ext: 'pdf',
    group: 'Reports',
    name: 'audit.pdf',
    title: 'Google Ads audit',
    path: 'clients/acme/reports/audit.pdf',
    bytes: 1000,
    modified: '2026-12-01T10:00:00Z',
    width: null,
    height: null,
    thumb: false,
    view: 'pdf',
    ...over,
  } as LibraryItem;
}

export function link(over: Partial<ShareLinkWire> = {}): ShareLinkWire {
  return {
    id: 'l1',
    recipient: { email: 'sam@acme.com', name: 'Sam Jones' },
    status: 'live',
    emailState: 'sent',
    sentAt: '2026-12-03T09:00:00Z',
    firstOpenedAt: null,
    lastOpenedAt: null,
    openCount: 0,
    response: null,
    ...over,
  };
}

export function doc(over: Partial<ShareDocumentWire> = {}): ShareDocumentWire {
  return {
    id: 'd1',
    title: 'Google Ads audit',
    fileName: 'audit.pdf',
    kind: 'pdf',
    client: { slug: 'acme', name: 'Acme Heating' },
    source: { path: 'clients/acme/reports/audit.pdf', sha256: 'a'.repeat(64), bytes: 1000 },
    version: 2,
    status: 'live',
    allowResponse: true,
    createdAt: '2026-12-03T09:00:00Z',
    expiresAt: '2027-03-03T09:00:00Z',
    sharedBy: { name: 'Ian Hancock' },
    mine: true,
    links: [link()],
    ...over,
  };
}

export function forFile(over: Partial<CortexShareForFile> = {}): CortexShareForFile {
  return {
    shareable: true,
    client: { slug: 'acme', name: 'Acme Heating' },
    contacts: [
      { name: 'Pat Lee', email: 'pat@acme.com', main: false },
      { name: 'Sam Jones', email: 'sam@acme.com', main: true },
    ],
    shares: [],
    changedSinceShared: false,
    toolbox: 'ready',
    ...over,
  };
}
