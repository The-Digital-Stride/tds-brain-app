/** Test-only: wire answers in the contract's shape (shared/share-contract.ts, PART 1). */
import type { ShareDocumentWire, ShareLinkWire } from '../../shared/share-contract.ts';

export const SHA_A = 'a'.repeat(64);
export const SHA_B = 'b'.repeat(64);

export function link(over: Partial<ShareLinkWire> = {}): ShareLinkWire {
  return {
    id: 'link-1',
    recipient: { email: 'jo@acme.example.co.uk', name: 'Jo Bloggs' },
    status: 'live',
    emailState: 'sent',
    sentAt: '2026-12-01T10:00:00.000Z',
    firstOpenedAt: null,
    lastOpenedAt: null,
    openCount: 0,
    response: null,
    ...over,
  };
}

export function doc(over: Partial<ShareDocumentWire> = {}): ShareDocumentWire {
  return {
    id: 'doc-1',
    title: 'October summary',
    fileName: '2026-10-summary.pdf',
    kind: 'pdf',
    client: { slug: 'acme-heating', name: 'Acme Heating' },
    source: { path: 'clients/acme-heating/reports/2026-10-summary.pdf', sha256: SHA_A, bytes: 9 },
    version: 1,
    status: 'live',
    allowResponse: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    expiresAt: '2027-03-01T10:00:00.000Z',
    sharedBy: { name: 'Sam Example' },
    mine: true,
    links: [link()],
    ...over,
  };
}
