// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectList } from '../../../shared/projects-contract.ts';
import { setChoice } from '../state/client-choice.ts';
import { projectsStore } from '../state/projects.ts';
import { workingOnNotice, workOnProject } from '../state/working-on.ts';

vi.mock('../store.tsx', () => ({
  useStore: () => ({
    boot: {
      clients: [
        { slug: 'acme', name: 'Acme' },
        { slug: 'beta', name: 'Beta' },
      ],
    },
  }),
}));
const { SheetBar } = await import('./SheetBar.tsx');
const { ShellContext } = await import('./shell-context.ts');

const card = (key: string, client: string, title: string) => ({
  key,
  client,
  space: 'tds',
  title,
  slug: key.split('/')[1],
  archived: false,
});

function renderBar() {
  const shell = { state: { singleKeys: false }, dispatch: vi.fn() } as never;
  return render(
    <ShellContext.Provider value={shell}>
      <SheetBar title="Tasks" />
    </ShellContext.Provider>,
  );
}

beforeEach(() => {
  setChoice({ client: '', project: '' });
  workingOnNotice.clear();
  projectsStore.reset();
  projectsStore.apply({
    projects: [card('acme/site', 'acme', 'Site rebuild'), card('beta/app', 'beta', 'App')],
  } as unknown as ProjectList);
});
afterEach(cleanup);

describe('WorkingOnChip in the sheet bar', () => {
  it('shows "Working on: All work" with no cross while off', () => {
    renderBar();
    expect(screen.getByRole('button', { name: /Working on:\s*All work/ }).id).toBe('working-on');
    expect(screen.queryByRole('button', { name: /Stop working on/ })).toBeNull();
  });

  it('shows the client and project with a labelled cross while on', () => {
    renderBar();
    act(() => workOnProject('acme/site'));
    expect(screen.getByRole('button', { name: /Working on:\s*Acme · Site rebuild/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop working on Acme · Site rebuild' })).toBeTruthy();
  });

  it('the cross clears it and announces it, with no Undo', () => {
    renderBar();
    act(() => workOnProject('acme/site'));
    fireEvent.click(screen.getByRole('button', { name: /Stop working on/ }));
    expect(screen.getByRole('button', { name: /Working on:\s*All work/ })).toBeTruthy();
    expect(
      screen.getAllByRole('status').some((s) => s.textContent === 'Working on Acme · Site rebuild cleared'),
    ).toBe(true);
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('after the cross, the keyboard is on the chip button, and the chip does not claim to be expanded', () => {
    renderBar();
    act(() => workOnProject('acme/site'));
    const chip = screen.getByRole('button', { name: /Working on:/ });
    expect(chip.hasAttribute('aria-expanded')).toBe(false);
    const cross = screen.getByRole('button', { name: /Stop working on/ });
    cross.focus();
    fireEvent.click(cross);
    expect(screen.queryByRole('button', { name: /Stop working on/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Working on:\s*All work/ }));
    expect((document.activeElement as HTMLElement).id).toBe('working-on');
  });

  it('pressing it opens one picker: All work, clients and projects; choosing a client sets it alone', () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /Working on:/ }));
    const box = screen.getByRole('combobox', { name: 'Working on' });
    expect(box).toBeTruthy();
    const list = screen.getByRole('listbox');
    const names = within(list)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(names).toEqual(
      expect.arrayContaining(['All work, chosen', 'Acme', 'Beta', 'Acme · Site rebuild']),
    );
    expect(names.some((n) => /My projects$/.test(n ?? ''))).toBe(false);
    fireEvent.click(within(list).getByRole('option', { name: 'Beta' }));
    expect(screen.getByRole('button', { name: /Working on:\s*Beta$/ })).toBeTruthy();
  });

  it('choosing a project from the picker sets client and project', () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /Working on:/ }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Acme · Site rebuild' }));
    expect(screen.getByRole('button', { name: /Working on:\s*Acme · Site rebuild/ })).toBeTruthy();
  });
});
