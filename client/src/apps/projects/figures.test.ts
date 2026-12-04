import { describe, expect, it } from 'vitest';
import { splitFigure } from './figures.ts';

const p = (label: string, value: string, long = false, valueFirst = false) => ({
  label,
  value,
  long,
  valueFirst,
});

describe('splitFigure (one rule, in order: "Label: value", words then a number, a number then words, else whole)', () => {
  it('splits "Label: value" at the first colon followed by a space', () => {
    expect(splitFigure('Budget: £4,000 a month')).toEqual(p('Budget', '£4,000 a month'));
    expect(splitFigure('Click-through rate: 3.4%')).toEqual(p('Click-through rate', '3.4%'));
  });
  it('does not take a long sentence before a colon as a label', () => {
    const t = 'After the pages were rewritten and the new forms went live: 40 more leads';
    expect(splitFigure(t)).toEqual(p('', t, true));
  });
  it('takes the words before the first number as the label, and the rest as the value', () => {
    expect(splitFigure('Conversion 2.1% to 2.9%')).toEqual(p('Conversion', '2.1% to 2.9%'));
    expect(splitFigure('Bounce rate 41%')).toEqual(p('Bounce rate', '41%'));
    expect(splitFigure('Spend £1,200')).toEqual(p('Spend', '£1,200'));
    expect(splitFigure('Call at 14:05')).toEqual(p('Call at', '14:05'));
    expect(splitFigure('https://example.test')).toEqual(p('', 'https://example.test', true));
  });
  it('shows a leading number first, with the words after it as its label, only when those words have no number', () => {
    expect(splitFigure('12 pages')).toEqual(p('pages', '12', false, true));
    expect(splitFigure('£1,200 saved per month')).toEqual(p('saved per month', '£1,200', false, true));
    expect(splitFigure('35% more calls')).toEqual(p('more calls', '35%', false, true));
    expect(splitFigure('-8% bounce rate')).toEqual(p('bounce rate', '-8%', false, true));
    expect(splitFigure('2.5k visits')).toEqual(p('visits', '2.5k', false, true));
  });
  it('keeps a range or ratio whole, so its first number is never the headline alone', () => {
    expect(splitFigure('2.1% to 2.9% conversion')).toEqual(p('', '2.1% to 2.9% conversion', true));
    expect(splitFigure('3 of 5 pages fixed')).toEqual(p('', '3 of 5 pages fixed', true));
    expect(splitFigure('11 to 5 form fields')).toEqual(p('', '11 to 5 form fields', true));
  });
  it('keeps a bare number whole, tidies spaces, and treats an empty side as no split', () => {
    expect(splitFigure('42')).toEqual(p('', '42'));
    expect(splitFigure('  Leads:   40  ')).toEqual(p('Leads', '40'));
    expect(splitFigure(': 40')).toEqual(p('', ': 40'));
    expect(splitFigure('Leads: ')).toEqual(p('', 'Leads:'));
  });
});
