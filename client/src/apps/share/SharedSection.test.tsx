// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CortexShareForFile } from '../../../../shared/share-contract.ts';
import { doc, forFile, libraryItem, link } from './testing.ts';

const api = vi.hoisted(() => ({
  shareForFile: vi.fn(),
  shareForScope: vi.fn(),
  shareUpdate: vi.fn(),
  shareStop: vi.fn(),
  shareLinkOff: vi.fn(),
  shareResend: vi.fn(),
  shareLinkUrl: vi.fn(),
}));
vi.mock('../../api.ts', () => ({ api }));

const { SharedSection } = await import('./SharedSection.tsx');
const { shareStore } = await import('./store.ts');

const item = libraryItem();
const answered = (decision: 'approved' | 'changes', version: number, comment: string | null = null) =>
  link({
    firstOpenedAt: '2026-12-04T09:00:00Z',
    lastOpenedAt: '2026-12-04T09:00:00Z',
    openCount: 1,
    response: { decision, name: 'Sam Jones', comment, version, at: '2026-12-05T10:00:00Z' },
  });

function show(data: CortexShareForFile | null) {
  return render(<SharedSection item={item} data={data} place="panel" />);
}

beforeEach(() => {
  api.shareForScope.mockResolvedValue({ toolbox: 'ready', marks: [] });
});
afterEach(() => {
  cleanup();
  shareStore.reset();
  for (const fn of Object.values(api)) fn.mockReset();
});

describe('SharedSection', () => {
  it('shows nothing for a file that was never shared', () => {
    const { container } = show(forFile());
    expect(container.textContent).toBe('');
  });

  it('not opened yet', () => {
    show(forFile({ shares: [doc()] }));
    expect(screen.getByRole('heading', { name: /Shared with client/ })).toBeTruthy();
    expect(screen.getByText('Sent 3 Dec · Not opened yet')).toBeTruthy();
    expect(screen.getByText('The link stops working on 3 Mar 2027.')).toBeTruthy();
  });

  it('opened', () => {
    show(
      forFile({
        shares: [
          doc({
            links: [link({ firstOpenedAt: '2026-12-04T09:00:00Z', lastOpenedAt: '2026-12-04T09:00:00Z' })],
          }),
        ],
      }),
    );
    expect(screen.getByText('Sent 3 Dec · Opened 4 Dec')).toBeTruthy();
  });

  it('approved on the copy they can see now', () => {
    show(forFile({ shares: [doc({ links: [answered('approved', 2)] })] }));
    expect(screen.getByText('Approved by Sam Jones, 5 Dec')).toBeTruthy();
  });

  it('changes asked, with the comment shown as plain text, never as HTML', () => {
    const hostile = '<img src=x onerror="alert(1)"><script>boom()</script> Please fix page 3';
    const { container } = show(forFile({ shares: [doc({ links: [answered('changes', 2, hostile)] })] }));
    expect(screen.getByText('Asked for changes, 5 Dec')).toBeTruthy();
    expect(container.querySelector('img, script')).toBeNull();
    expect(container.querySelector('.share-comment')?.textContent).toBe(hostile);
  });

  it('an answer on an earlier copy says so', () => {
    show(forFile({ shares: [doc({ version: 3, links: [answered('approved', 2)] })] }));
    expect(screen.getByText('Approved by Sam Jones, 5 Dec, on an earlier copy')).toBeTruthy();
  });

  it('a failed email says so and offers Send again, which sends and reads the answer', async () => {
    api.shareResend.mockResolvedValue(forFile({ shares: [doc()] }));
    show(forFile({ shares: [doc({ links: [link({ emailState: 'failed' })] })] }));
    expect(screen.getByText(/The email didn't send/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Send again: Sam Jones/ }));
    await waitFor(() => expect(api.shareResend).toHaveBeenCalledWith({ item: item.id, linkId: 'l1' }));
    expect(await screen.findByText('Email sent again to Sam Jones.')).toBeTruthy();
  });

  it('Send again shows a ring and "Sending again" until Toolbox answers', async () => {
    let finish: (answer: CortexShareForFile) => void = () => {};
    api.shareResend.mockReturnValue(new Promise<CortexShareForFile>((resolve) => (finish = resolve)));
    show(forFile({ shares: [doc()] }));
    fireEvent.click(screen.getByRole('button', { name: /Send again: Sam Jones/ }));
    const busy = await screen.findByRole('button', { name: /Sending again: Sam Jones/ });
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.querySelector('.spinner[aria-hidden="true"]')).toBeTruthy();
    await act(async () => finish(forFile({ shares: [doc()] })));
    expect(
      screen.getByRole('button', { name: /Send again: Sam Jones/ }).querySelector('.spinner'),
    ).toBeNull();
  });

  it('Stop sharing and Switch off show a ring and an "-ing" label while they work', async () => {
    api.shareStop.mockReturnValue(new Promise(() => {}));
    show(forFile({ shares: [doc()] }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
    const ask = screen.getByRole('group', { name: 'Stop sharing' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Stop sharing' }));
    const stopping = await within(ask).findByRole('button', { name: 'Stopping' });
    expect(stopping.querySelector('.spinner')).toBeTruthy();
    expect(stopping.getAttribute('aria-disabled')).toBe('true');
  });

  it('Update shared copy shows a ring, "Updating" and a status line while it works', async () => {
    api.shareUpdate.mockReturnValue(new Promise(() => {}));
    show(forFile({ changedSinceShared: true, shares: [doc()] }));
    fireEvent.click(screen.getByRole('button', { name: 'Update shared copy' }));
    const updating = await screen.findByRole('button', { name: 'Updating' });
    expect(updating.querySelector('.spinner')).toBeTruthy();
    expect(screen.getByText('Updating the shared copy.').closest('[role="status"]')).toBeTruthy();
  });

  it('a switched-off link says so and has no actions', () => {
    show(forFile({ shares: [doc({ links: [link({ status: 'off' })] })] }));
    expect(screen.getByText('Switched off')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Copy link/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Send again/ })).toBeNull();
  });

  it('Switch off asks first, then switches that one link off', async () => {
    api.shareLinkOff.mockResolvedValue(forFile({ shares: [doc({ links: [link({ status: 'off' })] })] }));
    show(forFile({ shares: [doc()] }));
    fireEvent.click(screen.getByRole('button', { name: /Switch off: Sam Jones/ }));
    expect(api.shareLinkOff).not.toHaveBeenCalled();
    const ask = screen.getByRole('group', { name: 'Switch off this link' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Switch off' }));
    await waitFor(() => expect(api.shareLinkOff).toHaveBeenCalledWith({ item: item.id, linkId: 'l1' }));
  });

  it('Copy link asks for the link only when pressed', async () => {
    api.shareLinkUrl.mockResolvedValue({ url: 'https://toolbox.example/d/s' });
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => {}) } });
    show(forFile({ shares: [doc()] }));
    expect(api.shareLinkUrl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Copy link: Sam Jones/ }));
    await waitFor(() => expect(api.shareLinkUrl).toHaveBeenCalledWith({ linkId: 'l1' }));
    vi.unstubAllGlobals();
  });

  it('a changed file offers Update shared copy with "Tell them" ticked, which can be unticked', async () => {
    api.shareUpdate.mockResolvedValue(forFile({ shares: [doc({ version: 3 })] }));
    show(forFile({ shares: [doc()], changedSinceShared: true }));
    expect(screen.getByText('This file has changed since you shared it.')).toBeTruthy();
    const tick = screen.getByRole('checkbox', { name: 'Tell them it has changed' }) as HTMLInputElement;
    expect(tick.checked).toBe(true);
    fireEvent.click(tick);
    fireEvent.click(screen.getByRole('button', { name: 'Update shared copy' }));
    await waitFor(() =>
      expect(api.shareUpdate).toHaveBeenCalledWith({ item: item.id, documentId: 'd1', notify: false }),
    );
  });

  it('no update offer when the file has not changed', () => {
    show(forFile({ shares: [doc()] }));
    expect(screen.queryByRole('button', { name: 'Update shared copy' })).toBeNull();
  });

  it('Stop sharing asks inside the app, not with a browser confirm', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    api.shareStop.mockResolvedValue(forFile({ shares: [doc({ status: 'stopped' })] }));
    show(forFile({ shares: [doc()] }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
    const ask = screen.getByRole('group', { name: 'Stop sharing' });
    expect(api.shareStop).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole('button', { name: 'Stop sharing' }));
    await waitFor(() => expect(api.shareStop).toHaveBeenCalledWith({ item: item.id, documentId: 'd1' }));
    expect(confirm).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('Add someone opens the sheet in add mode', () => {
    show(forFile({ shares: [doc()] }));
    fireEvent.click(screen.getByRole('button', { name: 'Add someone' }));
    expect(shareStore.get().sheet).toEqual({ key: `panel:${item.id}`, mode: 'add', documentId: 'd1' });
  });

  it('an ended share shows its date and no actions: sharing it again is the panel’s Share with client', () => {
    show(forFile({ shares: [doc({ status: 'expired' })] }));
    expect(screen.getByText('The link stopped working on 3 Mar 2027.')).toBeTruthy();
    for (const name of [
      /Copy link/,
      /Send again/,
      /Switch off/,
      'Add someone',
      'Stop sharing',
      'Share again',
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('Refresh reads the file and the marks again', async () => {
    api.shareForFile.mockResolvedValue(forFile({ shares: [doc()] }));
    show(forFile({ shares: [doc()] }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(api.shareForFile).toHaveBeenCalledWith(item.id));
    expect(await screen.findByText('Refreshed.')).toBeTruthy();
  });
});
