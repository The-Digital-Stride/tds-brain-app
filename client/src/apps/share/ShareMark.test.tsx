// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { libraryItem } from './testing.ts';

const api = vi.hoisted(() => ({ shareForScope: vi.fn(), shareForFile: vi.fn() }));
vi.mock('../../api.ts', () => ({ api }));

const { ShareMark } = await import('./ShareMark.tsx');
const { shareStore, scopeOfPath, couldShare } = await import('./store.ts');

const path = (n: string) => `clients/acme/reports/${n}.pdf`;

beforeEach(() => {
  api.shareForScope.mockResolvedValue({
    toolbox: 'ready',
    marks: [
      { path: path('a'), mark: 'shared' },
      { path: path('b'), mark: 'approved' },
      { path: path('c'), mark: 'changes' },
    ],
  });
});
afterEach(() => {
  cleanup();
  shareStore.reset();
  api.shareForScope.mockReset();
});

describe('ShareMark', () => {
  it('shows a word for each of the three states, with the matching tone', async () => {
    render(
      <>
        <ShareMark item={libraryItem({ path: path('a') })} />
        <ShareMark item={libraryItem({ path: path('b') })} />
        <ShareMark item={libraryItem({ path: path('c') })} />
        <ShareMark item={libraryItem({ path: path('none') })} />
      </>,
    );
    const shared = await screen.findByText('Shared');
    expect(shared.getAttribute('data-tone')).toBeNull();
    expect(screen.getByText('Approved').getAttribute('data-tone')).toBe('ok');
    // Changes asked is not an error: the amber attention tone, never the red one.
    expect(screen.getByText('Changes asked').getAttribute('data-tone')).toBe('warn');
    // One request for the client, however many rows.
    expect(api.shareForScope).toHaveBeenCalledTimes(1);
    expect(api.shareForScope).toHaveBeenCalledWith('client:acme');
  });

  it('shows nothing, and asks no more clients, when sharing is not available', async () => {
    api.shareForScope.mockResolvedValue({ toolbox: 'not-connected', marks: [] });
    const { container } = render(
      <>
        <ShareMark item={libraryItem({ path: path('a') })} />
        <ShareMark item={libraryItem({ path: 'clients/other/x.pdf' })} />
      </>,
    );
    await waitFor(() => expect(api.shareForScope).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe('');
    expect(api.shareForScope).toHaveBeenCalledTimes(1);
  });

  it('a failed read leaves rows quiet', async () => {
    api.shareForScope.mockRejectedValue(new Error('down'));
    const { container } = render(<ShareMark item={libraryItem({ path: path('a') })} />);
    await waitFor(() => expect(api.shareForScope).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('only a client area has a scope, and only web pages and PDFs could be shared', () => {
    expect(scopeOfPath('clients/acme/a.pdf')).toBe('client:acme');
    expect(scopeOfPath('personal/a.pdf')).toBeNull();
    expect(couldShare(libraryItem())).toBe(true);
    expect(couldShare(libraryItem({ ext: 'docx' }))).toBe(false);
    expect(couldShare(libraryItem({ path: 'personal/a.pdf' }))).toBe(false);
  });
});
