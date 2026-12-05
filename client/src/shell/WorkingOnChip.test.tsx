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
  it('sits after the sheet own controls, just before Search', () => {
    const shell = { state: { singleKeys: false }, dispatch: vi.fn() } as never;
    render(
      <ShellContext.Provider value={shell}>
        <SheetBar title="Chat">
          <span data-testid="own-chip">Acme · Site rebuild</span>
        </SheetBar>
      </ShellContext.Provider>,
    );
    const own = screen.getByTestId('own-chip');
    const chip = screen.getByRole('button', { name: /^Working on:/ });
    const search = screen.getByRole('button', { name: 'Search or jump to' });
    expect(own.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chip.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows "Working on: All work" with no cross while off', () => {
    renderBar();
    expect(screen.getByRole('button', { name: /^Working on:\s*All work/ }).id).toBe('working-on');
    expect(screen.queryByRole('button', { name: /Clear Working on/ })).toBeNull();
  });

  it('shows the client and project with a labelled cross while on', () => {
    renderBar();
    act(() => workOnProject('acme/site'));
    expect(screen.getByRole('button', { name: /^Working on:\s*Acme · Site rebuild/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear Working on: Acme · Site rebuild' })).toBeTruthy();
  });

  it('the cross clears it and announces it, with no Undo', () => {
    renderBar();
    act(() => workOnProject('acme/site'));
    fireEvent.click(screen.getByRole('button', { name: /Clear Working on/ }));
    expect(screen.getByRole('button', { name: /^Working on:\s*All work/ })).toBeTruthy();
    expect(
      screen.getAllByRole('status').some((s) => s.textContent === 'Working on Acme · Site rebuild cleared'),
    ).toBe(true);
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('after the cross, the keyboard is on the chip button, and the chip does not claim to be expanded', () => {
    renderBar();
    act(() => workOnProject('acme/site'));
    const chip = screen.getByRole('button', { name: /^Working on:/ });
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    const cross = screen.getByRole('button', { name: /Clear Working on/ });
    cross.focus();
    fireEvent.click(cross);
    expect(screen.queryByRole('button', { name: /Clear Working on/ })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Working on:\s*All work/ }));
    expect((document.activeElement as HTMLElement).id).toBe('working-on');
  });

  it('pressing it opens one picker: All work, clients and projects; choosing a client sets it alone', () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /^Working on:/ }));
    const box = screen.getByRole('combobox', { name: 'Working on' });
    expect(box).toBeTruthy();
    const list = screen.getByRole('listbox');
    const names = within(list)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(names).toEqual(
      expect.arrayContaining(['All work, chosen', 'Whole client, Acme', 'Site rebuild, Acme', 'App, Beta']),
    );
    expect(Array.from(document.querySelectorAll('.ss-grp')).map((g) => g.textContent)).toEqual([
      'Acme',
      'Beta',
    ]);
    expect(names.some((n) => /My projects$/.test(n ?? ''))).toBe(false);
    // Same order as Chat for: each client, then its projects; no Auto or No client.
    expect(names.indexOf('Whole client, Acme')).toBeLessThan(names.indexOf('Site rebuild, Acme'));
    expect(names.indexOf('Site rebuild, Acme')).toBeLessThan(names.indexOf('Whole client, Beta'));
    expect(names.some((n) => /^(Auto|No client)/.test(n ?? ''))).toBe(false);
    // The chip stays where it is: the list is a drop-down under it, with the note about what it narrows.
    expect(document.querySelector('.wo-group #working-on')).toBeTruthy();
    expect(document.querySelector('.wo-pop')?.textContent).toContain(
      'Narrows Home, Tasks, Files, Projects and Earlier chats. My day and open chats show everything.',
    );
    fireEvent.click(within(list).getByRole('option', { name: 'Whole client, Beta' }));
    expect(screen.getByRole('button', { name: /^Working on:\s*Beta$/ })).toBeTruthy();
  });

  it('opened while on a project, the picker shows that project chosen', () => {
    act(() => workOnProject('acme/site'));
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /^Working on:/ }));
    const names = within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(names).toContain('Site rebuild, Acme, chosen');
    expect((screen.getByRole('combobox', { name: 'Working on' }) as HTMLInputElement).value).toBe(
      'Acme · Site rebuild',
    );
  });

  it('a finished project that is already chosen stays in the list and reads "Client · Project"', () => {
    projectsStore.apply({
      projects: [
        { ...card('acme/old', 'acme', 'Old job'), status: 'done' },
        card('acme/site', 'acme', 'Site rebuild'),
      ],
    } as unknown as ProjectList);
    act(() => workOnProject('acme/old'));
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /^Working on:/ }));
    expect((screen.getByRole('combobox', { name: 'Working on' }) as HTMLInputElement).value).toBe(
      'Acme · Old job',
    );
    const names = within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(names).toContain('Old job, Acme, chosen');
    expect(names.some((n) => n?.startsWith('Whole client'))).toBe(true);
  });

  it('choosing a project from the picker sets client and project', () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /^Working on:/ }));
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Site rebuild, Acme' }));
    expect(screen.getByRole('button', { name: /^Working on:\s*Acme · Site rebuild/ })).toBeTruthy();
  });

  it('keeps the full name on the button and wraps the client so a narrow sheet can drop it, keeping the title', () => {
    renderBar();
    act(() => workOnProject('acme/site'));
    const btn = screen.getByRole('button', { name: 'Working on: Acme · Site rebuild' });
    const lead = btn.querySelector('.wo-lead');
    expect(lead?.textContent).toBe('Acme ·');
    expect(btn.querySelector('.wo-label')?.textContent).toBe('Acme · Site rebuild');
  });

  it('a client alone has no lead part to drop', () => {
    renderBar();
    act(() => workOnProject('acme/site'));
    act(() => setChoice({ client: 'client:acme', project: '' }));
    expect(document.querySelector('.wo-lead')).toBeNull();
  });

  it('keeps its "Working on" label and a target icon on and off; the cross is attached and the chip never turns into a box', () => {
    renderBar();
    const chip = () => screen.getByRole('button', { name: /^Working on:/ });
    expect(chip().querySelector('.wo-prefix')?.textContent).toBe('Working on');
    expect(chip().querySelector('.icon-target-dot')).toBeTruthy();
    act(() => workOnProject('acme/site'));
    expect(chip().querySelector('.wo-prefix')?.textContent).toBe('Working on');
    expect(chip().closest('.wo')?.hasAttribute('data-on')).toBe(true);
    expect(chip().nextElementSibling?.getAttribute('aria-label')).toBe(
      'Clear Working on: Acme · Site rebuild',
    );
    fireEvent.click(chip());
    expect(chip().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('combobox', { name: 'Working on' })).toBeTruthy();
    // Pressing the chip again closes the drop-down.
    fireEvent.click(chip());
    expect(screen.queryByRole('combobox', { name: 'Working on' })).toBeNull();
  });

  it('Escape closes the drop-down and puts the keyboard back on the chip', () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /^Working on:/ }));
    const box = screen.getByRole('combobox', { name: 'Working on' });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('combobox', { name: 'Working on' })).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('working-on'));
  });

  it('the global group is Working on, Search, then the panel toggle', () => {
    const shell = { state: { singleKeys: false }, dispatch: vi.fn() } as never;
    render(
      <ShellContext.Provider value={shell}>
        <SheetBar title="Chat" panel="Files and details" />
      </ShellContext.Provider>,
    );
    const group = document.querySelector('.bar-global') as HTMLElement;
    const names = Array.from(group.querySelectorAll(':scope > .wo, :scope > button')).map(
      (n) => n.getAttribute('aria-label') ?? n.className,
    );
    expect(names).toEqual(['wo', 'Search or jump to', 'Files and details']);
    expect(group.querySelector('.bar-slot')).toBeNull();
  });

  it('keeps an empty panel slot when the page has no panel, so Search never moves', () => {
    renderBar();
    const group = document.querySelector('.bar-global') as HTMLElement;
    expect(group.lastElementChild?.classList.contains('bar-slot')).toBe(true);
    expect(group.lastElementChild?.getAttribute('aria-hidden')).toBe('true');
  });

  it('a crumb lead with onCrumb is a button; titleEnd sits right after the h1; without onCrumb the lead is plain text', () => {
    const shell = { state: { singleKeys: false }, dispatch: vi.fn() } as never;
    const onCrumb = vi.fn();
    const { rerender } = render(
      <ShellContext.Provider value={shell}>
        <SheetBar
          title="Report"
          crumb="Chats"
          onCrumb={onCrumb}
          titleEnd={<span data-testid="end">Tag</span>}
        />
      </ShellContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Chats' }));
    expect(onCrumb).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { level: 1 }).nextElementSibling).toBe(screen.getByTestId('end'));
    rerender(
      <ShellContext.Provider value={shell}>
        <SheetBar title="Report" crumb="Chats" />
      </ShellContext.Provider>,
    );
    expect(screen.queryByRole('button', { name: 'Chats' })).toBeNull();
    expect(screen.getByText('Chats')).toBeTruthy();
  });
});
