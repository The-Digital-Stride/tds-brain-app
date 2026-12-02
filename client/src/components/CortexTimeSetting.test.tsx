// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CortexTimeStatus } from '../../../shared/cortex-time-contract.ts';

const api = vi.hoisted(() => ({ cortexTimeStatus: vi.fn(), cortexTimeInstall: vi.fn() }));
vi.mock('../api.ts', () => ({ api }));
const { CortexTimeSetting, CORTEX_TIME_POLL_MS } = await import('./CortexTimeSetting.tsx');

const st = (over: Partial<CortexTimeStatus> = {}): CortexTimeStatus => ({
  installed: false,
  version: null,
  available: '1.0.0',
  outOfDate: false,
  building: false,
  lastError: null,
  lastFailure: null,
  loginItem: 'off',
  installedAt: null,
  supported: true,
  ...over,
});

beforeEach(() => {
  api.cortexTimeStatus.mockReset();
  api.cortexTimeInstall.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Cortex Time setting', () => {
  it('offers Install and the password note before the first install', async () => {
    api.cortexTimeStatus.mockResolvedValue(st());
    render(<CortexTimeSetting />);
    await screen.findByRole('button', { name: 'Install Cortex Time' });
    expect(
      screen.getByText(
        /macOS asks for your Mac password once\. This is macOS's own window, and Cortex never sees your password\. Choose Always Allow\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/A timer in your menu bar/)).toBeTruthy();
  });

  it('shows the installed state with Reinstall', async () => {
    api.cortexTimeStatus.mockResolvedValue(st({ installed: true, version: '1.0.0', loginItem: 'on' }));
    render(<CortexTimeSetting />);
    await screen.findByRole('button', { name: 'Reinstall Cortex Time' });
    expect(screen.getByText(/Installed, version 1\.0\.0/)).toBeTruthy();
    expect(screen.queryByText(/An update is ready/)).toBeNull();
  });

  it('says when an update is ready', async () => {
    api.cortexTimeStatus.mockResolvedValue(
      st({ installed: true, version: '1.0.0', available: '1.1.0', outOfDate: true, loginItem: 'on' }),
    );
    render(<CortexTimeSetting />);
    await screen.findByText('An update is ready. It installs when Cortex next restarts.');
  });

  it('shows the building state', async () => {
    api.cortexTimeStatus.mockResolvedValue(st({ building: true }));
    render(<CortexTimeSetting />);
    await screen.findByText('Building Cortex Time. This can take a few minutes.');
  });

  it('shows the plain sentence for each failure', async () => {
    api.cortexTimeStatus.mockResolvedValue(st({ lastFailure: 'signing-cancelled', lastError: 'x' }));
    render(<CortexTimeSetting />);
    await screen.findByText(/The keychain request was cancelled\. Press Try again/);
    expect(screen.getByRole('button', { name: 'Try again: install Cortex Time' })).toBeTruthy();
    cleanup();
    api.cortexTimeStatus.mockResolvedValue(st({ lastFailure: 'no-tools', lastError: 'x' }));
    render(<CortexTimeSetting />);
    await screen.findByText(/Apple's command line tools are needed/);
    cleanup();
    api.cortexTimeStatus.mockResolvedValue(
      st({ lastFailure: 'build-failed', lastError: 'The build failed.' }),
    );
    render(<CortexTimeSetting />);
    await screen.findByText('The build failed.');
  });

  it('announces a failure through an alert, at error level', async () => {
    api.cortexTimeStatus.mockResolvedValue(
      st({ lastFailure: 'build-failed', lastError: 'The build failed.' }),
    );
    render(<CortexTimeSetting />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('The build failed.');
    expect(alert.getAttribute('data-level')).toBe('error');
    cleanup();
    api.cortexTimeStatus.mockResolvedValue(
      st({
        lastFailure: 'interrupted',
        lastError: 'The last Cortex Time update was interrupted. Press Try again.',
      }),
    );
    render(<CortexTimeSetting />);
    expect((await screen.findByRole('alert')).getAttribute('data-level')).toBe('warn');
  });

  it('shows an error line, not nothing, when the first read fails for any reason but a 404', async () => {
    api.cortexTimeStatus.mockRejectedValue({ status: 500 });
    render(<CortexTimeSetting />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/can't be loaded right now/);
  });

  it('is hidden off a Mac or on a 404', async () => {
    api.cortexTimeStatus.mockResolvedValue(st({ supported: false }));
    const { container } = render(<CortexTimeSetting />);
    await waitFor(() => expect(api.cortexTimeStatus).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    cleanup();
    api.cortexTimeStatus.mockRejectedValue({ status: 404 });
    const second = render(<CortexTimeSetting />);
    await waitFor(() => expect(api.cortexTimeStatus).toHaveBeenCalledTimes(2));
    expect(second.container.textContent).toBe('');
  });

  it('sends one install on a double click', async () => {
    api.cortexTimeStatus.mockResolvedValue(st());
    let release: (v: unknown) => void = () => {};
    api.cortexTimeInstall.mockReturnValue(new Promise((r) => (release = r)));
    render(<CortexTimeSetting />);
    const button = await screen.findByRole('button', { name: 'Install Cortex Time' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(api.cortexTimeInstall).toHaveBeenCalledTimes(1);
    await act(async () => release({ outcome: 'started', status: st({ building: true }) }));
    await screen.findByText('Building Cortex Time. This can take a few minutes.');
  });

  it('polls every 2 seconds while building, and stops when done and on unmount', async () => {
    vi.useFakeTimers();
    api.cortexTimeStatus.mockResolvedValueOnce(st({ building: true }));
    api.cortexTimeStatus.mockResolvedValue(st({ building: true }));
    const { unmount } = render(<CortexTimeSetting />);
    await act(async () => {});
    expect(api.cortexTimeStatus).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CORTEX_TIME_POLL_MS);
    });
    expect(api.cortexTimeStatus).toHaveBeenCalledTimes(2);
    api.cortexTimeStatus.mockResolvedValue(st({ installed: true, version: '1.0.0', loginItem: 'on' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CORTEX_TIME_POLL_MS);
    });
    expect(api.cortexTimeStatus).toHaveBeenCalledTimes(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CORTEX_TIME_POLL_MS * 3);
    });
    expect(api.cortexTimeStatus).toHaveBeenCalledTimes(3);
    cleanup();
    unmount();
  });

  it('stops polling on unmount while building', async () => {
    vi.useFakeTimers();
    api.cortexTimeStatus.mockResolvedValue(st({ building: true }));
    const { unmount } = render(<CortexTimeSetting />);
    await act(async () => {});
    unmount();
    await vi.advanceTimersByTimeAsync(CORTEX_TIME_POLL_MS * 5);
    expect(api.cortexTimeStatus).toHaveBeenCalledTimes(1);
  });
});
