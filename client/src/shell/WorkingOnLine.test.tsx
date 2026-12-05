// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { showAllStore } from '../state/place-fit.ts';
import { ShowAllLine } from './WorkingOnLine.tsx';

afterEach(() => {
  cleanup();
  showAllStore.reset();
});

describe('ShowAllLine', () => {
  it('offers Show all while something is hidden, then Back to the project title', () => {
    render(
      <ShowAllLine place="chats" noun="chats" label="Acme · Site rebuild" title="Site rebuild" anyHidden />,
    );
    expect(screen.getByText('Acme · Site rebuild only')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all chats' }));
    expect(screen.getByText('Showing all chats')).toBeTruthy();
    const back = screen.getByRole('button', { name: 'Back to Acme · Site rebuild' });
    expect(back.textContent).toBe('Back to Site rebuild');
    fireEvent.click(back);
    expect(screen.getByText('Acme · Site rebuild only')).toBeTruthy();
  });

  it('keeps the words but drops the button when nothing is hidden', () => {
    render(<ShowAllLine place="meetings" noun="meetings" label="Acme" anyHidden={false} />);
    expect(screen.getByText('Acme only')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
