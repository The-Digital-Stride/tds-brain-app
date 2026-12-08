import { useRef, useState } from 'react';
import type { LibraryItem } from '../../../../shared/contract.ts';
import type {
  CortexShareForFile,
  ShareDocumentWire,
  ShareLinkWire,
} from '../../../../shared/share-contract.ts';
import { api } from '../../api.ts';
import { Confirm } from '../../shell/Confirm.tsx';
import { Fold } from '../../shell/Fold.tsx';
import '../../styles/share.css';
import { CopyLinkButton } from './CopyLink.tsx';
import { type SharePlace, shareStore } from './store.ts';
import { Spin, WaitLine } from './Waiting.tsx';
import {
  answerIsCurrent,
  answerWords,
  documentLine,
  ended,
  openedWords,
  SHARE_WORDS,
  sentWords,
  whoWords,
} from './words.ts';

type Ask = { kind: 'stop'; documentId: string } | { kind: 'off'; linkId: string; who: string };

function LinkRow({
  link,
  doc,
  live,
  busy,
  asking,
  onResend,
  onAskOff,
  onKeep,
  onOff,
}: {
  link: ShareLinkWire;
  doc: ShareDocumentWire;
  live: boolean;
  busy: string | null;
  asking: boolean;
  onResend: () => void;
  onAskOff: () => void;
  onKeep: () => void;
  onOff: () => void;
}) {
  const who = whoWords(link.recipient);
  const off = link.status === 'off';
  const answer = answerWords(link, doc);
  return (
    <li className="share-person" data-state={off ? 'off' : undefined}>
      <span className="share-who">
        <span className="share-name">{who}</span>
        {who !== link.recipient.email ? <span className="hint">{link.recipient.email}</span> : null}
        <span className="hint">
          {off ? SHARE_WORDS.switchedOff : `${sentWords(link)} · ${openedWords(link)}`}
        </span>
        {answer && !off ? (
          <span
            className="share-answer"
            data-current={answerIsCurrent(link, doc) ? 'true' : undefined}
            data-decision={link.response?.decision}
          >
            {answer}
          </span>
        ) : null}
        {/* Plain text only: React escapes it, and nothing here is ever set as HTML. */}
        {link.response?.comment && !off ? (
          <span className="share-comment">{link.response.comment}</span>
        ) : null}
      </span>
      {live && !off ? (
        <span className="share-actions">
          <CopyLinkButton linkId={link.id} who={who} />
          <button
            type="button"
            className="btn"
            data-size="small"
            aria-disabled={busy === `resend:${link.id}` || undefined}
            onClick={onResend}
          >
            {busy === `resend:${link.id}` ? <Spin /> : null}
            {busy === `resend:${link.id}` ? SHARE_WORDS.sendingAgain : SHARE_WORDS.sendAgain}
            <span className="visually-hidden">: {who}</span>
          </button>
          <button type="button" className="btn" data-size="small" onClick={onAskOff}>
            {SHARE_WORDS.switchOff}
            <span className="visually-hidden">: {who}</span>
          </button>
        </span>
      ) : null}
      {asking ? (
        <Confirm
          label={SHARE_WORDS.switchOffLabel}
          text={SHARE_WORDS.switchOffAsk(who)}
          action={SHARE_WORDS.switchOff}
          safe={SHARE_WORDS.keepLink}
          variant="danger"
          busy={busy === `off:${link.id}`}
          busyAction={SHARE_WORDS.switchingOff}
          onConfirm={onOff}
          onCancel={onKeep}
        />
      ) : null}
    </li>
  );
}

/**
 * "Shared with client", in a file's details under its facts: per person when it was sent and opened and their latest
 * answer; Copy link, Send again and Switch off for each; for the whole file Add someone, Update shared copy (when the
 * file has changed) and Stop sharing. Read on demand: when the panel opens, after each action and on Refresh (no
 * polling, decision 43). Nothing the client wrote is ever drawn as HTML (decision 44).
 */
export function SharedSection({
  item,
  data,
  place,
}: {
  item: LibraryItem;
  data: CortexShareForFile | null;
  place: SharePlace;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [notify, setNotify] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  if (!data || data.shares.length === 0) return null;

  const live = data.shares.filter((d) => !ended(d));
  // The shared copy offered for an update is the newest live one.
  const current = live[0];

  const run = async (
    key: string,
    call: () => Promise<CortexShareForFile>,
    announce: string,
    refocus = false,
  ) => {
    if (busy) return;
    setBusy(key);
    setError('');
    setSaid('');
    try {
      shareStore.apply(item.id, await call());
      setSaid(announce);
      setAsk(null);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : SHARE_WORDS.sendFailed);
    } finally {
      setBusy(null);
      // The button that was pressed may be gone (a stopped share has no Stop button): land on the section.
      if (refocus) requestAnimationFrame(() => root.current?.focus({ preventScroll: true }));
    }
  };

  const refresh = async () => {
    if (busy) return;
    setBusy('refresh');
    setError('');
    await shareStore.loadFile(item.id);
    await shareStore.refreshMarks();
    setBusy(null);
    setSaid(SHARE_WORDS.announceRefreshed);
  };

  return (
    <div className="share-section" ref={root} tabIndex={-1}>
      <Fold title={SHARE_WORDS.section} level={3}>
        <p className="visually-hidden" role="status">
          {said}
        </p>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        {data.shares.map((doc) => {
          const over = ended(doc);
          return (
            <div key={doc.id} className="share-doc" data-ended={over ? 'true' : undefined}>
              <p className="hint">{documentLine(doc)}</p>
              <ul className="share-people">
                {doc.links.map((link) => (
                  <LinkRow
                    key={link.id}
                    link={link}
                    doc={doc}
                    live={!over}
                    busy={busy}
                    asking={ask?.kind === 'off' && ask.linkId === link.id}
                    onResend={() =>
                      void run(
                        `resend:${link.id}`,
                        () => api.shareResend({ item: item.id, linkId: link.id }),
                        SHARE_WORDS.announceSentAgain(whoWords(link.recipient)),
                      )
                    }
                    onAskOff={() => setAsk({ kind: 'off', linkId: link.id, who: whoWords(link.recipient) })}
                    onKeep={() => setAsk(null)}
                    onOff={() =>
                      void run(
                        `off:${link.id}`,
                        () => api.shareLinkOff({ item: item.id, linkId: link.id }),
                        SHARE_WORDS.announceOff(whoWords(link.recipient)),
                        true,
                      )
                    }
                  />
                ))}
              </ul>
              {over ? null : (
                <>
                  {data.changedSinceShared && doc.id === current?.id ? (
                    <div className="notice share-changed" data-shape="box" data-level="info">
                      <p>{SHARE_WORDS.changed}</p>
                      <label className="share-tick">
                        <input
                          type="checkbox"
                          className="tick"
                          checked={notify}
                          onChange={(e) => setNotify(e.target.checked)}
                        />
                        <span>{SHARE_WORDS.tellThem}</span>
                      </label>
                      <button
                        type="button"
                        className="btn"
                        data-size="small"
                        aria-disabled={busy === 'update' || undefined}
                        onClick={() =>
                          void run(
                            'update',
                            () => api.shareUpdate({ item: item.id, documentId: doc.id, notify }),
                            SHARE_WORDS.announceUpdated,
                          )
                        }
                      >
                        {busy === 'update' ? <Spin /> : null}
                        {busy === 'update' ? SHARE_WORDS.updating : SHARE_WORDS.updateCopy}
                      </button>
                      <WaitLine busy={busy === 'update'} first={SHARE_WORDS.waitUpdate} />
                    </div>
                  ) : null}
                  <div className="share-buttons">
                    <button
                      type="button"
                      className="btn"
                      data-size="small"
                      data-share-opener={`add:${doc.id}`}
                      onClick={() => shareStore.openSheet(place, item.id, 'add', doc.id)}
                    >
                      {SHARE_WORDS.addSomeone}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      data-size="small"
                      onClick={() => setAsk({ kind: 'stop', documentId: doc.id })}
                    >
                      {SHARE_WORDS.stop}
                    </button>
                  </div>
                  {ask?.kind === 'stop' && ask.documentId === doc.id ? (
                    <Confirm
                      label={SHARE_WORDS.stop}
                      text={SHARE_WORDS.stopAsk(item.title)}
                      action={SHARE_WORDS.stop}
                      safe={SHARE_WORDS.keepSharing}
                      variant="danger"
                      busy={busy === `stop:${doc.id}`}
                      busyAction={SHARE_WORDS.stopping}
                      onConfirm={() =>
                        void run(
                          `stop:${doc.id}`,
                          () => api.shareStop({ item: item.id, documentId: doc.id }),
                          SHARE_WORDS.announceStopped,
                          true,
                        )
                      }
                      onCancel={() => setAsk(null)}
                    />
                  ) : null}
                </>
              )}
            </div>
          );
        })}
        <div className="share-buttons">
          <button
            type="button"
            className="btn"
            data-variant="quiet"
            data-size="small"
            aria-disabled={busy === 'refresh' || undefined}
            onClick={() => void refresh()}
          >
            {busy === 'refresh' ? <Spin /> : null}
            {busy === 'refresh' ? SHARE_WORDS.refreshing : SHARE_WORDS.refresh}
          </button>
        </div>
      </Fold>
    </div>
  );
}
