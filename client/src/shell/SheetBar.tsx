import type { SheetBarProps } from './contract.ts';
import { Icon } from './Icon.tsx';
import { PanelToggle } from './PanelToggle.tsx';
import { useShell } from './ShellProvider.tsx';
import { WorkingOnChip } from './WorkingOnChip.tsx';

const onMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * The bar across the top of every sheet: the page's one `h1`, an optional lead-in ("Chats / …", a button when
 * `onCrumb` is given), whatever the sheet adds on the right, then the global group: Working on's chip, the button
 * that opens the palette, and last (top right, always) the right panel's toggle, or an empty slot of the same size.
 */
export function SheetBar({ title, crumb, onCrumb, titleEnd, titleHidden, panel, children }: SheetBarProps) {
  const { state, dispatch } = useShell();
  return (
    <div className="sheet-bar">
      <div className="crumb">
        {crumb ? (
          <>
            {onCrumb ? (
              <button type="button" className="crumb-lead" onClick={onCrumb}>
                {crumb}
              </button>
            ) : (
              <span className="crumb-lead">{crumb}</span>
            )}
            <span className="crumb-sep" aria-hidden="true">
              /
            </span>
          </>
        ) : null}
        {/* The full title on hover: it truncates when the docks are open. */}
        <h1 title={titleHidden ? `${title}${titleHidden}` : title}>
          {title}
          {titleHidden ? <span className="visually-hidden">{titleHidden}</span> : null}
        </h1>
        {titleEnd}
      </div>
      {children}
      {/* The global group: Working on, Search, then the panel toggle (or an empty slot of its size), the same on every page. */}
      <div className="bar-global">
        <WorkingOnChip />
        <button
          type="button"
          className="jump"
          aria-label="Search or jump to"
          // "/" works only while single keys are on, so it is only advertised then.
          aria-keyshortcuts={`${onMac ? 'Meta+K' : 'Control+K'}${state.singleKeys ? ' /' : ''}`}
          onClick={() => dispatch({ type: 'set-palette', open: true })}
        >
          <Icon name="search" size={18} />
          <span className="jump-text">Search or jump to</span>
          <kbd>{onMac ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        {panel ? <PanelToggle label={panel} /> : <span className="bar-slot" aria-hidden="true" />}
      </div>
    </div>
  );
}
