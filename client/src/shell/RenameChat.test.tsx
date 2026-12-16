// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ renameChat: vi.fn(async () => {}) }));
vi.mock('../store.tsx', () => ({ useStore: () => store }));
const { RenameButton, RenameForm, startingName, useRenaming } = await import('./RenameChat.tsx');

function Row({ title }: { title: string }) {
  const { renaming, pencil, start, done } = useRenaming();
  return renaming ? (
    <RenameForm id="c1" title={title} onDone={done} />
  ) : (
    <RenameButton title={title} pencil={pencil} onPress={start} />
  );
}
function Sheet({ chat }: { chat: string }) {
  const { renaming, pencil, start, done } = useRenaming(chat);
  return (
    <>
      <RenameButton title={chat} pencil={pencil} onPress={start} />
      {renaming ? <RenameForm key={chat} id={chat} title={chat} onDone={done} /> : null}
    </>
  );
}
const open = (title = 'Old name') => {
  render(<Row title={title} />);
  fireEvent.click(screen.getByRole('button', { name: `Rename chat: ${title}` }));
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Chat name' });
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('renaming a chat', () => {
  it('starts on the old name, selected, and saves the tidied new one, with focus back on the pencil', () => {
    const box = open();
    expect(document.activeElement).toBe(box);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, 8]);
    fireEvent.change(box, { target: { value: '  Acme   audit ' } });
    fireEvent.submit(box);
    expect(store.renameChat).toHaveBeenCalledExactlyOnceWith('c1', 'Acme audit');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Rename chat: Old name');
  });

  it('Esc leaves the name alone and is not passed on to the shell', () => {
    const box = open();
    fireEvent.change(box, { target: { value: 'Other' } });
    // fireEvent answers false when the key was handled (preventDefault).
    expect(fireEvent.keyDown(box, { key: 'Escape' })).toBe(false);
    expect(store.renameChat).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('an unchanged name closes without saving; an empty one stays open', () => {
    const box = open();
    fireEvent.change(box, { target: { value: '  ' } });
    fireEvent.submit(box);
    expect(screen.getByRole('button', { name: 'Save' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.change(box, { target: { value: 'Old name ' } });
    fireEvent.submit(box);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(store.renameChat).not.toHaveBeenCalled();
  });

  it('moving to another chat ends the rename, and the pencil there works at once', () => {
    const view = render(<Sheet chat="A" />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename chat: A' }));
    view.rerender(<Sheet chat="B" />);
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rename chat: B' }));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('B');
    view.rerender(<Sheet chat="A" />);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('drops the … of a title the app cut short, and nothing else', () => {
    expect(startingName(`${'a'.repeat(60)}…`)).toBe('a'.repeat(60));
    expect(startingName('Wait…')).toBe('Wait…');
  });
});
