// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimeStatus } from '../../../shared/time-contract.ts';
import { myDay } from '../apps/my-day/store.ts';

const api = vi.hoisted(() => ({
  timeStatus: vi.fn(),
  timeAddress: vi.fn(),
  timeDisconnect: vi.fn(),
  timeWorkItems: vi.fn(),
}));
vi.mock('../api.ts', () => ({ api }));
const { ToolboxAddress } = await import('./ToolboxAddress.tsx');

const status = (url: string | null, source: TimeStatus['address']['source']): TimeStatus => ({
  connection: { state: 'no-address' },
  address: { url, source },
  earliest: '2026-09-26',
  today: '2026-11-28',
});

beforeEach(() => {
  api.timeStatus.mockReset();
  api.timeAddress.mockReset();
  api.timeDisconnect.mockReset();
  api.timeWorkItems.mockReset();
  myDay.reset();
});
afterEach(cleanup);

describe('Toolbox address', () => {
  it('shows the saved address and saves a new one', async () => {
    api.timeStatus.mockResolvedValue(status('http://localhost:3000', 'settings'));
    api.timeAddress.mockResolvedValue(status('https://toolbox.example', 'settings'));
    render(<ToolboxAddress />);
    const input = (await screen.findByLabelText('Toolbox address')) as HTMLInputElement;
    expect(input.value).toBe('http://localhost:3000');
    fireEvent.change(input, { target: { value: ' https://toolbox.example ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    await waitFor(() => expect(api.timeAddress).toHaveBeenCalledWith('https://toolbox.example'));
    await screen.findByText('Saved. Connect to Toolbox again from My day.');
  });

  it('clears the address when it is emptied', async () => {
    api.timeStatus.mockResolvedValue(status('http://localhost:3000', 'settings'));
    api.timeAddress.mockResolvedValue(status(null, 'default'));
    render(<ToolboxAddress />);
    fireEvent.change(await screen.findByLabelText('Toolbox address'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    await waitFor(() => expect(api.timeAddress).toHaveBeenCalledWith(null));
  });

  it('shows what the server refuses', async () => {
    api.timeStatus.mockResolvedValue(status(null, 'default'));
    api.timeAddress.mockRejectedValue(new Error('Use an address like https://toolbox.example.com.'));
    render(<ToolboxAddress />);
    fireEvent.change(await screen.findByLabelText('Toolbox address'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    await screen.findByText('Use an address like https://toolbox.example.com.');
  });

  it('is read-only, with no Save, when TDS_TOOLBOX_URL sets it', async () => {
    api.timeStatus.mockResolvedValue(status('http://localhost:3000', 'env'));
    render(<ToolboxAddress />);
    const input = (await screen.findByLabelText('Toolbox address')) as HTMLInputElement;
    expect(input.readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save address' })).toBeNull();
    expect(screen.getByText(/TDS_TOOLBOX_URL/)).toBeTruthy();
  });

  it('shows nothing when this build has no time service', async () => {
    api.timeStatus.mockRejectedValue(
      Object.assign(new Error('There is nothing at that address.'), { status: 404 }),
    );
    const { container } = render(<ToolboxAddress />);
    await waitFor(() => expect(api.timeStatus).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('shows an alert, not nothing, when the status fails for another reason', async () => {
    api.timeStatus.mockRejectedValue(Object.assign(new Error('Server error'), { status: 500 }));
    render(<ToolboxAddress />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/can't be loaded/);
  });

  it('announces a refusal as an alert', async () => {
    api.timeStatus.mockResolvedValue(status(null, 'default'));
    api.timeAddress.mockRejectedValue(new Error('Use an address like https://toolbox.example.com.'));
    render(<ToolboxAddress />);
    fireEvent.change(await screen.findByLabelText('Toolbox address'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Use an address/);
  });

  describe('Toolbox connection', () => {
    const connected = {
      ...status('https://toolbox.example', 'settings'),
      connection: {
        state: 'connected',
        origin: 'https://toolbox.example',
        expiresAt: '2027-01-01T00:00:00Z',
        reconnectSoon: false,
      },
    } as TimeStatus;

    it('points someone without My day to Share with client instead', async () => {
      api.timeStatus.mockResolvedValue(status('https://toolbox.example', 'settings'));
      render(<ToolboxAddress myDay={false} />);
      await screen.findByText('Not connected. To connect, press Share with client on a file in Files.');
      expect(screen.queryByText('Not connected. Connect from My day.')).toBeNull();
    });

    it('says it is not connected, and points to My day, with no Disconnect', async () => {
      api.timeStatus.mockResolvedValue(status('https://toolbox.example', 'settings'));
      render(<ToolboxAddress />);
      await screen.findByText('Not connected. Connect from My day.');
      expect(screen.getByText('Toolbox connection')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    });

    it('disconnects after a confirm, tells My day, and then says not connected', async () => {
      api.timeStatus.mockResolvedValue(connected);
      const after = status('https://toolbox.example', 'settings');
      api.timeDisconnect.mockResolvedValue(after);
      // My day holds work items from Toolbox; disconnecting here clears them, as its own Disconnect always did.
      myDay.setStatus(connected);
      api.timeWorkItems.mockResolvedValue({
        items: [
          { id: 'w1', name: 'Website', kind: 'project', cortexKey: null, clientId: null, parentId: null },
        ],
        stale: false,
        fetchedAt: '2026-11-28T10:00:00Z',
      });
      await myDay.loadWorkItems();
      expect(myDay.get().workItems).toHaveLength(1);
      render(<ToolboxAddress />);
      await screen.findByText('Connected to Toolbox.');
      fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      expect(api.timeDisconnect).not.toHaveBeenCalled();
      const group = screen.getByRole('group', { name: 'Disconnect from Toolbox' });
      fireEvent.click(within(group).getByRole('button', { name: 'Cancel' }));
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Disconnect' })),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      fireEvent.click(
        within(screen.getByRole('group', { name: 'Disconnect from Toolbox' })).getByRole('button', {
          name: 'Disconnect',
        }),
      );
      await screen.findByText('Not connected. Connect from My day.');
      expect(api.timeDisconnect).toHaveBeenCalledTimes(1);
      expect(myDay.get().status).toEqual(after);
      expect(myDay.get().workItems).toEqual([]);
      expect(myDay.get().workItemsFetchedAt).toBeNull();
      expect(myDay.get().connectUrl).toBeNull();
    });

    it('says so when disconnecting fails, and stays connected', async () => {
      api.timeStatus.mockResolvedValue(connected);
      api.timeDisconnect.mockRejectedValue(new Error('Toolbox did not answer.'));
      render(<ToolboxAddress />);
      await screen.findByText('Connected to Toolbox.');
      fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
      fireEvent.click(
        within(screen.getByRole('group', { name: 'Disconnect from Toolbox' })).getByRole('button', {
          name: 'Disconnect',
        }),
      );
      expect((await screen.findByRole('alert')).textContent).toMatch(/did not answer/);
      expect(screen.getByText('Connected to Toolbox.')).toBeTruthy();
    });
  });
});
