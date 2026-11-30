import { useEffect, useRef, useState } from 'react';
import type { TimeStatus } from '../../../../shared/time-contract.ts';
import { Confirm } from '../../shell/Confirm.tsx';
import { myDay } from './store.ts';
import { CONNECTED_WORDS } from './words.ts';

/**
 * Where the day stands with Toolbox (plan 2026-11-28-time-my-day, decision 12). Connected: one quiet line with
 * Disconnect. Anything else (not connected, lost, waiting, no address, running out soon) is already said by the
 * connection strip above the page, so it is not repeated here. The day is always shown beside it.
 */
export function ConnectPanel({ status }: { status: TimeStatus }) {
  const [asking, setAsking] = useState(false);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const putBack = useRef(false);
  const c = status.connection;

  // Cancelling the Disconnect question puts focus back on the button that asked it.
  useEffect(() => {
    if (!asking && putBack.current) {
      putBack.current = false;
      disconnectButton.current?.focus();
    }
  }, [asking]);

  if (c.state === 'connected') {
    return (
      <div className="myday-connected">
        <p className="myday-note">{CONNECTED_WORDS}</p>
        {asking ? (
          <Confirm
            label="Disconnect from Toolbox"
            text="Disconnect from Toolbox? Your days stay on this Mac."
            action="Disconnect"
            variant="danger"
            busy={false}
            onConfirm={() => {
              setAsking(false);
              void myDay.disconnect();
            }}
            onCancel={() => {
              putBack.current = true;
              setAsking(false);
            }}
          />
        ) : (
          <button
            ref={disconnectButton}
            type="button"
            className="btn"
            data-variant="quiet"
            data-size="small"
            onClick={() => setAsking(true)}
          >
            Disconnect
          </button>
        )}
      </div>
    );
  }

  // Not connected, lost, waiting or no address: the connection strip says so, with the button.
  return null;
}
