/**
 * A client's contacts for the share sheet (plan docs/plans/2026-12-07-share-with-clients.md, decision 19): who the
 * Share sheet offers, and the list an address must be on unless the person ticks "This is the right person".
 *
 * READ ONLY. The same files and the same parser the project page uses (server/brain/project-business.ts and
 * business-contacts.ts): `clients/<slug>/context/business.md` and `profile.md`, each through the same safe read (a
 * regular file, size capped, real path exactly where the client folder says it is). That safe read is private to
 * project-business.ts, so its lines are copied here rather than changing that file. Nothing is stored or written.
 */
import { constants, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { BUSINESS_FILE, BUSINESS_MAX_BYTES, PROFILE_FILE } from '../../shared/project-business-contract.ts';
import type { CortexShareContact } from '../../shared/share-contract.ts';
import { parseContacts } from '../brain/business-contacts.ts';

/** A client slug as the brain's folders have them; anything else reads no files. */
const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/;

/** The file's text, or null when it is absent, a link anywhere along the path, not a file, too big or unreadable. */
async function safeRead(root: string, slug: string, rel: readonly string[]): Promise<string | null> {
  const abs = join(root, 'clients', slug, ...rel);
  try {
    const st = await fs.lstat(abs);
    if (!st.isFile()) return null;
    const real = await fs.realpath(abs);
    if (real !== join(await fs.realpath(root), 'clients', slug, ...rel)) return null;
    const fh = await fs.open(abs, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const s = await fh.stat();
      if (!s.isFile() || s.size > BUSINESS_MAX_BYTES) return null;
      // Read into a fixed buffer so the cap holds even if the file grows after the stat.
      const buf = Buffer.alloc(BUSINESS_MAX_BYTES + 1);
      let got = 0;
      while (got < buf.length) {
        const { bytesRead } = await fh.read(buf, got, buf.length - got, got);
        if (bytesRead === 0) break;
        got += bytesRead;
      }
      return got > BUSINESS_MAX_BYTES ? null : buf.subarray(0, got).toString('utf8');
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** The client's contacts with an email address, main contacts first. Never throws: unreadable files give none. */
export async function readClientContacts(root: string, slug: string): Promise<CortexShareContact[]> {
  if (!SLUG.test(slug)) return [];
  const [business, profile] = await Promise.all([
    safeRead(root, slug, BUSINESS_FILE.split('/')),
    safeRead(root, slug, [PROFILE_FILE]),
  ]);
  return parseContacts(business, profile).map((c) => ({ name: c.name, email: c.email, main: c.main }));
}
