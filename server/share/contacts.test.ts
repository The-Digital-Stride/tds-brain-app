// The share sheet's contacts (decision 19): the same files and parser as the project page, read only.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readClientContacts } from './contacts.ts';

let root: string;
let outside: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'share-contacts-'));
  outside = mkdtempSync(join(tmpdir(), 'share-outside-'));
  mkdirSync(join(root, 'clients', 'acme', 'context'), { recursive: true });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

describe('readClientContacts', () => {
  it("reads the client's business.md", async () => {
    writeFileSync(
      join(root, 'clients', 'acme', 'context', 'business.md'),
      '# Acme\n\n## Contacts\n\n- Main contact: Jo Bloggs (jo@acme-heating.co.uk)\n',
    );
    const contacts = await readClientContacts(root, 'acme');
    expect(contacts).toEqual([{ name: 'Jo Bloggs', email: 'jo@acme-heating.co.uk', main: true }]);
  });

  it('reads nothing through a link out of the brain, or for an odd slug', async () => {
    writeFileSync(join(outside, 'business.md'), '- Main contact: Eve (eve@elsewhere.co.uk)\n');
    symlinkSync(join(outside, 'business.md'), join(root, 'clients', 'acme', 'context', 'business.md'));
    expect(await readClientContacts(root, 'acme')).toEqual([]);
    expect(await readClientContacts(root, '../acme')).toEqual([]);
    expect(await readClientContacts(root, 'nobody')).toEqual([]);
  });
});
