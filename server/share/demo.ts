/**
 * A made-up Share with client for demo mode (plan docs/plans/2026-12-07-share-with-clients.md, decision 45): the
 * help pictures and browser checks need no Toolbox. Under `TDS_CORTEX_DEMO` the real service is never built, so
 * there is no Keychain, no network call and nothing written: every share lives in this process's memory.
 *
 * It starts ready with two files of the demo brain already shared: the Acme Heating October summary (opened and
 * approved) and a Northwind proposal page (sent, not opened yet). Sending, updating, stopping and the rest change
 * that memory so the screens can be clicked through. Files are still found through the library, so the same rules
 * apply (a hidden file is not found, only a client's HTML or PDF can be shared). The names are invented.
 */
import type { BrainReaders, LibraryItem } from '../../shared/contract.ts';
import type {
  CortexShareContact,
  CortexShareForFile,
  CortexShareState,
  ShareDocumentWire,
  ShareKind,
  ShareLinkWire,
  ShareRecipientInput,
} from '../../shared/share-contract.ts';
import { type CortexShareService, capFor, kindOf, markFor, ShareServiceError } from './service.ts';

export const DEMO_PERSON = { name: 'Alex Morgan', email: 'alex@tds.example' };
export const DEMO_SHARED = {
  approved: 'clients/acme-heating/reports/2026-10-summary.pdf',
  waiting: 'clients/northwind/reports/2026-11-proposal.html',
} as const;
const DEMO_ORIGIN = 'https://toolbox.example.test';
const SHA_DEMO = '0'.repeat(64);

const CONTACTS: Record<string, CortexShareContact[]> = {
  'acme-heating': [
    { name: 'Jo Bloggs', email: 'jo.bloggs@acme-heating.test', main: true },
    { name: 'Priya Shah', email: 'priya.shah@acme-heating.test', main: false },
  ],
  northwind: [{ name: 'Tom Reed', email: 'tom.reed@northwind.test', main: true }],
};

const NOT_FOUND = 'That file could not be found. It may have been moved or deleted.';
const NOT_SHAREABLE =
  "This file can't be shared with a client. Only web pages (up to 5 MB) and PDFs (up to 25 MB) in a client's files can.";

export interface DemoShareDeps {
  brain: Pick<BrainReaders, 'libraryFile' | 'libraryScopes' | 'library'>;
  now?: () => Date;
}

function seedLink(id: string, email: string, name: string, over: Partial<ShareLinkWire> = {}): ShareLinkWire {
  return {
    id,
    recipient: { email, name },
    status: 'live',
    emailState: 'sent',
    sentAt: '2026-11-24T09:30:00.000Z',
    firstOpenedAt: null,
    lastOpenedAt: null,
    openCount: 0,
    response: null,
    ...over,
  };
}

function seed(): ShareDocumentWire[] {
  return [
    {
      id: 'demo-doc-1',
      title: 'October summary',
      fileName: '2026-10-summary.pdf',
      kind: 'pdf',
      client: { slug: 'acme-heating', name: 'Acme Heating' },
      source: { path: DEMO_SHARED.approved, sha256: SHA_DEMO, bytes: 1 },
      version: 1,
      status: 'live',
      allowResponse: true,
      createdAt: '2026-11-24T09:30:00.000Z',
      expiresAt: '2027-02-22T09:30:00.000Z',
      sharedBy: { name: DEMO_PERSON.name },
      mine: true,
      links: [
        seedLink('demo-link-1', 'jo.bloggs@acme-heating.test', 'Jo Bloggs', {
          firstOpenedAt: '2026-11-24T11:02:00.000Z',
          lastOpenedAt: '2026-11-25T08:40:00.000Z',
          openCount: 3,
          response: {
            decision: 'approved',
            name: 'Jo Bloggs',
            comment: 'Looks good, thank you.',
            version: 1,
            at: '2026-11-25T08:45:00.000Z',
          },
        }),
      ],
    },
    {
      id: 'demo-doc-2',
      title: 'November proposal',
      fileName: '2026-11-proposal.html',
      kind: 'html',
      client: { slug: 'northwind', name: 'Northwind' },
      source: { path: DEMO_SHARED.waiting, sha256: SHA_DEMO, bytes: 1 },
      version: 1,
      status: 'live',
      allowResponse: true,
      createdAt: '2026-11-26T14:10:00.000Z',
      expiresAt: '2027-02-24T14:10:00.000Z',
      sharedBy: { name: DEMO_PERSON.name },
      mine: true,
      links: [
        seedLink('demo-link-2', 'tom.reed@northwind.test', 'Tom Reed', {
          sentAt: '2026-11-26T14:10:00.000Z',
        }),
      ],
    },
  ];
}

export function createDemoShare(deps: DemoShareDeps): CortexShareService {
  const now = deps.now ?? (() => new Date());
  const docs = seed();
  let counter = 0;
  const nextId = (prefix: string) => `demo-${prefix}-${++counter}`;
  const ready: CortexShareState = { state: 'ready', person: DEMO_PERSON };

  interface Found {
    item: LibraryItem;
    client: { slug: string; name: string } | null;
    kind: ShareKind | null;
    shareable: boolean;
    reason?: string;
  }

  async function locate(id: string): Promise<Found> {
    const file = await deps.brain.libraryFile(id).catch(() => null);
    if (!file) throw new ShareServiceError(404, 'not-found', NOT_FOUND);
    const item = file.item;
    const dot = item.id.lastIndexOf('.');
    const scopeId = dot > 0 ? item.id.slice(0, dot) : '';
    const scope = scopeId.startsWith('client:')
      ? (await deps.brain.libraryScopes()).find((s) => s.id === scopeId && s.kind === 'client')
      : undefined;
    const client = scope ? { slug: scopeId.slice('client:'.length), name: scope.name } : null;
    const kind = kindOf(item.ext);
    if (!client || !kind) return { item, client, kind, shareable: false };
    if (item.bytes > capFor(kind)) {
      const reason =
        kind === 'pdf'
          ? 'Too big to share: PDFs can be up to 25 MB.'
          : 'Too big to share: web pages can be up to 5 MB.';
      return { item, client, kind, shareable: false, reason };
    }
    return { item, client, kind, shareable: true };
  }

  function sharesOf(found: Found): ShareDocumentWire[] {
    return docs
      .filter((d) => found.client && d.client.slug === found.client.slug && d.source.path === found.item.path)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  function forFound(found: Found): CortexShareForFile {
    return {
      shareable: found.shareable,
      ...(found.reason ? { reason: found.reason } : {}),
      client: found.client,
      contacts: found.client ? (CONTACTS[found.client.slug] ?? []) : [],
      shares: structuredClone(sharesOf(found)),
      changedSinceShared: false,
      toolbox: 'ready',
    };
  }

  function checkOffList(found: Found, recipients: readonly ShareRecipientInput[], confirmed: boolean): void {
    if (confirmed || !found.client) return;
    const known = new Set((CONTACTS[found.client.slug] ?? []).map((c) => c.email));
    if (recipients.every((r) => known.has(r.email.toLowerCase()))) return;
    const name = found.client.name;
    throw new ShareServiceError(
      400,
      'share-off-list',
      `An address isn't in ${name}'s contacts. Tick "This is the right person at ${name}" to send to it.`,
    );
  }

  function addLinks(doc: ShareDocumentWire, recipients: readonly ShareRecipientInput[]): void {
    const at = now().toISOString();
    for (const r of recipients) {
      const email = r.email.trim().toLowerCase();
      const name = r.name?.trim() || null;
      const had = doc.links.find((l) => l.recipient.email === email && l.status === 'live');
      if (had) continue;
      doc.links.push(seedLink(nextId('link'), email, name ?? '', { recipient: { email, name }, sentAt: at }));
    }
  }

  function ownDoc(found: Found, id: string): ShareDocumentWire {
    const doc = sharesOf(found).find((d) => d.id === id);
    if (!doc)
      throw new ShareServiceError(
        404,
        'not-found',
        "That share isn't on this file any more. Refresh and try again.",
      );
    return doc;
  }

  function ownLink(found: Found, linkId: string): ShareLinkWire {
    for (const d of sharesOf(found)) {
      const link = d.links.find((l) => l.id === linkId);
      if (link) return link;
    }
    throw new ShareServiceError(
      404,
      'not-found',
      "That link isn't on this file's share any more. Refresh and try again.",
    );
  }

  return {
    state: async () => ready,

    forFile: async (id) => forFound(await locate(id)),

    async forScope(scopeId) {
      const scope = (await deps.brain.libraryScopes()).find((s) => s.id === scopeId);
      if (!scope)
        throw new ShareServiceError(
          404,
          'not-found',
          'Those files could not be found. They may have been moved.',
        );
      if (scope.kind !== 'client') return { toolbox: 'ready', marks: [] };
      const slug = scopeId.slice('client:'.length);
      const listing = await deps.brain.library(scopeId).catch(() => null);
      const visible = new Set((listing?.items ?? []).map((i) => i.path));
      const marks = docs
        .filter((d) => d.status === 'live' && d.client.slug === slug && visible.has(d.source.path))
        .map((d) => ({ path: d.source.path, mark: markFor(d) }));
      return { toolbox: 'ready', marks };
    },

    async send(req) {
      const found = await locate(req.item);
      if (!found.shareable || !found.client || !found.kind) {
        throw new ShareServiceError(400, 'share-not-shareable', found.reason ?? NOT_SHAREABLE);
      }
      checkOffList(found, req.recipients, req.confirmedOffList);
      // O11: one live share per file; sharing again adds people to it.
      const live = sharesOf(found).find((d) => d.status === 'live');
      if (live) {
        addLinks(live, req.recipients);
        return forFound(found);
      }
      const at = now();
      const doc: ShareDocumentWire = {
        id: nextId('doc'),
        title: req.title?.trim() || found.item.title || found.item.name,
        fileName: found.item.name,
        kind: found.kind,
        client: found.client,
        source: { path: found.item.path, sha256: SHA_DEMO, bytes: found.item.bytes },
        version: 1,
        status: 'live',
        allowResponse: req.allowResponse,
        createdAt: at.toISOString(),
        expiresAt: new Date(at.getTime() + req.expiryDays * 86_400_000).toISOString(),
        sharedBy: { name: DEMO_PERSON.name },
        mine: true,
        links: [],
      };
      addLinks(doc, req.recipients);
      docs.push(doc);
      return forFound(found);
    },

    async update(req) {
      const found = await locate(req.item);
      const doc = ownDoc(found, req.documentId);
      if (doc.status !== 'live') {
        throw new ShareServiceError(
          409,
          'share-refused',
          "This share has stopped, so it can't be changed. Share the file again instead.",
        );
      }
      doc.version += 1;
      return forFound(found);
    },

    async addRecipients(req) {
      const found = await locate(req.item);
      const doc = ownDoc(found, req.documentId);
      checkOffList(found, req.recipients, req.confirmedOffList);
      addLinks(doc, req.recipients);
      return forFound(found);
    },

    async stop(req) {
      const found = await locate(req.item);
      ownDoc(found, req.documentId).status = 'stopped';
      return forFound(found);
    },

    async linkOff(req) {
      const found = await locate(req.item);
      ownLink(found, req.linkId).status = 'off';
      return forFound(found);
    },

    async resend(req) {
      const found = await locate(req.item);
      const link = ownLink(found, req.linkId);
      link.sentAt = now().toISOString();
      link.emailState = 'sent';
      return forFound(found);
    },

    async linkUrl(req) {
      const known = docs.some((d) => d.links.some((l) => l.id === req.linkId));
      if (!known)
        throw new ShareServiceError(
          404,
          'not-found',
          "That link isn't on this file's share any more. Refresh and try again.",
        );
      return { url: `${DEMO_ORIGIN}/d/${req.linkId}` };
    },
  };
}
