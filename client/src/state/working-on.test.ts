// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectList } from '../../../shared/projects-contract.ts';
import { projectChoice, setChoice } from './client-choice.ts';
import { projectsStore } from './projects.ts';
import {
  checkStaleWorkingOn,
  clearWorkingOn,
  noteClients,
  resetWorkingOnKeeping,
  restoreWorkingOn,
  setWorkingOn,
  staleSentence,
  staleWorkingOn,
  startKeepingWorkingOn,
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
  resetWorkingOnKeeping();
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

describe('kept Working on (project picking R3)', () => {
  const listOf = (...cs: (object | undefined)[]) =>
    ({
      projects: cs.map((c) => ({ archived: false, status: 'active', ...c })),
      canChange: true,
      looseLabels: 0,
      duplicates: [],
      skippedFolders: 0,
    }) as unknown as ProjectList;
  const loaded = () => projectsStore.apply(listOf(cards[0], cards[1], cards[2]));

  describe('restore', () => {
    it('puts the kept choice back without announcing or saving itself back', () => {
      vi.useFakeTimers();
      const save = vi.fn(async () => {});
      restoreWorkingOn({ client: 'client:acme', project: 'acme/site' });
      const stop = startKeepingWorkingOn(save);
      expect(projectChoice.get()).toEqual({ client: 'client:acme', project: 'acme/site' });
      expect(workingOnNotice.get()).toBe('');
      vi.advanceTimersByTime(2000);
      expect(save).not.toHaveBeenCalled();
      stop();
      vi.useRealTimers();
    });
    it('runs once, ignores "No client" and malformed values', () => {
      restoreWorkingOn({ client: 'none', project: '' });
      expect(projectChoice.get().client).toBe('');
      restoreWorkingOn({ client: 'client:acme', project: '' }); // second call: already restored
      expect(projectChoice.get().client).toBe('');
      resetWorkingOnKeeping();
      restoreWorkingOn(null);
      expect(projectChoice.get().client).toBe('');
      resetWorkingOnKeeping();
      restoreWorkingOn({ client: 5, project: '' } as never);
      expect(projectChoice.get().client).toBe('');
    });
  });

  describe('saving', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('saves 500 ms after the last change, last write wins', () => {
      const save = vi.fn(async () => {});
      const stop = startKeepingWorkingOn(save);
      setWorkingOn(acme);
      vi.advanceTimersByTime(300);
      setWorkingOn(acmeSite);
      vi.advanceTimersByTime(499);
      expect(save).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(save).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledWith({ client: 'client:acme', project: 'acme/site' });
      stop();
    });
    it('saves null when Working on is cleared, and never saves "No client"', () => {
      const save = vi.fn(async () => {});
      const stop = startKeepingWorkingOn(save);
      setWorkingOn(acme);
      vi.advanceTimersByTime(600);
      clearWorkingOn('Acme');
      vi.advanceTimersByTime(600);
      expect(save).toHaveBeenLastCalledWith(null);
      save.mockClear();
      setChoice({ client: 'none', project: '' });
      vi.advanceTimersByTime(600);
      expect(save).not.toHaveBeenCalled();
      stop();
    });
    it('flushes straight away when the page is hidden', () => {
      const save = vi.fn(async () => {});
      const stop = startKeepingWorkingOn(save);
      setWorkingOn(acme);
      window.dispatchEvent(new Event('pagehide'));
      expect(save).toHaveBeenCalledWith({ client: 'client:acme', project: '' });
      vi.advanceTimersByTime(600);
      expect(save).toHaveBeenCalledTimes(1);
      stop();
    });
    it('a failed save is quiet and the next change saves again', async () => {
      const save = vi.fn(async () => {
        throw new Error('down');
      });
      const stop = startKeepingWorkingOn(save);
      setWorkingOn(acme);
      vi.advanceTimersByTime(600);
      await Promise.resolve();
      setWorkingOn(acmeSite);
      vi.advanceTimersByTime(600);
      expect(save).toHaveBeenCalledTimes(2);
      stop();
    });
  });

  describe('a stale Working on clears out loud', () => {
    it('project gone: cleared, notice names Client · Project', () => {
      noteClients(clients);
      setWorkingOn(acmeSite);
      projectsStore.apply(listOf(cards[1], cards[2]));
      checkStaleWorkingOn();
      expect(projectChoice.get()).toEqual({ client: '', project: '' });
      // Said once, by the strip (SheetNotices); the chip's line stays quiet.
      expect(workingOnNotice.get()).toBe('');
      expect(staleWorkingOn.get()).toEqual({ label: 'Acme', reason: 'project-gone' });
      expect(staleSentence(staleWorkingOn.get() as never)).toBe(
        'Working on Acme was cleared: the project is no longer listed.',
      );
    });
    it('project finished or archived (restored): cleared with its Client · Project label', () => {
      noteClients(clients);
      restoreWorkingOn({ client: 'client:acme', project: 'acme/site' });
      projectsStore.apply(listOf({ ...cards[0], status: 'done' }, cards[1]));
      checkStaleWorkingOn();
      expect(projectChoice.get().client).toBe('');
      expect(staleWorkingOn.get()).toEqual({ label: 'Acme · Site rebuild', reason: 'project-finished' });
      expect(workingOnNotice.get()).toBe('');
      expect(staleSentence(staleWorkingOn.get() as never)).toBe(
        'Working on Acme · Site rebuild was cleared: the project is finished.',
      );
    });
    it('archived counts as finished', () => {
      noteClients(clients);
      restoreWorkingOn({ client: 'client:acme', project: 'acme/site' });
      projectsStore.apply(listOf({ ...cards[0], archived: true }));
      checkStaleWorkingOn();
      expect(staleWorkingOn.get()?.reason).toBe('project-finished');
    });
    it('a finished project picked this session is not cleared', () => {
      noteClients(clients);
      projectsStore.apply(listOf({ ...cards[0], status: 'done' }));
      workOnProject('acme/site');
      checkStaleWorkingOn();
      expect(projectChoice.get().project).toBe('acme/site');
    });
    it('client gone: cleared; the label is the remembered name, never a slug', () => {
      noteClients(clients);
      setWorkingOn({ client: 'client:beta', project: '' });
      projectsStore.apply(listOf(cards[0]));
      noteClients([{ slug: 'acme', name: 'Acme' }]);
      checkStaleWorkingOn();
      expect(projectChoice.get().client).toBe('');
      expect(staleWorkingOn.get()).toEqual({ label: 'Beta', reason: 'client-gone' });
      expect(workingOnNotice.get()).toBe('');
    });
    it('a client never seen named reads as words, not a slug', () => {
      noteClients([{ slug: 'acme', name: 'Acme' }]);
      setWorkingOn({ client: 'client:old-mill', project: '' });
      projectsStore.apply(listOf(cards[0]));
      checkStaleWorkingOn();
      expect(staleWorkingOn.get()?.label).toBe('Old mill');
    });
    it('the card gone and the client still known: the label is the client name', () => {
      noteClients(clients);
      setWorkingOn(acmeSite);
      projectsStore.apply(listOf(cards[2]));
      checkStaleWorkingOn();
      expect(staleWorkingOn.get()?.label).toBe('Acme');
    });
    it('never clears when the lists have not been read, or the read failed', () => {
      setWorkingOn(acmeSite);
      checkStaleWorkingOn(); // no list, no clients
      projectsStore.apply(listOf(cards[1]));
      checkStaleWorkingOn(); // list, but no clients read
      expect(projectChoice.get().project).toBe('acme/site');
      noteClients(clients);
      noteClients([]); // an empty list is ignored
      checkStaleWorkingOn();
      expect(projectChoice.get().project).toBe('');
    });
    it('a kept project that is still there stays', () => {
      noteClients(clients);
      restoreWorkingOn({ client: 'client:acme', project: 'acme/site' });
      loaded();
      checkStaleWorkingOn();
      expect(projectChoice.get().project).toBe('acme/site');
      expect(staleWorkingOn.get()).toBeNull();
    });
    it('the strip goes when dismissed, and when Working on is set again', () => {
      noteClients(clients);
      setWorkingOn(acmeSite);
      projectsStore.apply(listOf(cards[1]));
      checkStaleWorkingOn();
      staleWorkingOn.dismiss();
      expect(staleWorkingOn.get()).toBeNull();
      setWorkingOn(acmeSite);
      projectsStore.apply(listOf(cards[1]));
      checkStaleWorkingOn();
      expect(staleWorkingOn.get()).not.toBeNull();
      workOnProject('acme/seo');
      expect(staleWorkingOn.get()).toBeNull();
    });
    it('the hook runs the check once the lists arrive', () => {
      setWorkingOn(acmeSite);
      renderHook(() => useWorkingOn(clients));
      act(() => projectsStore.apply(listOf(cards[1])));
      expect(projectChoice.get().project).toBe('');
      expect(staleWorkingOn.get()?.reason).toBe('project-gone');
    });
  });
});
