import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { CHAT_NAME_MAX } from '../../../shared/contract.ts';
import { useStore } from '../store.tsx';
import { Icon } from './Icon.tsx';

/** What the name box starts with: a title the app cut short loses its "…", which nobody would want in a name. */
export function startingName(title: string): string {
  return title.length > CHAT_NAME_MAX ? title.replace(/…$/, '').slice(0, CHAT_NAME_MAX).trimEnd() : title;
}

/**
 * Whether a chat's name is being changed, with focus going back to its pencil afterwards. `chat` is for a place that
 * shows one chat after another (the sheet): moving to another chat ends the rename, so its own pencil works.
 */
export function useRenaming(chat = '') {
  const [renamed, setRenamed] = useState<string | null>(null);
  const renaming = renamed === chat;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the chat changes, and only then.
  useEffect(() => () => setRenamed(null), [chat]);
  const pencil = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (renaming || !back.current) return;
    back.current = false;
    pencil.current?.focus({ preventScroll: true });
  }, [renaming]);
  const start = useCallback(() => setRenamed(chat), [chat]);
  const done = useCallback(() => {
    back.current = true;
    setRenamed(null);
  }, []);
  return { renaming, pencil, start, done };
}

/** The pencil that starts a rename: on a Chats drawer row, and beside the title of the chat on the sheet. */
export function RenameButton({
  title,
  pencil,
  onPress,
  size,
  open,
}: {
  title: string;
  pencil: RefObject<HTMLButtonElement | null>;
  onPress: () => void;
  size?: 'small';
  /** Beside the title only: whether the name box under the bar is open (a row's pencil gives way to its box). */
  open?: boolean;
}) {
  return (
    <button
      type="button"
      className="icon-btn rename-btn"
      data-size={size}
      aria-label={`Rename chat: ${title}`}
      data-tip="Rename chat"
      aria-expanded={open}
      ref={pencil}
      onClick={onPress}
    >
      <Icon name="edit" size={16} />
    </button>
  );
}

/**
 * The name box that takes a chat title's place. Enter or Save keeps the name; Esc or Cancel leaves it as it was. An
 * unchanged name is left alone, so a title the app made is never saved as if the person had typed it.
 */
export function RenameForm({
  id,
  title,
  onDone,
  labelled = false,
}: {
  id: string;
  title: string;
  onDone: () => void;
  /** Shows the word "Name" before the box: under the chat's bar, where the box doesn't sit in the title's place. */
  labelled?: boolean;
}) {
  const { renameChat } = useStore();
  const [first] = useState(() => startingName(title));
  const [name, setName] = useState(first);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    box.current?.select();
  }, []);
  const next = name.replace(/\s+/g, ' ').trim();
  return (
    <form
      className="rename-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!next) return;
        if (next !== first) void renameChat(id, next);
        onDone();
      }}
      onKeyDown={(e) => {
        // Handled here, so the shell's Esc doesn't also close the drawer.
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onDone();
        }
      }}
    >
      {labelled ? (
        <span className="client-label" aria-hidden="true">
          Name
        </span>
      ) : null}
      <input
        ref={box}
        className="field"
        type="text"
        aria-label="Chat name"
        placeholder="Type a name"
        autoComplete="off"
        maxLength={CHAT_NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button
        type="submit"
        className="btn"
        data-variant="primary"
        data-size="small"
        aria-disabled={next ? undefined : true}
      >
        Save
      </button>
      <button type="button" className="btn" data-size="small" onClick={onDone}>
        Cancel
      </button>
    </form>
  );
}
