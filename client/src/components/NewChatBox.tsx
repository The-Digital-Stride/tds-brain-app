import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClientGuessResponse, ClientPickReported } from '../../../shared/contract.ts';
import { api } from '../api.ts';
import { ClientAsk } from '../shell/ClientAsk.tsx';
import { SearchSelect } from '../shell/SearchSelect.tsx';
import {
  AUTO,
  chatPlaceOptions,
  chatScope,
  decodePlace,
  NO_PROJECT,
  NONE,
  type ScopePicks,
} from '../state/chat-project.ts';
import { isClearCommand } from '../state/close.ts';
import { useProjects } from '../state/projects.ts';
import { useWorkingOn } from '../state/working-on.ts';
import { useStore } from '../store.tsx';
import { Composer } from './Composer.tsx';

/** How much of the first message is used to work out the client. */
const GUESS_CHARS = 4000;
/** The "Working out the client…" note only appears when the guess is slow. */
const STATUS_DELAY_MS = 400;

/** The message box of a new chat: skill note, client question, status line and the composer with its scope row. */
export function NewChatBox({
  placement = 'sheet',
  onPicks,
}: {
  /** 'sheet' on Home, 'drawer' in the chat drawer: a refused start is repeated in the box's status line there. */
  placement?: 'sheet' | 'drawer';
  /** The place as shown, for Open full screen and Save for later: called when it changes, and once on mount. */
  onPicks?: (picks: ScopePicks) => void;
}) {
  const { boot, activeChat, send, composerFocus, actionError } = useStore();
  const clients = boot?.clients ?? [];
  const { on: workingOn } = useWorkingOn(clients);
  const { list: projectList } = useProjects();
  const cards = projectList?.projects;
  // What the person picked by hand in this chat.
  const [picked, setPicked] = useState<{ key: number; picks: ScopePicks } | null>(null);
  const [ask, setAsk] = useState<{
    options: string[];
    choose: (slug: string | null) => void;
    cancel: () => void;
  } | null>(null);
  const [status, setStatus] = useState('');
  // True from Send (with auto) until the chat starts or the question is cancelled.
  const [busy, setBusy] = useState(false);
  const cancelAsk = useRef<(() => void) | null>(null);
  // A pending question ends (as "not sent") when Home goes away.
  useEffect(() => () => cancelAsk.current?.(), []);
  // So does opening another new chat.
  const chatKey = activeChat.kind === 'new' ? activeChat.key : -1;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the chat changes
  useEffect(() => () => cancelAsk.current?.(), [chatKey]);
  const listed = (slug: string) => clients.some((c) => c.slug === slug);
  const byHand = activeChat.kind === 'new' && picked?.key === activeChat.key;
  const view = chatScope({
    presetProject: activeChat.kind === 'new' ? (activeChat.project ?? null) : null,
    // A chat opened from a task is preset: with no client of its own it starts on Auto, never on Working on.
    presetClient:
      activeChat.kind === 'new'
        ? activeChat.client === undefined && !activeChat.project && activeChat.todoId
          ? AUTO
          : activeChat.client
        : undefined,
    workingOn,
    picks: byHand ? picked?.picks : activeChat.kind === 'new' ? activeChat.picks : undefined,
    cards,
    clients,
  });
  const choice = view.client;
  const projectFor = view.projectFor;
  const options = useMemo(
    () => chatPlaceOptions(cards, clients, view.project),
    [cards, clients, view.project],
  );
  // The pair as shown, handed up so Open full screen and "Save for later" carry it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the shown pair changes
  useEffect(() => {
    onPicks?.({ project: view.project, client: view.client });
  }, [view.project, view.client]);
  const pickedPlace = (value: string) => {
    const picks = decodePlace(value, cards, clients);
    if (activeChat.kind === 'new' && picks) setPicked({ key: activeChat.key, picks });
  };
  // Said to a screen reader when the box did not start empty-handed.
  const setByWhy =
    view.source === 'working-on'
      ? 'Set by Working on'
      : view.source === 'preset' && view.project !== NO_PROJECT
        ? "Set by this chat's project"
        : null;
  // Counted in the app's own data folder so we can see how often people are asked; never in the way.
  const report = (outcome: ClientPickReported) =>
    void Promise.resolve()
      .then(() => api.clientPickOutcome(outcome))
      .catch(() => {});
  if (activeChat.kind !== 'new') return null;
  return (
    <>
      {activeChat.skill ? (
        <div className="notice home-skill" data-shape="box" data-level="info">
          <strong>{activeChat.skill.title}</strong>
          {activeChat.skill.description ? <span>{activeChat.skill.description}</span> : null}
          {activeChat.skill.argumentHint ? (
            <span className="meta">Add after the name: {activeChat.skill.argumentHint}</span>
          ) : null}
        </div>
      ) : null}
      {ask ? (
        <ClientAsk clients={clients} options={ask.options} onChoose={ask.choose} onCancel={ask.cancel} />
      ) : null}
      <p className="home-status" role="status" aria-live="polite">
        {status || (placement === 'drawer' ? (actionError ?? '') : '')}
      </p>
      <Composer
        key={`new-${activeChat.key}`}
        initial={activeChat.draft}
        skill={activeChat.skill}
        disabledReason={null}
        autoFocus={true}
        focusSignal={composerFocus}
        attention={null}
        hint={ask ? 'Answer the question above, or Cancel to change your message.' : undefined}
        tools={
          <>
            {/* The one place this chat is filed under: "Client · Project", a client, Auto or No client. It starts from
                Working on (or the chat's own project) and follows Working on until it is picked by hand; a pick
                here never changes Working on. "Chat for", not "Client", so it isn't read as a second Working on. */}
            <span className="scope-field">
              <label className="client-label" htmlFor="client-select">
                Chat for
              </label>
              <SearchSelect
                id="client-select"
                className="client-select"
                value={view.value}
                options={options}
                recentKey="chat-for"
                disabled={busy}
                aria-describedby={setByWhy ? 'client-select-why' : undefined}
                onChange={pickedPlace}
              />
              {setByWhy ? (
                <span className="visually-hidden" id="client-select-why">
                  {setByWhy}
                </span>
              ) : null}
            </span>
          </>
        }
        onSend={async (text, uploadIds) => {
          // "/clear" on Home just empties the box; it is never sent.
          if (isClearCommand(text)) return true;
          if (choice !== AUTO) {
            // Chosen in the select, or set by a to-do or a search result.
            report(byHand ? 'by-hand' : 'preset');
            {
              const client = choice === NONE ? null : choice;
              return send(text, client, uploadIds, projectFor(client));
            }
          }
          // The skill's name alone is not something to read a client from.
          const name = activeChat.skill ? `/${activeChat.skill.name}` : null;
          const message =
            name && (text === name || text.startsWith(`${name} `)) ? text.slice(name.length).trim() : text;
          if (message.trim() === '') {
            report('skill-only');
            return send(text, null, uploadIds, projectFor(null));
          }
          setBusy(true);
          try {
            const timer = setTimeout(() => setStatus('Working out the client…'), STATUS_DELAY_MS);
            // Leaving this chat (or Home) while the guess is out drops it: nothing is sent or shown.
            let gone = false;
            cancelAsk.current = () => {
              gone = true;
              cancelAsk.current = null;
              clearTimeout(timer);
              setStatus('');
              setAsk(null);
              setBusy(false);
            };
            let guess: ClientGuessResponse = { kind: 'ask', options: [] };
            try {
              guess = await api.clientGuess({ text: message.slice(0, GUESS_CHARS) });
            } catch {
              // Any failure is a question with nothing to suggest.
            }
            if (gone) return false;
            cancelAsk.current = null;
            clearTimeout(timer);
            setStatus('');
            if (guess?.kind === 'sure' && listed(guess.client)) {
              // R3: a project the server matched is used only when it is open in the cards and is this client's.
              const guessed = guess.project
                ? cards?.find(
                    (c) =>
                      c.key === guess.project &&
                      c.client === guess.client &&
                      c.space !== 'personal' &&
                      !c.archived &&
                      c.status !== 'done',
                  )
                : undefined;
              return await send(text, guess.client, uploadIds, guessed?.key ?? projectFor(guess.client));
            }
            if (guess?.kind === 'none') return await send(text, null, uploadIds, projectFor(null));
            const options = guess?.kind === 'ask' && Array.isArray(guess.options) ? guess.options : [];
            return await new Promise<boolean>((resolve) => {
              const done = () => {
                cancelAsk.current = null;
                setAsk(null);
              };
              const cancel = () => {
                done();
                report('ask-cancelled');
                resolve(false);
              };
              cancelAsk.current = cancel;
              setAsk({
                options,
                cancel,
                choose: (slug) => {
                  done();
                  report(
                    slug === null ? 'ask-no-client' : options.includes(slug) ? 'ask-suggested' : 'ask-other',
                  );
                  resolve(send(text, slug, uploadIds, projectFor(slug)));
                },
              });
            });
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}
