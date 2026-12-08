// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { doc, forFile, libraryItem } from './testing.ts';

vi.mock('../../api.ts', () => ({ api: {} }));
const { ShareButton } = await import('./ShareButton.tsx');
const { shareStore } = await import('./store.ts');

const item = libraryItem();
afterEach(() => {
  cleanup();
  shareStore.reset();
});

describe('ShareButton', () => {
  it('shows only when the server says the file is shareable', () => {
    const { rerender, container } = render(<ShareButton item={item} data={null} place="panel" />);
    expect(container.textContent).toBe('');
    rerender(
      <ShareButton item={item} data={forFile({ shareable: false, reason: 'Too big' })} place="panel" />,
    );
    expect(container.textContent).toBe('');
    rerender(<ShareButton item={item} data={forFile()} place="panel" />);
    expect(screen.getByRole('button', { name: /Share with client/ })).toBeTruthy();
  });

  it('opens the sheet for its own screen', () => {
    render(<ShareButton item={item} data={forFile()} place="viewer" />);
    fireEvent.click(screen.getByRole('button', { name: /Share with client/ }));
    expect(shareStore.get().sheet).toEqual({ key: `viewer:${item.id}`, mode: 'new' });
  });

  it('a file with a live share: the viewer says Add someone and adds to that share', () => {
    const data = forFile({ shares: [doc({ id: 'd7' })] });
    render(<ShareButton item={item} data={data} place="viewer" />);
    expect(screen.queryByRole('button', { name: /Share with client/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Add someone/ }));
    expect(shareStore.get().sheet).toEqual({ key: `viewer:${item.id}`, mode: 'add', documentId: 'd7' });
  });

  it('a file with a live share: the Files panel shows no button (its section has Add someone)', () => {
    const { container } = render(
      <ShareButton item={item} data={forFile({ shares: [doc()] })} place="panel" />,
    );
    expect(container.textContent).toBe('');
  });

  it('a stopped or expired share is not live: the button opens the new form', () => {
    for (const status of ['stopped', 'expired'] as const) {
      cleanup();
      shareStore.reset();
      render(<ShareButton item={item} data={forFile({ shares: [doc({ status })] })} place="viewer" />);
      fireEvent.click(screen.getByRole('button', { name: /Share with client/ }));
      expect(shareStore.get().sheet?.mode).toBe('new');
    }
  });
});
