// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setChoice } from './client-choice.ts';
import { projectsStore } from './projects.ts';
import {
  clearWorkingOn,
  taskFit,
  useWorkingOn,
  type WorkingOn,
  workingOnLabel,
  workingOnNotice,
  workOnProject,
} from './working-on.ts';

const cards = [
  { key: 'acme/site', client: 'acme', space: 'tds', title: 'Site rebuild', slug: 'site' },
  { key: 'acme/seo', client: 'acme', space: 'tds', title: 'SEO', slug: 'seo' },
  { key: 'beta/app', client: 'beta', space: 'tds', title: 'App', slug: 'app' },
  { key: 'personal/diary', client: null, space: 'personal', title: 'Diary', slug: 'diary' },
];
const clients = [
  { slug: 'acme', name: 'Acme' },
  { slug: 'beta', name: 'Beta' },
];
const off: WorkingOn = { client: '', project: '' };
const acme: WorkingOn = { client: 'client:acme', project: '' };
const acmeSite: WorkingOn = { client: 'client:acme', project: 'acme/site' };

beforeEach(() => {
  setChoice({ client: '', project: '' });
  workingOnNotice.clear();
  projectsStore.reset();
});

describe('taskFit', () => {
  it('is "all" when Working on is off', () => {
    expect(taskFit({ client: 'beta', project: 'beta/app' }, off, cards)).toBe('all');
  });
  it('client + project: only that project is in', () => {
    expect(taskFit({ client: 'acme', project: 'acme/site' }, acmeSite, cards)).toBe('in');
    expect(taskFit({ client: 'acme', project: 'acme/seo' }, acmeSite, cards)).toBe('out');
    expect(taskFit({ client: 'acme', project: null }, acmeSite, cards)).toBe('out');
  });
  it('client alone: the client field or any project of that client is in', () => {
    expect(taskFit({ client: 'acme', project: null }, acme, cards)).toBe('in');
    expect(taskFit({ client: null, project: 'acme/seo' }, acme, cards)).toBe('in');
    expect(taskFit({ client: 'beta', project: 'beta/app' }, acme, cards)).toBe('out');
    expect(taskFit({ client: null, project: null }, acme, cards)).toBe('out');
  });
  it('client alone still reads a project key when the cards have not loaded', () => {
    expect(taskFit({ client: null, project: 'acme/seo' }, acme, undefined)).toBe('in');
  });
  it('personal alone takes personal projects only', () => {
    const personal: WorkingOn = { client: 'personal', project: '' };
    expect(taskFit({ client: null, project: 'personal/diary' }, personal, cards)).toBe('in');
    expect(taskFit({ client: 'acme', project: 'acme/site' }, personal, cards)).toBe('out');
  });
  it('an urgent open task outside is "urgent-outside"; inside it is just "in"', () => {
    expect(taskFit({ client: 'beta', project: 'beta/app', urgent: true }, acmeSite, cards)).toBe(
      'urgent-outside',
    );
    expect(taskFit({ client: 'acme', project: 'acme/site', urgent: true }, acmeSite, cards)).toBe('in');
  });
  it('a done task never cuts through, and urgent:false does not', () => {
    expect(taskFit({ client: 'beta', project: null, urgent: true, done: true }, acme, cards)).toBe('out');
    expect(taskFit({ client: 'beta', project: null, urgent: false }, acme, cards)).toBe('out');
  });
});

describe('workingOnLabel', () => {
  it('says All work, the client, or Client · Project', () => {
    expect(workingOnLabel(off, clients, cards)).toBe('All work');
    expect(workingOnLabel(acme, clients, cards)).toBe('Acme');
    expect(workingOnLabel(acmeSite, clients, cards)).toBe('Acme · Site rebuild');
  });
});

describe('useWorkingOn', () => {
  it('follows workOnProject and clear, and clear announces with no Undo', () => {
    const { result } = renderHook(() => useWorkingOn(clients));
    expect(result.current.active).toBe(false);
    act(() => workOnProject('acme/site'));
    expect(result.current.on).toEqual(acmeSite);
    expect(result.current.active).toBe(true);
    act(() => result.current.clear());
    expect(result.current.on).toEqual(off);
    expect(workingOnNotice.get()).toBe('Working on Acme cleared');
  });
  it('treats the old "No client" pick as off', () => {
    const { result } = renderHook(() => useWorkingOn(clients));
    act(() => setChoice({ client: 'none', project: '' }));
    expect(result.current.active).toBe(false);
    act(() => clearWorkingOn('x'));
    expect(workingOnNotice.get()).toBe('Working on x cleared');
  });
});
