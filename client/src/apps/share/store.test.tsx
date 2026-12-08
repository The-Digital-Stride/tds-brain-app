// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { libraryItem } from './testing.ts';

vi.mock('../../api.ts', () => ({ api: { shareForFile: vi.fn(async () => new Promise(() => {})) } }));
const { shareStore, useShareHost } = await import('./store.ts');

const item = libraryItem();
function Host() {
  const share = useShareHost(item, 'panel');
  return share.sheet ? (
    <p>sheet</p>
  ) : (
    <div>
      <button type="button" ref={share.button} data-share-opener="share">
        Share
      </button>
      <button type="button" data-share-opener="add:d1">
        Add
      </button>
    </div>
  );
}

function ViewerHost() {
  const share = useShareHost(item, 'viewer');
  return (
    <button type="button" ref={share.button} data-share-opener="add:d1">
      Viewer add
    </button>
  );
}

function PanelHost({ shared }: { shared: 'button' | 'section' }) {
  const share = useShareHost(item, 'panel');
  if (share.sheet) return <p>sheet</p>;
  return shared === 'button' ? (
    <section className="share-section" tabIndex={-1} aria-label="Shared with client">
      <button type="button" data-share-opener="add:d9">
        Add someone
      </button>
    </section>
  ) : (
    <section className="share-section" tabIndex={-1} aria-label="Shared with client" />
  );
}

afterEach(() => {
  cleanup();
  shareStore.reset();
});

describe('useShareHost', () => {
  it('on close, focus goes back to the button that opened the sheet, not always Share', async () => {
    render(<Host />);
    act(() => shareStore.openSheet('panel', item.id, 'add', 'd1'));
    expect(screen.getByText('sheet')).toBeTruthy();
    act(() => shareStore.closeSheet());
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add' })));
  });

  it("with the same opener in two places, this host's own button wins over one earlier on the page", async () => {
    // The viewer's header button and the panel's Add someone (behind the open viewer) name the same share.
    render(
      <>
        <div inert>
          <button type="button" data-share-opener="add:d1">
            Panel add
          </button>
        </div>
        <ViewerHost />
      </>,
    );
    act(() => shareStore.openSheet('viewer', item.id, 'add', 'd1'));
    act(() => shareStore.closeSheet());
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Viewer add' })),
    );
  });

  it('after a first share the Share button is gone: focus lands on the section’s Add someone, or the section', async () => {
    // The panel stops drawing Share with client once the file has a live share.
    const first = render(<PanelHost shared="button" />);
    act(() => shareStore.openSheet('panel', item.id, 'new'));
    act(() => shareStore.closeSheet());
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add someone' })),
    );
    first.unmount();
    render(<PanelHost shared="section" />);
    act(() => shareStore.openSheet('panel', item.id, 'new'));
    act(() => shareStore.closeSheet());
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Shared with client')));
  });

  it('falls back to the Share button when the opener is gone', async () => {
    render(<Host />);
    act(() => shareStore.openSheet('panel', item.id, 'add', 'missing'));
    act(() => shareStore.closeSheet());
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Share' })),
    );
  });
});
