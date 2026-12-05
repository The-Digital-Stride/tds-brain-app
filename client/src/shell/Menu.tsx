import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { IconName } from './contract.ts';
import { Icon } from './Icon.tsx';

/** One row of a Menu. `separator` draws a hairline above the row (Delete sits last, set apart). */
export interface MenuItem {
  label: string;
  onSelect: () => void;
  icon?: IconName;
  separator?: boolean;
  disabled?: boolean;
}

interface MenuProps {
  /** The trigger's accessible name, e.g. "More actions". */
  label: string;
  items: MenuItem[];
  /** What the trigger shows: an icon (an icon button) or text and a chevron (a small button). */
  icon?: IconName;
  /** The trigger's visible content when it is not a bare icon button. */
  children?: ReactNode;
  /** The trigger's classes. Defaults to "icon-btn"; a text trigger passes the button classes it wants. */
  className?: string;
  /** Which edge the pop-up lines up with. */
  align?: 'start' | 'end';
  /** Which way it opens: "top" for a button at the foot of a panel, so the menu never falls off screen. */
  side?: 'top' | 'bottom';
  /** The caller's own ref on the trigger, e.g. to put focus back on it after a form closes. */
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
  /** Extra attributes on the trigger (data-size, data-variant, an id). */
  triggerProps?: Record<string, string | undefined>;
}

/**
 * A button that opens a short list of actions (`role="menu"`): the task panel's More, a chat tag's choices.
 * Esc or a click outside closes it and puts focus back on the button; arrow keys, Home and End move between rows;
 * Tab closes it. Choosing a row closes it first, then runs the action (which may move focus itself).
 */
export function Menu({
  label,
  items,
  icon,
  children,
  className,
  align = 'end',
  side = 'bottom',
  triggerRef,
  triggerProps,
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>('.menu-row:not([aria-disabled="true"])')?.focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const setTrigger = (el: HTMLButtonElement | null) => {
    trigger.current = el;
    if (triggerRef) (triggerRef as React.MutableRefObject<HTMLButtonElement | null>).current = el;
  };
  const keys = (e: React.KeyboardEvent) => {
    // Single-key shortcuts (E, P, N…) belong to the page, not to an open menu.
    e.stopPropagation();
    const rows = [
      ...(pop.current?.querySelectorAll<HTMLElement>('.menu-row:not([aria-disabled="true"])') ?? []),
    ];
    const i = rows.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      rows[(n + rows.length) % rows.length]?.focus();
    };
    if (e.key === 'Escape') {
      // Closes the menu only, not the panel or drawer around it.
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(rows.length - 1);
    else if (e.key === 'Tab') setOpen(false);
  };

  const choose = (item: MenuItem) => {
    if (item.disabled) return;
    setOpen(false);
    trigger.current?.focus();
    item.onSelect();
  };

  return (
    <span className="menu-wrap">
      <button
        ref={setTrigger}
        {...triggerProps}
        type="button"
        className={className ?? 'icon-btn'}
        aria-label={children ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-tip={children ? undefined : label}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {icon ? <Icon name={icon} size={children ? 16 : 18} /> : null}
        {children}
      </button>
      {open ? (
        <div
          ref={pop}
          id={id}
          className="popover menu-pop"
          data-align={align}
          data-side={side}
          role="menu"
          aria-label={label}
          onKeyDown={keys}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              className="menu-row menu-item"
              role="menuitem"
              data-separator={item.separator ? 'true' : undefined}
              aria-disabled={item.disabled ? 'true' : undefined}
              tabIndex={-1}
              onClick={() => choose(item)}
            >
              {item.icon ? <Icon name={item.icon} size={16} /> : null}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
