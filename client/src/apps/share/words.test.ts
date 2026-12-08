import { describe, expect, it } from 'vitest';
import { doc, link } from './testing.ts';
import {
  answerWords,
  cleanTitle,
  documentLine,
  openedWords,
  sentWords,
  shortDate,
  summaryLine,
} from './words.ts';

describe('share words', () => {
  it('says the summary line for one, two and three people', () => {
    const sam = { email: 'sam@acme.com', name: 'Sam Jones' };
    const pat = { email: 'pat@acme.com' };
    const lee = { email: 'lee@acme.com' };
    expect(summaryLine('Google Ads audit', [])).toBe('');
    expect(summaryLine('Google Ads audit', [sam])).toBe(
      'Sends a link to view Google Ads audit to Sam Jones. Anyone with the link can view it.',
    );
    expect(summaryLine('Google Ads audit', [sam, pat])).toBe(
      'Sends a link to view Google Ads audit to Sam Jones and 1 other. Anyone with the link can view it.',
    );
    expect(summaryLine('Google Ads audit', [pat, sam, lee])).toContain('pat@acme.com and 2 others.');
  });

  it('writes a short London date', () => {
    expect(shortDate('2026-12-03T09:00:00Z')).toBe('3 Dec');
    expect(shortDate(null)).toBe('');
    expect(shortDate('nonsense')).toBe('');
  });

  it('says sent and opened', () => {
    expect(sentWords(link())).toBe('Sent 3 Dec');
    expect(sentWords(link({ emailState: 'failed' }))).toMatch(/didn't send/);
    expect(openedWords(link())).toBe('Not opened yet');
    expect(
      openedWords(link({ firstOpenedAt: '2026-12-04T09:00:00Z', lastOpenedAt: '2026-12-04T09:00:00Z' })),
    ).toBe('Opened 4 Dec');
  });

  it('says the latest answer, and when it was on an earlier copy', () => {
    const d = doc({ version: 2 });
    const approved = link({
      response: {
        decision: 'approved',
        name: 'Sam Jones',
        comment: null,
        version: 2,
        at: '2026-12-05T10:00:00Z',
      },
    });
    const asked = link({
      response: {
        decision: 'changes',
        name: 'Sam',
        comment: 'Fix p3',
        version: 2,
        at: '2026-12-05T10:00:00Z',
      },
    });
    const older = link({
      response: {
        decision: 'approved',
        name: 'Sam Jones',
        comment: null,
        version: 1,
        at: '2026-12-05T10:00:00Z',
      },
    });
    expect(answerWords(approved, d)).toBe('Approved by Sam Jones, 5 Dec');
    expect(answerWords(asked, d)).toBe('Asked for changes, 5 Dec');
    expect(answerWords(older, d)).toBe('Approved by Sam Jones, 5 Dec, on an earlier copy');
    expect(answerWords(link(), d)).toBeNull();
  });

  it('tidies a title to one line: tabs, line breaks and runs of spaces become single spaces', () => {
    expect(cleanTitle('  December\tproposal\r\nfor   Acme ')).toBe('December proposal for Acme');
    expect(cleanTitle('Plain title')).toBe('Plain title');
    expect(cleanTitle(' \t\n ')).toBe('');
  });

  it('says when the link stops working or stopped', () => {
    expect(documentLine(doc())).toBe('The link stops working on 3 Mar 2027.');
    expect(documentLine(doc({ status: 'expired' }))).toBe('The link stopped working on 3 Mar 2027.');
    expect(documentLine(doc({ status: 'stopped' }))).toBe('Sharing was stopped.');
  });
});
