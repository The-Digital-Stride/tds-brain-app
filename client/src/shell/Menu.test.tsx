// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Menu } from './Menu.tsx';

afterEach(cleanup);

function setup() {
  const log = vi.fn();
  const del = vi.fn();
  render(
    <Menu
      label="More actions"
      icon="more"
      items={[
        { label: 'Log time', icon: 'clock', onSelect: log },
        { label: 'Delete', icon: 'bin', onSelect: del, separator: true },
      ]}
    />,
  );
  return { log, del, trigger: screen.getByRole('button', { name: 'More actions' }) };
}

describe('Menu', () => {
  it('opens a menu of actions, focuses the first and runs the chosen one', () => {
    const { del, trigger } = setup();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    const items = screen.getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Log time', 'Delete']);
    expect(document.activeElement).toBe(items[0]);
    fireEvent.click(items[1] as HTMLElement);
    expect(del).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('moves with the arrow keys, and Esc closes it and returns focus to the button', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu', { name: 'More actions' });
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Delete');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Log time');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('opens upwards when asked, and keeps single keys from reaching the page', () => {
    const outer = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: a test listener standing in for the page's key handler.
      <div onKeyDown={outer}>
        <Menu label="Row" icon="more" side="top" items={[{ label: 'One', onSelect: () => {} }]} />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Row' }));
    const menu = screen.getByRole('menu', { name: 'Row' });
    expect(menu.getAttribute('data-side')).toBe('top');
    fireEvent.keyDown(menu, { key: 'e' });
    expect(outer).not.toHaveBeenCalled();
  });

  it('closes on a click outside', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
