import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import type { LibraryItem } from '../../../../shared/contract.ts';
import {
  type CortexShareContact,
  type CortexShareForFile,
  type CortexShareSendRequest,
  SHARE_EXPIRY_DAYS,
  SHARE_LIMITS,
  type ShareExpiryDays,
  type ShareRecipientInput,
} from '../../../../shared/share-contract.ts';
import { api } from '../../api.ts';
import { Confirm } from '../../shell/Confirm.tsx';
import { Icon } from '../../shell/Icon.tsx';
import { StateNote } from '../../shell/StateNote.tsx';
import { useSheetHold } from '../../shell/useSheetHold.ts';
import { useStore } from '../../store.tsx';
import { myDay } from '../my-day/store.ts';
import { useKeepFocus } from '../projects/useKeepFocus.ts';
import '../../styles/share.css';
import { CopyLinkButton } from './CopyLink.tsx';
import { type SharePlace, shareStore, useShareFile } from './store.ts';
import { Spin, WaitLine } from './Waiting.tsx';
import { cleanTitle, SHARE_WORDS, summaryLine, whoWords } from './words.ts';

/** One good-enough check; Toolbox checks the address again, strictly. */
export function looksLikeEmail(text: string): boolean {
  return text.length <= SHARE_LIMITS.emailMax && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A sheet's title: it takes focus when the sheet opens (and again for the Sent view), so a screen reader says where it is. */
function SheetHeading({ children, again }: { children: string; again?: unknown }) {
  const ref = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed `again` (the Sent view appearing) takes focus once more.
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [again]);
  return (
    <h3 className="share-title" ref={ref} tabIndex={-1}>
      {children}
    </h3>
  );
}

/** What the person sees instead of the form when Toolbox can't be used yet. */
function NotReady({
  state,
  onClose,
  onRecheck,
}: {
  state: Exclude<CortexShareForFile['toolbox'], 'ready'>;
  onClose: () => void;
  onRecheck: () => void;
}) {
  const { openSettings } = useStore();
  const [working, setWorking] = useState(false);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const connect = async () => {
    if (working) return;
    setWorking(true);
    setFailed(false);
    const ok = await myDay.connect();
    setStarted(ok);
    setFailed(!ok);
    setWorking(false);
  };
  const link = myDay.get().connectUrl;
  const text =
    state === 'no-address'
      ? SHARE_WORDS.noAddress
      : state === 'not-connected'
        ? SHARE_WORDS.notConnected
        : state === 'reconnect'
          ? SHARE_WORDS.reconnect
          : state === 'off'
            ? SHARE_WORDS.off
            : SHARE_WORDS.unreachable;
  return (
    <div className="share-state">
      <p role="status">{started ? SHARE_WORDS.connecting : text}</p>
      {failed ? (
        <p className="error" role="alert">
          {SHARE_WORDS.connectFailed}
        </p>
      ) : null}
      <div className="share-buttons">
        {state === 'no-address' ? (
          <button
            type="button"
            className="btn"
            data-variant="primary"
            onClick={() => {
              onClose();
              openSettings('general', 'toolbox-address');
            }}
          >
            {SHARE_WORDS.openSettings}
          </button>
        ) : null}
        {(state === 'not-connected' || state === 'reconnect') && !started ? (
          <button
            type="button"
            className="btn"
            data-variant="primary"
            aria-disabled={working || undefined}
            onClick={() => void connect()}
          >
            {state === 'reconnect' ? SHARE_WORDS.connectAgain : SHARE_WORDS.connect}
          </button>
        ) : null}
        {started ? (
          <>
            <button type="button" className="btn" data-variant="primary" onClick={onRecheck}>
              {SHARE_WORDS.checkAgain}
            </button>
            {link ? (
              <a className="btn" href={link} target="_blank" rel="noreferrer">
                Open Toolbox yourself
                <span className="visually-hidden"> (opens in a new tab)</span>
              </a>
            ) : null}
          </>
        ) : null}
        {state === 'unreachable' ? (
          <button type="button" className="btn" data-variant="primary" onClick={onRecheck}>
            {SHARE_WORDS.tryAgain}
          </button>
        ) : null}
        <button type="button" className="btn" onClick={onClose}>
          {SHARE_WORDS.cancel}
        </button>
      </div>
    </div>
  );
}

interface FormProps {
  item: LibraryItem;
  place?: SharePlace;
  data: CortexShareForFile;
  mode: 'new' | 'add';
  documentId?: string;
  onClose: () => void;
}

/** After sending: each person, what happened to their email, and Copy link. */
function Sent({
  emails,
  answer,
  documentId,
  onDone,
}: {
  emails: string[];
  answer: CortexShareForFile;
  documentId?: string;
  onDone: () => void;
}) {
  const doc = (documentId ? answer.shares.find((s) => s.id === documentId) : null) ?? answer.shares[0];
  const rows = emails.map((email) => doc?.links.find((l) => same(l.recipient.email, email)) ?? null);
  const failedCount = rows.filter((l) => l?.emailState === 'failed').length;
  return (
    <div className="share-sent">
      <ul className="share-people">
        {emails.map((email, i) => {
          const link = rows[i];
          const who = whoWords({ name: link?.recipient.name ?? null, email });
          return (
            <li key={email} className="share-person">
              <span className="share-who">
                <span className="share-name">{who}</span>
                {who !== email ? <span className="hint">{email}</span> : null}
                {/* A failed email is said once, in the notice below. */}
                {link?.emailState === 'failed' ? null : (
                  <span className="hint">
                    {link?.emailState === 'sent' ? SHARE_WORDS.emailSent : SHARE_WORDS.emailPending}
                  </span>
                )}
              </span>
              {link ? <CopyLinkButton linkId={link.id} who={who} /> : null}
            </li>
          );
        })}
      </ul>
      {failedCount > 0 ? (
        <p className="notice" data-shape="box" data-level="warn">
          {SHARE_WORDS.emailFailed}
        </p>
      ) : null}
      <div className="share-buttons">
        <button type="button" className="btn" data-variant="primary" onClick={onDone}>
          {SHARE_WORDS.done}
        </button>
      </div>
    </div>
  );
}

function ShareForm({ item, data, mode, documentId, place, onClose }: FormProps) {
  const client = data.client?.name ?? 'this client';
  const adding = mode === 'add';
  // Main contact first (the server sends them so; sorted again here so the rule holds on its own).
  const contacts: CortexShareContact[] = [...data.contacts].sort((a, b) => Number(b.main) - Number(a.main));
  // Adding to a share: people who already have a link (not switched off) are shown as having it, never sent it again.
  const existing = adding ? (data.shares.find((s) => s.id === documentId) ?? data.shares[0]) : undefined;
  const hasLink = (email: string) =>
    existing?.links.some((l) => l.status !== 'off' && same(l.recipient.email, email)) ?? false;
  const [ticked, setTicked] = useState<string[]>([]);
  const [extras, setExtras] = useState<ShareRecipientInput[]>([]);
  const [addr, setAddr] = useState('');
  const [addrName, setAddrName] = useState('');
  const [addrError, setAddrError] = useState('');
  const [sure, setSure] = useState(false);
  const [docTitle, setDocTitle] = useState(item.title);
  const [titleError, setTitleError] = useState('');
  const [message, setMessage] = useState('');
  const [expiry, setExpiry] = useState<ShareExpiryDays>(SHARE_LIMITS.defaultExpiryDays as ShareExpiryDays);
  const [allowResponse, setAllowResponse] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState<{ emails: string[]; answer: CortexShareForFile } | null>(null);
  const id = useId();
  const sureRef = useRef<HTMLInputElement>(null);
  const addrRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  // Made when the sheet opens; kept while the same request is retried (see submit).
  const requestId = useRef<string>(crypto.randomUUID());
  const lastTry = useRef<{ key: string; id: string } | null>(null);
  const keepFocus = useKeepFocus();

  const recipients: ShareRecipientInput[] = [
    ...contacts
      .filter((c) => !hasLink(c.email) && ticked.some((t) => same(t, c.email)))
      .map((c) => ({ email: c.email, ...(c.name ? { name: c.name } : {}) })),
    ...extras,
  ];
  const offList = extras.filter((e) => !contacts.some((c) => same(c.email, e.email)));
  const dirty =
    !sent && (recipients.length > 0 || message !== '' || addr !== '' || (!adding && docTitle !== item.title));
  const leave = useSheetHold(dirty);

  const cancel = () => {
    if (busy) return;
    if (leave.asking) leave.keep();
    if (dirty) setAsking(true);
    else onClose();
  };

  const toggle = (email: string) => {
    setError('');
    setTicked((t) => (t.some((x) => same(x, email)) ? t.filter((x) => !same(x, email)) : [...t, email]));
  };

  const addAddress = () => {
    const email = addr.trim();
    if (!looksLikeEmail(email)) {
      setAddrError(SHARE_WORDS.badAddress);
      addrRef.current?.focus();
      return;
    }
    if (hasLink(email)) {
      setAddrError(SHARE_WORDS.alreadyHas);
      addrRef.current?.focus();
      return;
    }
    const contact = contacts.find((c) => same(c.email, email));
    if (contact) {
      if (!ticked.some((t) => same(t, contact.email))) toggle(contact.email);
    } else if (!extras.some((e) => same(e.email, email))) {
      if (recipients.length >= SHARE_LIMITS.recipientsPerSend) {
        setAddrError(SHARE_WORDS.tooMany);
        return;
      }
      setExtras((x) => [
        ...x,
        { email: email.toLowerCase(), ...(addrName.trim() ? { name: addrName.trim() } : {}) },
      ]);
    }
    setAddr('');
    setAddrName('');
    setAddrError('');
    setError('');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    const sentTitle = cleanTitle(docTitle);
    if (!adding && sentTitle === '') {
      setTitleError(SHARE_WORDS.titleNeeded);
      titleRef.current?.focus();
      return;
    }
    if (addr.trim() !== '') {
      setAddrError(`Press "${SHARE_WORDS.addAddress}" to include ${addr.trim()}.`);
      addrRef.current?.focus();
      return;
    }
    if (recipients.length === 0) return setError(SHARE_WORDS.noOne);
    if (recipients.length > SHARE_LIMITS.recipientsPerSend) return setError(SHARE_WORDS.tooMany);
    if (offList.length > 0 && !sure) {
      setError(SHARE_WORDS.rightPersonNeeded);
      sureRef.current?.focus();
      return;
    }
    const base = {
      item: item.id,
      recipients,
      confirmedOffList: offList.length > 0 && sure,
      ...(message.trim() ? { message: message.trim() } : {}),
    };
    // The same press (the same content) retried keeps its requestId, so Toolbox answers it once. Changed content is a new press.
    const key = JSON.stringify([adding, base, sentTitle, expiry, allowResponse]);
    if (lastTry.current?.key !== key)
      lastTry.current = { key, id: lastTry.current ? crypto.randomUUID() : requestId.current };
    // The fields lock while this runs: move focus to the button first, so it is never left inside a locked field.
    sendRef.current?.focus();
    setBusy(true);
    try {
      const answer = adding
        ? await api.shareAddRecipients({ ...base, documentId: documentId ?? '' })
        : await api.shareSend({
            ...base,
            requestId: lastTry.current.id,
            title: sentTitle,
            expiryDays: expiry,
            allowResponse,
          } satisfies CortexShareSendRequest);
      shareStore.apply(item.id, answer);
      leave.discard();
      setSent({ emails: recipients.map((r) => r.email), answer });
    } catch (err) {
      const text = err instanceof Error && err.message ? err.message : SHARE_WORDS.sendFailed;
      setError(text);
      if ((err as { code?: string } | null)?.code === 'share-not-ready') void shareStore.loadFile(item.id);
    } finally {
      setBusy(false);
    }
  };

  const title = adding ? SHARE_WORDS.addTitle : SHARE_WORDS.sheetTitle;
  const summary = summaryLine(adding ? item.title : cleanTitle(docTitle) || item.title, recipients);
  const count = message.length;

  return (
    <form
      className="card share-sheet"
      aria-label={title}
      noValidate
      onSubmit={(e) => void submit(e)}
      onFocus={keepFocus.track}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        if (leave.asking) {
          leave.keep();
          keepFocus.restore();
        } else if (asking) {
          setAsking(false);
          keepFocus.restore();
        } else cancel();
      }}
    >
      <SheetHeading again={sent !== null}>{sent ? SHARE_WORDS.sent : title}</SheetHeading>
      <p className="hint">
        {item.title} · {client}
      </p>
      {sent ? (
        <Sent
          emails={sent.emails}
          answer={sent.answer}
          {...(documentId ? { documentId } : {})}
          onDone={onClose}
        />
      ) : (
        <>
          {asking || leave.asking ? (
            <Confirm
              label={SHARE_WORDS.discardLabel}
              text={SHARE_WORDS.discardText}
              action={SHARE_WORDS.discardAction}
              safe={SHARE_WORDS.keepEditing}
              variant="danger"
              busy={false}
              key={leave.asking ? 'leave' : 'cancel'}
              onConfirm={() => {
                if (leave.asking) leave.discard();
                onClose();
              }}
              onCancel={() => {
                if (leave.asking) leave.keep();
                setAsking(false);
                keepFocus.restore();
              }}
            />
          ) : null}
          {adding && place === 'viewer' && data.changedSinceShared ? (
            <p className="notice" data-shape="box" data-level="info">
              {SHARE_WORDS.changed} {SHARE_WORDS.changedInViewer}
            </p>
          ) : null}
          <div className="share-fields" inert={busy}>
            {adding ? null : (
              <div className="form-field">
                <label htmlFor={`${id}-title`}>{SHARE_WORDS.titleLabel}</label>
                <input
                  ref={titleRef}
                  id={`${id}-title`}
                  className="field"
                  type="text"
                  autoComplete="off"
                  maxLength={SHARE_LIMITS.titleMax}
                  value={docTitle}
                  aria-invalid={titleError ? true : undefined}
                  aria-describedby={`${titleError ? `${id}-title-err ` : ''}${id}-title-hint`}
                  onChange={(e) => {
                    setDocTitle(e.target.value);
                    if (titleError) setTitleError('');
                  }}
                />
                <p className="hint" id={`${id}-title-hint`}>
                  {SHARE_WORDS.titleHint}
                </p>
                {titleError ? (
                  <p className="error" id={`${id}-title-err`} role="alert">
                    {titleError}
                  </p>
                ) : null}
              </div>
            )}
            <fieldset className="share-who-set">
              <legend className="label">{SHARE_WORDS.who}</legend>
              {contacts.length === 0 ? <p className="hint">{SHARE_WORDS.noContacts}</p> : null}
              {contacts.map((c) => {
                const had = hasLink(c.email);
                return (
                  <label key={c.email} className="share-tick">
                    <input
                      type="checkbox"
                      className="tick"
                      checked={had || ticked.some((t) => same(t, c.email))}
                      disabled={had}
                      onChange={() => toggle(c.email)}
                    />
                    <span className="share-who">
                      <span className="share-name">{whoWords(c)}</span>
                      {c.name ? <span className="hint">{c.email}</span> : null}
                      {c.main ? <span className="hint">{SHARE_WORDS.mainContact}</span> : null}
                      {had ? <span className="hint">{SHARE_WORDS.alreadyHas}</span> : null}
                    </span>
                  </label>
                );
              })}
              {extras.map((x) => (
                <div key={x.email} className="share-tick">
                  <span className="share-who">
                    <span className="share-name">{whoWords({ name: x.name ?? null, email: x.email })}</span>
                    {x.name ? <span className="hint">{x.email}</span> : null}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={SHARE_WORDS.removeAddress(x.email)}
                    onClick={() => setExtras((list) => list.filter((e) => e.email !== x.email))}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>
              ))}
            </fieldset>
            <fieldset className="share-add" aria-label={SHARE_WORDS.addGroup}>
              <div className="form-field">
                <label htmlFor={`${id}-addr`}>{SHARE_WORDS.addressLabel}</label>
                <input
                  ref={addrRef}
                  id={`${id}-addr`}
                  className="field"
                  type="email"
                  autoComplete="off"
                  spellCheck={false}
                  value={addr}
                  aria-invalid={addrError ? true : undefined}
                  aria-describedby={addrError ? `${id}-addr-err` : undefined}
                  onChange={(e) => {
                    setAddr(e.target.value);
                    if (addrError) setAddrError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addAddress();
                    }
                  }}
                />
                {addrError ? (
                  <p className="error" id={`${id}-addr-err`} role="alert">
                    {addrError}
                  </p>
                ) : null}
              </div>
              <div className="form-field">
                <label htmlFor={`${id}-name`}>{SHARE_WORDS.nameLabel}</label>
                <input
                  id={`${id}-name`}
                  className="field"
                  type="text"
                  autoComplete="off"
                  maxLength={SHARE_LIMITS.recipientNameMax}
                  value={addrName}
                  onChange={(e) => setAddrName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addAddress();
                    }
                  }}
                />
              </div>
              <button type="button" className="btn" onClick={addAddress}>
                {SHARE_WORDS.addAddress}
              </button>
            </fieldset>
            {offList.length > 0 ? (
              <label className="share-tick">
                <input
                  ref={sureRef}
                  type="checkbox"
                  className="tick"
                  checked={sure}
                  onChange={(e) => {
                    setSure(e.target.checked);
                    setError('');
                  }}
                />
                <span>{SHARE_WORDS.rightPerson(client)}</span>
              </label>
            ) : null}
            <div className="form-field">
              <label htmlFor={`${id}-message`}>{SHARE_WORDS.message}</label>
              <textarea
                id={`${id}-message`}
                className="field"
                rows={3}
                maxLength={SHARE_LIMITS.messageMax}
                value={message}
                aria-describedby={`${id}-message-hint`}
                onChange={(e) => setMessage(e.target.value)}
              />
              <p className="hint" id={`${id}-message-hint`}>
                {SHARE_WORDS.messageHint}
                {count >= SHARE_LIMITS.messageMax * 0.8
                  ? ` ${SHARE_WORDS.messageCount(count, SHARE_LIMITS.messageMax)}`
                  : ''}
              </p>
            </div>
            {adding ? null : (
              <>
                <div className="form-field">
                  <label htmlFor={`${id}-expiry`}>{SHARE_WORDS.expiry}</label>
                  <select
                    id={`${id}-expiry`}
                    className="field"
                    value={expiry}
                    onChange={(e) => setExpiry(Number(e.target.value) as ShareExpiryDays)}
                  >
                    {SHARE_EXPIRY_DAYS.map((d) => (
                      <option key={d} value={d}>
                        {SHARE_WORDS.expiryDays(d)}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="share-tick">
                  <input
                    type="checkbox"
                    className="tick"
                    checked={allowResponse}
                    onChange={(e) => setAllowResponse(e.target.checked)}
                  />
                  <span>{SHARE_WORDS.allowResponse}</span>
                </label>
              </>
            )}
          </div>
          {summary ? <p className="note share-summary">{summary}</p> : null}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="share-buttons">
            <button
              ref={sendRef}
              type="submit"
              className="btn"
              data-variant="primary"
              aria-disabled={busy || undefined}
            >
              {busy ? <Spin /> : null}
              {busy ? SHARE_WORDS.sending : SHARE_WORDS.send}
            </button>
            <button type="button" className="btn" aria-disabled={busy || undefined} onClick={cancel}>
              {SHARE_WORDS.cancel}
            </button>
          </div>
          <WaitLine busy={busy} first={adding ? SHARE_WORDS.waitAdd : SHARE_WORDS.waitSend} />
        </>
      )}
    </form>
  );
}

/**
 * The Share with client sheet: who gets the link, an optional message, how long it works and whether they may
 * answer. It shows what to do first when Toolbox can't be used yet (CortexShareState). `mode="add"` adds people to
 * a file that is already shared. Plan 2026-12-07-share-with-clients, decisions 40 and 41.
 */
export function ShareSheet({
  item,
  mode,
  documentId,
  place,
  onClose,
}: {
  item: LibraryItem;
  mode: 'new' | 'add';
  documentId?: string;
  /** Where the sheet shows: in the viewer it can't update the shared copy, so it says so. */
  place?: SharePlace;
  onClose: () => void;
}) {
  const { data, failed, retry } = useShareFile(item);
  if (!data) {
    return (
      <div className="card share-sheet">
        <SheetHeading>{SHARE_WORDS.sheetTitle}</SheetHeading>
        {failed ? (
          <StateNote kind="error" onRetry={retry}>
            {SHARE_WORDS.loadFailed}
          </StateNote>
        ) : (
          <StateNote kind="loading" />
        )}
      </div>
    );
  }
  if (data.toolbox !== 'ready') {
    return (
      <div className="card share-sheet">
        <SheetHeading>{SHARE_WORDS.sheetTitle}</SheetHeading>
        <NotReady
          state={data.toolbox}
          onClose={onClose}
          onRecheck={() => {
            void shareStore.refreshMarks();
            retry();
          }}
        />
      </div>
    );
  }
  return (
    <ShareForm
      item={item}
      data={data}
      mode={mode}
      {...(documentId ? { documentId } : {})}
      {...(place ? { place } : {})}
      onClose={onClose}
    />
  );
}
