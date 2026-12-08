// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CortexShareForFile } from '../../../../shared/share-contract.ts';
import { doc, forFile, libraryItem, link } from './testing.ts';

const api = vi.hoisted(() => ({
  shareForFile: vi.fn(),
  shareForScope: vi.fn(),
  shareSend: vi.fn(),
  shareAddRecipients: vi.fn(),
  shareLinkUrl: vi.fn(),
}));
const openSettings = vi.hoisted(() => vi.fn());
const myDay = vi.hoisted(() => ({ connect: vi.fn(), get: () => ({ connectUrl: null as string | null }) }));
vi.mock('../../api.ts', () => ({ api }));
vi.mock('../../store.tsx', () => ({ useStore: () => ({ openSettings }) }));
vi.mock('../my-day/store.ts', () => ({ myDay }));

const { ShareSheet } = await import('./ShareSheet.tsx');
const { shareStore } = await import('./store.ts');

const item = libraryItem();
let uuid = 0;

async function open(state: CortexShareForFile, mode: 'new' | 'add' = 'new', documentId?: string) {
  api.shareForFile.mockResolvedValue(state);
  await shareStore.loadFile(item.id);
  const onClose = vi.fn();
  render(<ShareSheet item={item} mode={mode} {...(documentId ? { documentId } : {})} onClose={onClose} />);
  return onClose;
}

const sentAnswer = (): CortexShareForFile =>
  forFile({
    shares: [doc({ links: [link(), link({ id: 'l2', recipient: { email: 'x@other.com', name: null } })] })],
  });

beforeEach(() => {
  uuid = 0;
  vi.stubGlobal('crypto', { randomUUID: () => `uuid-${++uuid}` });
  api.shareForScope.mockResolvedValue({ toolbox: 'ready', marks: [] });
});
afterEach(() => {
  cleanup();
  shareStore.reset();
  vi.unstubAllGlobals();
  for (const fn of Object.values(api)) fn.mockReset();
  openSettings.mockReset();
  myDay.connect.mockReset();
});

describe('ShareSheet: the states of Toolbox', () => {
  it('no address: says so and opens Settings', async () => {
    const onClose = await open(forFile({ toolbox: 'no-address' }));
    expect(screen.getByText('Add the Toolbox address in Settings first.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(onClose).toHaveBeenCalled();
    expect(openSettings).toHaveBeenCalledWith('general', 'toolbox-address');
  });

  it('not connected: offers Connect to Toolbox, then Check again', async () => {
    myDay.connect.mockResolvedValue(true);
    await open(forFile({ toolbox: 'not-connected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Toolbox' }));
    expect(await screen.findByText(/Finish connecting/)).toBeTruthy();
    api.shareForFile.mockResolvedValue(forFile());
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByRole('button', { name: 'Send' })).toBeTruthy();
  });

  it('a connection that could not start says so', async () => {
    myDay.connect.mockResolvedValue(false);
    await open(forFile({ toolbox: 'not-connected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Toolbox' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Couldn't start the connection/);
  });

  it('an old connection: Connect again to share', async () => {
    myDay.connect.mockResolvedValue(true);
    await open(forFile({ toolbox: 'reconnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Connect again to share' }));
    await waitFor(() => expect(myDay.connect).toHaveBeenCalled());
  });

  it('sharing switched off in Toolbox', async () => {
    await open(forFile({ toolbox: 'off' }));
    expect(screen.getByText("Sharing isn't switched on in Toolbox yet.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('unreachable: says so and Try again reads it again', async () => {
    await open(forFile({ toolbox: 'unreachable' }));
    expect(screen.getByText(/couldn't reach Toolbox/)).toBeTruthy();
    api.shareForFile.mockClear();
    api.shareForFile.mockResolvedValue(forFile());
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(api.shareForFile).toHaveBeenCalledWith(item.id));
  });
});

describe('ShareSheet: focus', () => {
  it('the not-ready screens have a heading that takes focus', async () => {
    await open(forFile({ toolbox: 'off' }));
    const h = screen.getByRole('heading', { name: 'Share with client' });
    expect(document.activeElement).toBe(h);
  });

  it('the loading state has a heading that takes focus', () => {
    api.shareForFile.mockReturnValue(new Promise(() => {}));
    render(<ShareSheet item={item} mode="new" onClose={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Share with client' }));
  });

  it('after Send, focus moves to the Sent heading', async () => {
    api.shareSend.mockResolvedValue(sentAnswer());
    await open(forFile());
    fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const h = await screen.findByRole('heading', { name: 'Sent' });
    await waitFor(() => expect(document.activeElement).toBe(h));
  });
});

describe('ShareSheet: people who already have the link', () => {
  const shared = () => forFile({ shares: [doc()] });

  it('add mode shows them ticked and disabled, with a hint', async () => {
    await open(shared(), 'add', 'd1');
    const sam = screen.getByRole('checkbox', { name: /Sam Jones/ }) as HTMLInputElement;
    expect(sam.checked).toBe(true);
    expect(sam.disabled).toBe(true);
    expect(screen.getAllByText('Already has the link')).toHaveLength(1);
    expect((screen.getByRole('checkbox', { name: /Pat Lee/ }) as HTMLInputElement).disabled).toBe(false);
  });

  it('never sends to them again', async () => {
    api.shareAddRecipients.mockResolvedValue(sentAnswer());
    await open(shared(), 'add', 'd1');
    fireEvent.click(screen.getByRole('checkbox', { name: /Pat Lee/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.shareAddRecipients).toHaveBeenCalled());
    expect(api.shareAddRecipients.mock.calls[0]?.[0].recipients).toEqual([
      { email: 'pat@acme.com', name: 'Pat Lee' },
    ]);
  });

  it('typing their address does not add them', async () => {
    await open(shared(), 'add', 'd1');
    fireEvent.change(screen.getByLabelText('Add another address'), { target: { value: 'SAM@acme.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add address' }));
    expect(screen.getByRole('alert').textContent).toBe('Already has the link');
    expect(screen.queryByText(/Sends a link/)).toBeNull();
  });

  it('the new-share form does not mark anyone', async () => {
    await open(shared(), 'new');
    expect(screen.queryByText('Already has the link')).toBeNull();
  });
});

describe('ShareSheet: the form', () => {
  it('lists the contacts main first, none ticked, and shows no summary until someone is chosen', async () => {
    await open(forFile());
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([false, false, true]);
    const names = screen.getAllByRole('checkbox').map((b) => b.closest('label')?.textContent ?? '');
    expect(names[0]).toMatch(/Sam Jones/);
    expect(names[0]).toMatch(/Main contact/);
    expect(screen.queryByText(/Sends a link/)).toBeNull();
  });

  it('shows the plain summary line as people are ticked', async () => {
    await open(forFile());
    fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
    expect(
      screen.getByText(
        /^Sends a link to view Google Ads audit to Sam Jones\. Anyone with the link can view it\.$/,
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Pat Lee/ }));
    expect(screen.getByText(/to Sam Jones and 1 other\./)).toBeTruthy();
  });

  it('an address that is not a contact needs the "right person" tick before Send', async () => {
    api.shareSend.mockResolvedValue(sentAnswer());
    await open(forFile());
    fireEvent.change(screen.getByLabelText('Add another address'), { target: { value: 'x@other.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add address' }));
    expect(screen.getByRole('checkbox', { name: 'This is the right person at Acme Heating' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Tick the box/);
    expect(api.shareSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'This is the right person at Acme Heating' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.shareSend).toHaveBeenCalledTimes(1));
    expect(api.shareSend.mock.calls[0]?.[0]).toMatchObject({
      item: item.id,
      recipients: [{ email: 'x@other.com' }],
      confirmedOffList: true,
      expiryDays: 90,
      allowResponse: true,
    });
  });

  it('typing a contact address ticks that contact instead of adding an off-list one', async () => {
    await open(forFile());
    fireEvent.change(screen.getByLabelText('Add another address'), { target: { value: 'PAT@acme.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add address' }));
    expect((screen.getByRole('checkbox', { name: /Pat Lee/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText(/right person at/)).toBeNull();
  });

  it('refuses a bad address, an empty choice and a sixth person', async () => {
    await open(forFile());
    fireEvent.change(screen.getByLabelText('Add another address'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add address' }));
    expect(screen.getByText("That doesn't look like an email address.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Add another address'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findAllByRole('alert')).map((a) => a.textContent).join(' ')).toMatch(
      /at least one person/,
    );
    for (const n of [1, 2, 3, 4]) {
      fireEvent.change(screen.getByLabelText('Add another address'), { target: { value: `p${n}@x.com` } });
      fireEvent.click(screen.getByRole('button', { name: 'Add address' }));
    }
    fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
    // Four typed and one ticked is five: a sixth typed address is refused.
    fireEvent.change(screen.getByLabelText('Add another address'), { target: { value: 'p5@x.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add address' }));
    expect(screen.getByText('You can send to 5 people at a time.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Add another address'), { target: { value: '' } });
    // Ticking a sixth contact is caught on Send.
    fireEvent.click(screen.getByRole('checkbox', { name: /Pat Lee/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'This is the right person at Acme Heating' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findAllByRole('alert')).map((a) => a.textContent).join(' ')).toMatch(
      /5 people at a time/,
    );
    expect(api.shareSend).not.toHaveBeenCalled();
  });

  it('counts the message near its limit', async () => {
    await open(forFile());
    const box = screen.getByLabelText('Message (optional)');
    fireEvent.change(box, { target: { value: 'a'.repeat(799) } });
    expect(screen.queryByText(/of 1,000 characters/)).toBeNull();
    fireEvent.change(box, { target: { value: 'a'.repeat(900) } });
    expect(screen.getByText(/900 of 1,000 characters/)).toBeTruthy();
  });

  it('keeps the same requestId for a retry of the same press, and makes a new one when the content changes', async () => {
    api.shareSend.mockRejectedValueOnce(new Error('Toolbox was slow.')).mockResolvedValue(sentAnswer());
    await open(forFile());
    fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Toolbox was slow.');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.shareSend).toHaveBeenCalledTimes(2));
    expect(api.shareSend.mock.calls[1]?.[0].requestId).toBe(api.shareSend.mock.calls[0]?.[0].requestId);
    expect(api.shareSend.mock.calls[0]?.[0].requestId).toBe('uuid-1');
  });

  it('a changed form is a new press with a new requestId', async () => {
    api.shareSend.mockRejectedValueOnce(new Error('Nope.')).mockRejectedValue(new Error('Nope.'));
    await open(forFile());
    fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('checkbox', { name: /Pat Lee/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.shareSend).toHaveBeenCalledTimes(2));
    expect(api.shareSend.mock.calls[1]?.[0].requestId).not.toBe(api.shareSend.mock.calls[0]?.[0].requestId);
  });

  it('while sending: a ring and a status line show, the fields are locked, and focus stays on the button', async () => {
    let finish: (answer: CortexShareForFile) => void = () => {};
    api.shareSend.mockReturnValue(new Promise<CortexShareForFile>((resolve) => (finish = resolve)));
    await open(forFile());
    const fields = document.querySelector('.share-fields') as HTMLElement;
    expect(fields.hasAttribute('inert')).toBe(false);
    expect(screen.queryByText('Preparing the file and emailing the link.')).toBeNull();
    const tick = screen.getByRole('checkbox', { name: /Sam Jones/ });
    fireEvent.click(tick);
    tick.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const sending = await screen.findByRole('button', { name: 'Sending' });
    expect(sending.getAttribute('aria-disabled')).toBe('true');
    expect(sending.querySelector('.spinner')).toBeTruthy();
    expect(document.activeElement).toBe(sending);
    expect(
      screen.getByText('Preparing the file and emailing the link.').closest('[role="status"]'),
    ).toBeTruthy();
    expect(fields.hasAttribute('inert')).toBe(true);
    expect(screen.getByRole('button', { name: 'Cancel' }).getAttribute('aria-disabled')).toBe('true');
    await act(async () => finish(sentAnswer()));
    expect(await screen.findByRole('heading', { name: 'Sent' })).toBeTruthy();
    expect(screen.queryByText('Preparing the file and emailing the link.')).toBeNull();
  });

  it('a send that fails unlocks the fields and takes the status line away', async () => {
    api.shareSend.mockRejectedValue(new Error('Toolbox said no.'));
    await open(forFile());
    fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Toolbox said no.')).toBeTruthy();
    expect((document.querySelector('.share-fields') as HTMLElement).hasAttribute('inert')).toBe(false);
    expect(screen.queryByText('Preparing the file and emailing the link.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' }).querySelector('.spinner')).toBeNull();
  });

  it('adding someone says only that it is emailing the link', async () => {
    api.shareAddRecipients.mockReturnValue(new Promise(() => {}));
    await open(
      forFile({
        shares: [
          doc({ links: [link({ id: 'l9', recipient: { email: 'old@acme.com', name: 'Old Hand' } })] }),
        ],
      }),
      'add',
      'd1',
    );
    fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Emailing the link.')).toBeTruthy();
  });

  it('after sending: Sent, each person with their email state, and Copy link asks only when pressed', async () => {
    api.shareSend.mockResolvedValue(
      forFile({
        shares: [
          doc({
            links: [
              link(),
              link({ id: 'l2', recipient: { email: 'pat@acme.com', name: 'Pat Lee' }, emailState: 'failed' }),
            ],
          }),
        ],
      }),
    );
    api.shareLinkUrl.mockResolvedValue({ url: 'https://toolbox.example/d/secret' });
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const onClose = await open(forFile());
    fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Pat Lee/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('heading', { name: 'Sent' })).toBeTruthy();
    expect(screen.getByText('Email sent')).toBeTruthy();
    // Only the notice says it, not the person's line as well.
    expect(screen.getAllByText(/didn't send/)).toHaveLength(1);
    expect(api.shareLinkUrl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Copy link: Sam Jones/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://toolbox.example/d/secret'));
    expect(api.shareLinkUrl).toHaveBeenCalledWith({ linkId: 'l1' });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('add mode sends to the existing document with no expiry or answer choice', async () => {
    api.shareAddRecipients.mockResolvedValue(sentAnswer());
    await open(forFile({ shares: [doc()] }), 'add', 'd1');
    expect(screen.queryByLabelText('Link works for')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Pat Lee/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.shareAddRecipients).toHaveBeenCalled());
    expect(api.shareAddRecipients.mock.calls[0]?.[0]).toMatchObject({
      documentId: 'd1',
      confirmedOffList: false,
    });
  });

  describe('Title the client sees', () => {
    it('is prefilled with the display name, first in the form, and sent as it stands', async () => {
      api.shareSend.mockResolvedValue(sentAnswer());
      await open(forFile());
      const box = screen.getByLabelText('Title the client sees') as HTMLInputElement;
      expect(box.value).toBe(item.title);
      expect(box.maxLength).toBe(160);
      expect(
        screen.getByText('Shown in the email subject and at the top of the page they open.'),
      ).toBeTruthy();
      const form = screen.getByRole('form');
      expect(form.querySelector('input')).toBe(box);
      fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(api.shareSend).toHaveBeenCalled());
      expect(api.shareSend.mock.calls[0]?.[0].title).toBe(item.title);
    });

    it('an edited title is sent, trimmed, and used in the summary', async () => {
      api.shareSend.mockResolvedValue(sentAnswer());
      await open(forFile());
      fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
      fireEvent.change(screen.getByLabelText('Title the client sees'), {
        target: { value: '  Your December proposal ' },
      });
      expect(screen.getByText(/Sends a link to view Your December proposal to/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(api.shareSend).toHaveBeenCalled());
      expect(api.shareSend.mock.calls[0]?.[0].title).toBe('Your December proposal');
    });

    it('a pasted title with tabs or runs of spaces is tidied, not refused', async () => {
      api.shareSend.mockResolvedValue(sentAnswer());
      await open(forFile());
      fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
      fireEvent.change(screen.getByLabelText('Title the client sees'), {
        target: { value: 'December\tproposal\t\tfor   Acme' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(api.shareSend).toHaveBeenCalled());
      expect(api.shareSend.mock.calls[0]?.[0].title).toBe('December proposal for Acme');
    });

    it('an empty title is refused with the focus on the field, and nothing is sent', async () => {
      await open(forFile());
      fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
      const box = screen.getByLabelText('Title the client sees');
      fireEvent.change(box, { target: { value: '   ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      const alert = await screen.findByText('Give the document a title.');
      expect(api.shareSend).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(box);
      expect(box.getAttribute('aria-invalid')).toBe('true');
      expect(box.getAttribute('aria-describedby')).toContain(alert.id);
      fireEvent.change(box, { target: { value: 'Proposal' } });
      expect(screen.queryByText('Give the document a title.')).toBeNull();
    });

    it('changing it counts as a change when cancelling', async () => {
      await open(forFile());
      fireEvent.change(screen.getByLabelText('Title the client sees'), { target: { value: 'Another' } });
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByText('Discard your changes?')).toBeTruthy();
    });

    it('add mode has no title field', async () => {
      await open(forFile({ shares: [doc()] }), 'add', 'd1');
      expect(screen.queryByLabelText('Title the client sees')).toBeNull();
    });
  });

  it('Cancel with nothing typed closes; with something typed asks first', async () => {
    const onClose = await open(forFile());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('checkbox', { name: /Sam Jones/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Discard your changes?')).toBeTruthy();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
