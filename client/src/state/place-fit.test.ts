import { afterEach, describe, expect, it } from 'vitest';
import { clientChoice, setChoice } from './client-choice.ts';
import { placeFit, showAllStore, startsSoon } from './place-fit.ts';

const acme = { client: 'client:acme', project: '' as const };
const site = { client: 'client:acme', project: 'acme/projects/site' as const };
const mine = { client: 'personal', project: '' as const };
const off = { client: '', project: '' as const };

afterEach(() => {
  setChoice({ client: '', project: '' });
  showAllStore.reset();
});

describe('placeFit', () => {
  it('fits everything when Working on is off', () => {
    expect(placeFit({ client: null, project: null }, off)).toBe('in');
    expect(placeFit({ client: null, project: null }, { client: 'none', project: '' })).toBe('in');
  });
  it('a client alone keeps that client and drops the rest, unmatched included', () => {
    expect(placeFit({ client: 'acme', project: null }, acme)).toBe('in');
    expect(placeFit({ client: 'acme', project: 'acme/projects/site' }, acme)).toBe('in');
    expect(placeFit({ client: 'other', project: null }, acme)).toBe('out');
    expect(placeFit({ client: null, project: null }, acme)).toBe('out');
  });
  it('a project keeps its own items plus the client items with no project', () => {
    expect(placeFit({ client: 'acme', project: 'acme/projects/site' }, site)).toBe('in');
    expect(placeFit({ client: 'acme', project: null }, site)).toBe('in');
    expect(placeFit({ client: 'acme', project: 'acme/projects/other' }, site)).toBe('out');
    expect(placeFit({ client: 'other', project: null }, site)).toBe('out');
    expect(placeFit({ client: null, project: null }, site)).toBe('out');
  });
  it('an outside item starting soon reads soon-outside', () => {
    expect(placeFit({ client: null, project: null, soon: true }, acme)).toBe('soon-outside');
    expect(placeFit({ client: 'acme', project: null, soon: true }, acme)).toBe('in');
  });
  it('My projects · one project keeps only that project', () => {
    const diary = { client: 'personal', project: 'personal/projects/diary' };
    expect(placeFit({ client: null, project: 'personal/projects/diary' }, diary)).toBe('in');
    expect(placeFit({ client: null, project: 'personal/projects/garden' }, diary)).toBe('out');
  });

  it('My projects keeps only personal-project items', () => {
    expect(placeFit({ client: null, project: 'personal/projects/diary' }, mine)).toBe('in');
    expect(placeFit({ client: 'acme', project: null }, mine)).toBe('out');
    expect(placeFit({ client: null, project: null }, mine)).toBe('out');
  });
  it('follows a moved project to its client now', () => {
    const cards = [{ key: 'acme/projects/site', client: 'acme', movedFrom: ['old/projects/site'] }];
    expect(placeFit({ client: 'old', project: 'old/projects/site' }, acme, cards)).toBe('in');
    expect(placeFit({ client: 'old', project: 'old/projects/site' }, site, cards)).toBe('in');
    const old = { client: 'client:old', project: '' as const };
    expect(placeFit({ client: 'old', project: 'old/projects/site' }, old, cards)).toBe('out');
  });
});

describe('startsSoon', () => {
  const now = new Date(2026, 10, 24, 10, 0).getTime();
  const at = (h: number, m = 0) => new Date(2026, 10, 24, h, m).toISOString();
  it('is true for a meeting in progress or within the hour', () => {
    expect(startsSoon({ start: at(9, 30), end: at(10, 30), allDay: false }, now)).toBe(true);
    expect(startsSoon({ start: at(10, 59), end: at(11, 30), allDay: false }, now)).toBe(true);
  });
  it('is false later, and for all-day', () => {
    expect(startsSoon({ start: at(11, 1), end: at(12), allDay: false }, now)).toBe(false);
    expect(startsSoon({ start: '2026-11-24', end: null, allDay: true }, now)).toBe(false);
  });
});

describe('showAllStore', () => {
  it('is per place and resets when Working on changes', () => {
    setChoice({ client: 'client:acme', project: '' });
    showAllStore.set('meetings', true);
    expect(showAllStore.get('meetings')).toBe(true);
    expect(showAllStore.get('chats')).toBe(false);
    clientChoice.set('client:acme');
    expect(showAllStore.get('meetings')).toBe(true);
    setChoice({ client: 'client:other', project: '' });
    expect(showAllStore.get('meetings')).toBe(false);
  });
});
