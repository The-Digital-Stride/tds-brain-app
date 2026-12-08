// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ shareLinkUrl: vi.fn() }));
vi.mock('../../api.ts', () => ({ api }));
const { CopyLinkButton } = await import('./CopyLink.tsx');

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  api.shareLinkUrl.mockReset();
});

describe('CopyLinkButton', () => {
  it('a failure shows on the button for a few seconds, then it says Copy link again', async () => {
    vi.useFakeTimers();
    api.shareLinkUrl.mockRejectedValue(new Error('no'));
    render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    expect(screen.getByRole('button').textContent).toMatch(/^Couldn't copy/);
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByRole('button').textContent).toMatch(/^Copy link/);
  });

  it('shows a ring and "Copying" while it fetches the link', async () => {
    api.shareLinkUrl.mockReturnValue(new Promise(() => {}));
    render(<CopyLinkButton linkId="l1" who="Sam Jones" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    const button = screen.getByRole('button');
    expect(button.textContent).toMatch(/^Copying/);
    expect(button.querySelector('.spinner[aria-hidden="true"]')).toBeTruthy();
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });
});
