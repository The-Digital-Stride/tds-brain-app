import { type FormEvent, useId, useRef, useState } from 'react';
import {
  type CleanLink,
  cleanLinkUrl,
  guessLinkType,
  isLoginLink,
  LINK_NOTE_MAX,
  LINK_TITLE_MAX,
  LINK_TYPE_LABELS,
  LINK_TYPES,
  type LinkType,
  linkDomain,
  linkRefusalWords,
} from '../../../../shared/links.ts';
import type { ProjectCard } from '../../../../shared/projects-contract.ts';
import { ApiFailure, api } from '../../api.ts';
import { Confirm } from '../../shell/Confirm.tsx';
import { useSheetHold } from '../../shell/useSheetHold.ts';
import type { LinkEdit } from '../links/words.ts';
import { useKeepFocus } from './useKeepFocus.ts';

/** What the address box holds, checked: nothing yet, a good link, a claude.ai page, or the words to show. */
function check(address: string): CleanLink | null {
  const text = address.trim();
  return text === '' ? null : cleanLinkUrl(text);
}

/**
 * "Add link": a web address saved in the project under a name. A claude.ai page address goes to the existing
 * claude.ai route, so one button covers both. The server never visits the address; it only saves what was typed.
 * With `editing` it is "Edit link": the same form, filled in, saving over that link's own file.
 */
export function AddLinkForm({
  card,
  onClose,
  onAdded,
  editing,
  onSaved,
  onStale,
}: {
  card: ProjectCard;
  /** Closed without adding (Cancel). */
  onClose: () => void;
  /** Added: the name it was filed under. */
  onAdded: (name: string) => void;
  /** Edit mode: the link as listed. A card has no `type`, and its address must stay a claude.ai one. */
  editing?: LinkEdit;
  /** Edit mode: saved, with the name it now has. */
  onSaved?: (name: string) => void;
  /** Edit mode: the file changed since it was listed, so the page should reload its list. */
  onStale?: () => void;
}) {
  const isCard = editing !== undefined && editing.type === undefined;
  const [address, setAddress] = useState(editing?.url ?? '');
  const [name, setName] = useState(editing?.title ?? '');
  const [note, setNote] = useState(editing?.note ?? '');
  const [type, setType] = useState<LinkType>(editing?.type ?? 'other');
  // Until the person picks a type themselves, it follows the address. An edited link keeps the type it has.
  const [typeChosen, setTypeChosen] = useState(editing !== undefined);
  const [addressError, setAddressError] = useState('');
  const [nameError, setNameError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const addressId = useId();
  const nameId = useId();
  const typeId = useId();
  const noteId = useId();
  const addressRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const dirty = editing
    ? address.trim() !== editing.url ||
      name.trim() !== editing.title ||
      note.trim() !== editing.note ||
      (!isCard && type !== editing.type)
    : address.trim() !== '' || name.trim() !== '' || note.trim() !== '';
  const leave = useSheetHold(dirty);
  const keepFocus = useKeepFocus();

  const checked = check(address);
  const good = checked?.ok ? checked : null;
  const isArtifact = checked !== null && !checked.ok && checked.reason === 'artifact';
  const domain = good ? linkDomain(good.url) : '';

  const cancel = () => {
    if (busy) return;
    if (leave.asking) leave.keep();
    if (dirty) setAsking(true);
    else onClose();
  };

  const changeAddress = (next: string) => {
    setAddress(next);
    if (addressError) setAddressError('');
    if (typeChosen) return;
    const result = check(next);
    setType(result?.ok ? guessLinkType(result.url) : 'other');
  };

  // The refusal for a typed address, or '' when it is fine (or is a claude.ai page, which the other route takes).
  const refusal = (result: CleanLink | null): string => {
    if (result === null) return '';
    const artifact = !result.ok && result.reason === 'artifact';
    // An edited link keeps its kind: a web link can't become a claude.ai page, or the other way round.
    if (editing && artifact !== isCard && (result.ok || artifact)) {
      return isCard
        ? "A claude.ai page link can't become a web link. Add the new address as a new link instead."
        : "A web link can't become a claude.ai page link. Add the new address as a new link instead.";
    }
    if (result.ok || artifact) return '';
    return linkRefusalWords(result.reason);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const title = name.trim();
    setMessage('');
    if (checked === null) {
      setAddressError('Type or paste the address first.');
      setNameError('');
      addressRef.current?.focus();
      return;
    }
    const words = refusal(checked);
    if (words) {
      setAddressError(words);
      setNameError('');
      addressRef.current?.focus();
      return;
    }
    setAddressError('');
    if (!title) {
      setNameError('Give the link a name.');
      nameRef.current?.focus();
      return;
    }
    setNameError('');
    const extra = note.trim();
    setBusy(true);
    try {
      if (editing) {
        await api.projectLinkEdit({
          key: card.key,
          path: editing.path,
          expect: editing.version,
          url: checked.ok ? checked.url : address.trim(),
          title,
          note: extra,
          ...(!isCard && type !== editing.type ? { type } : {}),
        });
        setBusy(false);
        leave.discard();
        onSaved?.(title);
        return;
      }
      if (checked.ok) {
        await api.projectWebLink({
          key: card.key,
          url: checked.url,
          title,
          type,
          ...(extra ? { note: extra } : {}),
        });
      } else {
        await api.projectArtifact({
          key: card.key,
          url: address.trim(),
          title,
          ...(extra ? { description: extra } : {}),
        });
      }
      setBusy(false);
      // The page closes the form and announces it; nothing is left to ask about.
      leave.discard();
      onAdded(title);
    } catch (err) {
      setBusy(false);
      const said = err instanceof ApiFailure ? err.message : 'Something went wrong. Please try again.';
      if (editing && err instanceof ApiFailure) {
        if (err.code === 'changed') {
          setMessage('This link changed since you opened it. Close the form and try again.');
          onStale?.();
        } else if (err.code === 'exists') {
          setAddressError(said);
          addressRef.current?.focus();
        } else setMessage(said);
      } else if (err instanceof ApiFailure && (err.status === 400 || err.status === 409)) {
        setAddressError(said);
        addressRef.current?.focus();
      } else setMessage(said);
    }
  };

  const addressHints = [addressError ? `${addressId}-err` : '', good || isArtifact ? `${addressId}-info` : '']
    .filter(Boolean)
    .join(' ');

  return (
    <form
      className="card proj-card proj-form"
      aria-label={editing ? 'Edit link' : 'Add link'}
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
      {editing ? <h3 className="proj-title">Edit link</h3> : null}
      {asking || leave.asking ? (
        <Confirm
          label="Discard your changes"
          text="Discard your changes?"
          action="Discard changes"
          safe="Keep editing"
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
      <div className="form-field">
        <label htmlFor={addressId}>Address</label>
        <input
          ref={addressRef}
          id={addressId}
          className="field"
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder="https://"
          value={address}
          aria-invalid={addressError ? true : undefined}
          aria-describedby={addressHints || undefined}
          onChange={(e) => changeAddress(e.target.value)}
          onBlur={() => setAddressError(refusal(checked))}
          // biome-ignore lint/a11y/noAutofocus: the person just pressed Add link (or Edit).
          autoFocus
        />
        {addressError ? (
          <p className="error" id={`${addressId}-err`} role="alert">
            {addressError}
          </p>
        ) : null}
        {good ? (
          <p className="hint" id={`${addressId}-info`}>
            Opens {domain}.{good.insecure ? " This link isn't secure (http)." : ''}
            {isLoginLink(good.url)
              ? ' This is a login page. Keep passwords in the password manager, not here.'
              : ''}
          </p>
        ) : null}
        {isArtifact ? (
          <p className="hint" id={`${addressId}-info`}>
            claude.ai page
          </p>
        ) : null}
      </div>
      <div className="form-field">
        <label htmlFor={nameId}>Name</label>
        <input
          ref={nameRef}
          id={nameId}
          className="field"
          type="text"
          autoComplete="off"
          maxLength={LINK_TITLE_MAX}
          value={name}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? `${nameId}-err` : undefined}
          onChange={(e) => {
            setName(e.target.value);
            if (nameError) setNameError('');
          }}
        />
        {nameError ? (
          <p className="error" id={`${nameId}-err`} role="alert">
            {nameError}
          </p>
        ) : null}
      </div>
      {isArtifact || isCard ? null : (
        <div className="form-field">
          <label htmlFor={typeId}>Type</label>
          <select
            id={typeId}
            className="field"
            value={type}
            onChange={(e) => {
              setType(e.target.value as LinkType);
              setTypeChosen(true);
            }}
          >
            {LINK_TYPES.map((t) => (
              <option key={t} value={t}>
                {LINK_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="form-field">
        <label htmlFor={noteId}>Note (optional)</label>
        <input
          id={noteId}
          className="field"
          type="text"
          autoComplete="off"
          maxLength={LINK_NOTE_MAX}
          value={note}
          aria-describedby={`${noteId}-hint`}
          onChange={(e) => setNote(e.target.value)}
        />
        <p className="hint" id={`${noteId}-hint`}>
          Don't put passwords here.
        </p>
      </div>
      {message ? (
        <p className="error" role="alert">
          {message}
        </p>
      ) : null}
      <div className="proj-buttons">
        <button type="submit" className="btn" data-variant="primary" aria-disabled={busy || undefined}>
          {editing ? 'Save changes' : 'Add link'}
        </button>
        <button type="button" className="btn" aria-disabled={busy || undefined} onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
