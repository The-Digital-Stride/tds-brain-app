import { describe, expect, it } from 'vitest';
import { SUGGESTION_MAX_CHARS } from '../../shared/time-contract.ts';
import { buildSuggestPrompt, parseSuggestion } from './suggest.ts';

describe('parseSuggestion (decision 33)', () => {
  it('keeps the first line with words only', () => {
    expect(parseSuggestion('\n\n  Drafted the March ad copy  \nAnd then some more\nThird')).toBe(
      'Drafted the March ad copy',
    );
    expect(parseSuggestion('Reviewed search terms\r\nSecond')).toBe('Reviewed search terms');
  });

  it('strips control and bidi characters, bullets, bold, labels and quotes', () => {
    expect(parseSuggestion('Fixed\u0007 the\u202e tracking\u2066 tag')).toBe('Fixed the tracking tag');
    expect(parseSuggestion('- "Built the landing page"')).toBe('Built the landing page');
    expect(parseSuggestion('**Description:** Wrote the brief')).toBe('Wrote the brief');
    expect(parseSuggestion('“Checked the budget pacing”')).toBe('Checked the budget pacing');
  });

  it(`cuts a long line to ${SUGGESTION_MAX_CHARS} characters on a word boundary`, () => {
    const long = `${'Planned the campaign structure and wrote headlines for '.repeat(4)}end`;
    const out = parseSuggestion(long) ?? '';
    expect(Array.from(out).length).toBeLessThanOrEqual(SUGGESTION_MAX_CHARS);
    expect(long.startsWith(out)).toBe(true);
    expect(long[out.length]).toBe(' ');
    expect(out).not.toMatch(/[\s,]$/);
    // One unbroken word is cut at the limit.
    expect(Array.from(parseSuggestion('x'.repeat(300)) ?? '')).toHaveLength(SUGGESTION_MAX_CHARS);
    // Exactly the limit is kept whole.
    const exact = 'a'.repeat(SUGGESTION_MAX_CHARS);
    expect(parseSuggestion(exact)).toBe(exact);
  });

  it('answers null for an empty answer, quotes alone, or not text', () => {
    expect(parseSuggestion('')).toBeNull();
    expect(parseSuggestion('  \n\t\n ')).toBeNull();
    expect(parseSuggestion('""')).toBeNull();
    expect(parseSuggestion('\u0000\u202e')).toBeNull();
    expect(parseSuggestion(undefined)).toBeNull();
  });
});

describe('buildSuggestPrompt (decision 33)', () => {
  it('gives the entry times in London time, and the rules', () => {
    // 1 July is BST: 08:00Z is 09:00 in London.
    const p = buildSuggestPrompt({
      workDate: '2026-07-01',
      startAt: '2026-07-01T08:00:00.000Z',
      minutes: 45,
    });
    expect(p).toContain('between 09:00 and 09:45 (London time) on Wednesday 1 July 2026');
    expect(p).toContain('past tense');
    expect(p).toContain('UK English');
    expect(p).toContain(`at most ${SUGGESTION_MAX_CHARS} characters`);
    expect(p).toContain('No greeting, no quotation marks');
    expect(p).toContain('personal details');
    expect(p).toContain('Do not mention Claude or AI');
    expect(p).toContain('Do not use any tools');
  });

  it('says only the day when the entry has no clock time', () => {
    const p = buildSuggestPrompt({ workDate: '2026-11-27', startAt: null, minutes: 30 });
    expect(p).toContain('in this chat on Friday 27 November 2026.');
  });
});
