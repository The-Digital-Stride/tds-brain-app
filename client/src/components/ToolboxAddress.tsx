import { useEffect, useRef, useState } from 'react';
import type { TimeStatus } from '../../../shared/time-contract.ts';
import { api } from '../api.ts';
import { myDay } from '../apps/my-day/store.ts';
import { Confirm } from '../shell/Confirm.tsx';

/**
 * Settings, General: where TDS Toolbox is (plan 2026-11-28-time-my-day, decision 2). The caller decides who sees
 * it: the whole team since Share with client (plan 2026-12-07-share-with-clients, decision 9). `myDay` is false
 * for people without My day, so the words point them to Share with client instead. Changing the address
 * disconnects from the old one.
 */
export function ToolboxAddress({ myDay: hasMyDay = true }: { myDay?: boolean } = {}) {
  const [status, setStatus] = useState<TimeStatus | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  // 'none': this build has no time service (a 404). 'error': it should have, and could not be reached.
  const [failed, setFailed] = useState<'none' | 'error' | null>(null);
  const [asking, setAsking] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [problem, setProblem] = useState('');
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const putBack = useRef(false);

  // Cancelling the Disconnect question puts focus back on the button that asked it.
  useEffect(() => {
    if (!asking && putBack.current) {
      putBack.current = false;
      disconnectButton.current?.focus();
    }
  }, [asking]);

  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => api.timeStatus())
      .then((s) => {
        if (!live) return;
        setStatus(s);
        setValue(s.address.url ?? '');
      })
      .catch((err: unknown) => {
        if (!live) return;
        setFailed((err as { status?: number } | null)?.status === 404 ? 'none' : 'error');
      });
    return () => {
      live = false;
    };
  }, []);

  // A build with no time service answers 404: there is nothing to set, so the setting is not shown.
  if (failed === 'none') return null;
  if (failed === 'error') {
    return (
      <div className="setting">
        <div>
          <p className="setting-label">Toolbox address</p>
          <p className="error" role="alert">
            The Toolbox address can't be loaded right now. Close Settings and open it again to retry.
          </p>
        </div>
      </div>
    );
  }
  if (!status) return null;
  const fromEnv = status.address.source === 'env';

  const connected = status.connection.state === 'connected';

  const disconnect = async () => {
    setAsking(false);
    setDisconnecting(true);
    setProblem('');
    try {
      const next = await api.timeDisconnect();
      setStatus(next);
      // My day and the time controls drop their connected state at once, and My day clears its work items.
      void myDay.disconnected(next);
    } catch (err) {
      setProblem(
        err instanceof Error && err.message ? err.message : "Couldn't disconnect from Toolbox. Try again.",
      );
    } finally {
      setDisconnecting(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const next = await api.timeAddress(value.trim() === '' ? null : value.trim());
      setStatus(next);
      setValue(next.address.url ?? '');
      setMessage({
        tone: 'ok',
        text: hasMyDay
          ? 'Saved. Connect to Toolbox again from My day.'
          : 'Saved. To connect again, press Share with client on a file in Files.',
      });
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error && err.message ? err.message : 'That address was not saved. Try again.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="setting">
        <div>
          <label className="setting-label" htmlFor="toolbox-address">
            Toolbox address
          </label>
          <p className="setting-help" id="toolbox-address-help">
            {fromEnv
              ? 'This address is set by TDS_TOOLBOX_URL on this Mac, so it cannot be changed here.'
              : hasMyDay
                ? 'Where TDS Toolbox is, for example https://toolbox.example.com. Changing it disconnects My day.'
                : 'Where TDS Toolbox is, for example https://toolbox.example.com. Changing it disconnects you from Toolbox.'}
          </p>
          {/* The status region is always here and is filled afterwards, so "Saved" is announced. */}
          <div role="status">
            {message?.tone === 'ok' ? <p className="setting-help">{message.text}</p> : null}
          </div>
          {message?.tone === 'error' ? (
            <p className="error" role="alert">
              {message.text}
            </p>
          ) : null}
        </div>
        <div className="toolbox-address-controls">
          <input
            id="toolbox-address"
            type="url"
            className="field"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="toolbox-address-help"
            readOnly={fromEnv}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          {fromEnv ? null : (
            <button
              type="button"
              className="btn"
              aria-disabled={busy || undefined}
              onClick={() => !busy && void save()}
            >
              Save address
            </button>
          )}
        </div>
      </div>
      <div className="setting">
        <div>
          <p className="setting-label" id="toolbox-connection">
            Toolbox connection
          </p>
          <p className="setting-help">
            {connected
              ? 'Connected to Toolbox.'
              : hasMyDay
                ? 'Not connected. Connect from My day.'
                : 'Not connected. To connect, press Share with client on a file in Files.'}
          </p>
          {problem ? (
            <p className="error" role="alert">
              {problem}
            </p>
          ) : null}
        </div>
        {connected ? (
          asking ? (
            <Confirm
              label="Disconnect from Toolbox"
              text="Disconnect from Toolbox? Your days stay on this Mac."
              action="Disconnect"
              variant="danger"
              busy={false}
              onConfirm={() => void disconnect()}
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
              aria-disabled={disconnecting || undefined}
              onClick={() => !disconnecting && setAsking(true)}
            >
              Disconnect
            </button>
          )
        ) : null}
      </div>
    </>
  );
}
