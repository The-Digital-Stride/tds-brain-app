import { useEffect, useRef, useState } from 'react';
import {
  ADS_DRAFT_CHANGE_CAPABILITY,
  ADS_ERROR_MESSAGES,
  ADS_NOTE_MAX,
  type ClientApprovals,
  type ProposalSummary,
} from '../../../../shared/ads-contract.ts';
import { api } from '../../api.ts';
import { Markdown } from '../../markdown.tsx';
import { Confirm } from '../../shell/Confirm.tsx';
import { Icon } from '../../shell/Icon.tsx';
import { useDesk, useShell } from '../../shell/ShellProvider.tsx';
import { StateNote } from '../../shell/StateNote.tsx';
import { FULL_WIDTH_AT, useLayerWidth } from '../../shell/useLayerWidth.ts';
import { useStore } from '../../store.tsx';
import { StatusBadge } from './Approvals.tsx';
import { type RunOptions, useAdsRunner } from './actions.ts';
import { useRestoreFocus } from './focus.ts';
import { adStore, applyReply, findProposal, proposalKey, useAd } from './store.ts';
import { useUnsavedWork } from './unsaved.ts';
import { adsErrorText, isWaiting, personName, proposalFacts } from './words.ts';

type Ask = 'approve' | 'reject' | 'apply' | null;

/** The line shown instead of every button when Ad Manager would act in someone else's name. */
export const identityLine = (_name?: string | null) =>
  `Cortex and the Brain disagree about who you are on this Mac, so changes are switched off. Ask whoever set up this Mac to check the name it signs work with.`;

function LastResult() {
  const { last } = useAd();
  const { openChat } = useStore();
  const { dispatch, modes } = useShell();
  const [showOutput, setShowOutput] = useState(false);
  if (!last) return null;
  return (
    <div className="am-last">
      <p>
        <strong>Last result: </strong>
        <code>{last.id}</code> {last.text}
      </p>
      <div className="am-actions">
        {last.output ? (
          <button
            type="button"
            className="btn"
            data-size="small"
            aria-expanded={showOutput}
            onClick={() => setShowOutput(!showOutput)}
          >
            {showOutput ? 'Hide output' : 'Show output'}
          </button>
        ) : null}
        {last.chatId ? (
          <button
            type="button"
            className="btn"
            data-size="small"
            onClick={() => {
              // A floating panel would sit over the chat drawer, so it closes first (a pushing one stays beside it).
              if (modes.panelOverlays) dispatch({ type: 'set-panel', open: false });
              openChat(last.chatId as string, { in: 'drawer' });
            }}
          >
            Open chat
          </button>
        ) : null}
        <button
          type="button"
          className="btn"
          data-variant="quiet"
          data-size="small"
          onClick={() => adStore.set({ last: null })}
        >
          Dismiss
        </button>
      </div>
      {showOutput && last.output ? <pre className="am-output">{last.output}</pre> : null}
    </div>
  );
}

function Actions({ client, p }: { client: ClientApprovals; p: ProposalSummary }) {
  const { ads } = useStore();
  const { busy, unknownApply, approvals } = useAd();
  const run = useAdsRunner();
  const [ask, setAsk] = useState<Ask>(null);
  const [note, setNote] = useState('');
  const [who, setWho] = useState('');
  const [decided, setDecided] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const whoBox = useRef<HTMLInputElement>(null);
  const decidedBox = useRef<HTMLInputElement>(null);
  const key = proposalKey(client.slug, p.id);
  useRestoreFocus(ask, () => document.querySelector<HTMLElement>('.am-title'));
  const typed = note.trim() !== '' || who.trim() !== '' || decided.trim() !== '';
  // The shell holds a close, or another proposal, until this is answered; Discard empties the boxes.
  useUnsavedWork(typed, () => {
    setNote('');
    setWho('');
    setDecided('');
  });
  const f = p.flags;
  const canDraft = (ads?.features ?? []).includes(ADS_DRAFT_CHANGE_CAPABILITY);
  const isBusy = busy !== null;
  const inflight = f.inflight === true || unknownApply.includes(key);

  if (ads && ads.sameIdentity === false)
    return (
      <p className="notice" data-level="info" data-shape="box">
        {identityLine(ads.me?.name)}
      </p>
    );

  const base = { client: client.slug, id: p.id };
  const need = (value: string, box: { current: { focus: () => void } | null }, text: string): boolean => {
    if (value.trim()) {
      setHint(null);
      return true;
    }
    setHint(text);
    box.current?.focus();
    return false;
  };
  // The question goes as the work starts, so the button behind it can show it is busy.
  const runAsk = (o: RunOptions) => {
    setAsk(null);
    return run(o);
  };
  const guard = { 'aria-disabled': isBusy || undefined } as const;
  const press = (fn: () => void) => () => {
    if (!isBusy) fn();
  };
  const done = (ok: boolean) => {
    setAsk(null);
    if (ok) {
      setNote('');
      setWho('');
      setDecided('');
    }
  };

  const clearInflight = async () => {
    try {
      await api.adsClearInflight(client.slug, p.id);
      adStore.set({ unknownApply: adStore.get().unknownApply.filter((k) => k !== key) });
      const full = await api.adsProposal(client.slug, p.id);
      applyReply(client.slug, p.id, { proposal: full, message: '' }, false);
    } catch (err) {
      adStore.set({ last: { client: client.slug, id: p.id, ok: false, text: adsErrorText(err) } });
    }
  };

  if (ask === 'approve')
    return (
      <Confirm
        label="Approve this proposal"
        text={`Approve ${p.id}? ${p.fm.title}`}
        action="Approve"
        variant="primary"
        busy={isBusy}
        onCancel={() => setAsk(null)}
        onConfirm={() =>
          void runAsk({
            ...base,
            label: 'Approving',
            advance: true,
            call: () => api.adsChange('decide', { ...base, action: 'approve' }),
          }).then(done)
        }
      />
    );
  if (ask === 'reject')
    return (
      <Confirm
        label="Reject this proposal"
        text={`Reject ${p.id}? Your note goes with it.`}
        action="Reject"
        variant="danger"
        busy={isBusy}
        onCancel={() => setAsk(null)}
        onConfirm={() =>
          void runAsk({
            ...base,
            label: 'Rejecting',
            advance: true,
            call: () => api.adsChange('decide', { ...base, action: 'reject', note: note.trim() }),
          }).then(done)
        }
      />
    );
  if (ask === 'apply')
    return (
      <Confirm
        label="Apply this change to the live account"
        text={`Apply ${p.id} to the live account? This writes to Google Ads from this Mac, and Cortex can't undo it.`}
        action="Apply now"
        variant="primary"
        busy={isBusy}
        onCancel={() => setAsk(null)}
        onConfirm={() =>
          void runAsk({
            ...base,
            label: 'Applying',
            apply: true,
            call: () => api.adsChange('apply', { ...base, confirmed: true }),
          }).then(done)
        }
      />
    );

  const applying = busy === `apply:${p.id}`;
  const anyAction =
    f.canDecide ||
    f.canDryRun ||
    f.canApply ||
    f.canClientDraft ||
    f.canRecordClientApproval ||
    f.canRecordDecision ||
    inflight;
  const hintId = `am-hint-${p.id}`;
  return (
    <div className="am-act">
      {inflight ? (
        <div className="notice" data-level="warn" data-shape="box">
          <p>{ADS_ERROR_MESSAGES['unknown-outcome']}</p>
          <button type="button" className="btn" data-size="small" onClick={() => void clearInflight()}>
            I've checked the account
          </button>
        </div>
      ) : null}
      {f.canDecide ? (
        <label className="form-field">
          <span className="label">Reason or note (needed to reject or request changes)</span>
          <textarea
            ref={noteBox}
            className="field"
            rows={3}
            maxLength={ADS_NOTE_MAX}
            value={note}
            aria-invalid={hint ? true : undefined}
            aria-describedby={hint ? hintId : undefined}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      ) : null}
      {f.canRecordDecision ? (
        <label className="form-field">
          <span className="label">What was decided</span>
          <input
            ref={decidedBox}
            className="field"
            maxLength={ADS_NOTE_MAX}
            value={decided}
            aria-invalid={hint ? true : undefined}
            aria-describedby={hint ? hintId : undefined}
            onChange={(e) => setDecided(e.target.value)}
          />
        </label>
      ) : null}
      {f.canRecordClientApproval ? (
        <label className="form-field">
          <span className="label">Who at the client said yes, and how</span>
          <input
            ref={whoBox}
            className="field"
            maxLength={ADS_NOTE_MAX}
            placeholder="For example: Mark, email 29 Oct"
            value={who}
            aria-invalid={hint ? true : undefined}
            aria-describedby={hint ? hintId : undefined}
            onChange={(e) => setWho(e.target.value)}
          />
        </label>
      ) : null}
      {hint ? (
        <p className="error" id={hintId} role="alert">
          {hint}
        </p>
      ) : null}
      <div className="am-actions">
        {f.canDecide ? (
          <>
            <button
              type="button"
              className="btn"
              data-variant="primary"
              data-size="small"
              {...guard}
              data-am-opener="approve"
              onClick={press(() => setAsk('approve'))}
            >
              Approve
            </button>
            <button
              type="button"
              className="btn"
              data-size="small"
              {...guard}
              onClick={press(() => {
                if (!need(note, noteBox, 'Write what to change first. A note is needed to request changes.'))
                  return;
                void run({
                  ...base,
                  label: 'Requesting changes',
                  advance: true,
                  revise: true,
                  call: () =>
                    api.adsChange('decide', { ...base, action: 'request-changes', note: note.trim() }),
                }).then(done);
              })}
            >
              Request changes
            </button>
            <button
              type="button"
              className="btn"
              data-size="small"
              {...guard}
              data-am-opener="reject"
              onClick={press(() => {
                if (need(note, noteBox, 'Say why first. A note is needed to reject.')) setAsk('reject');
              })}
            >
              Reject
            </button>
          </>
        ) : null}
        {f.canDryRun ? (
          <button
            type="button"
            className="btn"
            data-size="small"
            {...guard}
            onClick={press(
              () => void run({ ...base, label: 'Dry run', call: () => api.adsChange('dry-run', base) }),
            )}
          >
            Dry run
          </button>
        ) : null}
        {f.canClientDraft ? (
          <button
            type="button"
            className="btn"
            data-size="small"
            {...guard}
            onClick={press(
              () => void run({ ...base, label: 'Drafting', call: () => api.adsChange('client-draft', base) }),
            )}
          >
            Draft the client email
          </button>
        ) : null}
        {f.canRecordClientApproval ? (
          <button
            type="button"
            className="btn"
            data-variant="primary"
            data-size="small"
            {...guard}
            onClick={press(() => {
              if (!need(who, whoBox, 'Say who at the client agreed, and how.')) return;
              void run({
                ...base,
                label: 'Recording',
                call: () => api.adsChange('client-approved', { ...base, who: who.trim() }),
              }).then(done);
            })}
          >
            Record client approval
          </button>
        ) : null}
        {f.canApply && !inflight ? (
          <button
            type="button"
            className="btn"
            data-variant="primary"
            data-size="small"
            {...guard}
            data-am-opener="apply"
            onClick={press(() => setAsk('apply'))}
          >
            {applying ? 'Applying' : 'Apply now'}
          </button>
        ) : null}
        {f.canRecordDecision ? (
          <button
            type="button"
            className="btn"
            data-variant="primary"
            data-size="small"
            {...guard}
            onClick={press(() => {
              if (!need(decided, decidedBox, 'Write what was decided first.')) return;
              void run({
                ...base,
                label: 'Recording',
                call: () => api.adsChange('decided', { ...base, note: decided.trim() }),
              }).then(done);
            })}
          >
            Record decision
          </button>
        ) : null}
        {f.canRecordDecision && canDraft ? (
          <button
            type="button"
            className="btn"
            data-size="small"
            {...guard}
            onClick={press(() => {
              if (!need(decided, decidedBox, 'Write what was decided first.')) return;
              void run({
                ...base,
                label: 'Recording',
                draft: true,
                call: () => api.adsChange('decided', { ...base, note: decided.trim(), draftChange: true }),
              }).then(done);
            })}
          >
            Record and draft the change
          </button>
        ) : null}
      </div>
      {busy ? (
        <p className="notice" data-level="info" data-shape="box">
          {applying ? 'Applying to Google Ads. This can take a few minutes. Please wait.' : 'Working…'}
        </p>
      ) : null}
      {!anyAction ? (
        <p className="notice" data-level="info" data-shape="box">
          {client.mine
            ? 'Nothing to do here from Cortex. It was applied by hand or by a script.'
            : `Waiting for ${personName(client.reviewer || client.owner, approvals?.people) || 'the reviewer'}.`}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Where the chosen proposal sits among its account's open ones, and the step to the one before or after. Previous and
 * Next follow the page's order: waiting for a decision, then approved and ready to apply. A step over typed text asks
 * first, through the shell's panel hold ("Discard your changes?").
 */
function useProposalNav() {
  const { approvals, selected } = useAd();
  const { guardPanel } = useShell();
  const found = findProposal(approvals, selected);
  const order = found
    ? [...found.client.open.filter(isWaiting), ...found.client.open.filter((x) => !isWaiting(x))]
    : [];
  const at = found ? order.findIndex((x) => x.id === found.proposal.id) : -1;
  const step = (by: -1 | 1) => {
    const to = order[at + by];
    // At either end the button is aria-disabled but still pressable: nothing to step to, so nothing to ask.
    if (!found || at < 0 || !to) return;
    const slug = found.client.slug;
    guardPanel(() => adStore.set({ selected: { client: slug, id: to.id }, panelMode: 'proposal' }));
  };
  return { found, order, at, step };
}

/**
 * The proposal drawer's header (the dock's head, plan 2026-11-30): the proposal's title as the heading, "Proposal 3 of
 * 8 · Acme Heating" under it, then Full width, Previous and Next. Close is the dock's own, last.
 */
export function ProposalHead() {
  const { found, order, at, step } = useProposalNav();
  const { state, setPanelStep } = useShell();
  const { width: windowWidth } = useDesk();
  const layer = useLayerWidth('panel');
  const stepRef = useRef(step);
  stepRef.current = step;
  const steps = order.length > 1 && at >= 0;
  // P and N reach the step through the shell's one key listener, only while there is somewhere to step.
  useEffect(() => {
    if (!steps || !setPanelStep) return;
    setPanelStep((dir) => stepRef.current(dir));
    return () => setPanelStep(null);
  }, [steps, setPanelStep]);
  const keys = state.singleKeys;
  const full = layer.width >= layer.max;
  const sub = found
    ? [at >= 0 ? `Proposal ${at + 1} of ${order.length}` : 'Proposal', found.client.name].join(' · ')
    : '';
  return (
    <>
      <div className="am-head-name">
        <h2 className="am-title" tabIndex={-1}>
          {found ? found.proposal.fm.title : 'Proposal'}
        </h2>
        {sub ? <p className="am-head-sub">{sub}</p> : null}
        {/* Said once per step, without moving focus off the button that was pressed. */}
        <span className="visually-hidden" aria-live="polite">
          {found && steps ? `Proposal ${at + 1} of ${order.length}, ${found.proposal.fm.title}` : ''}
        </span>
      </div>
      {/* Wider in one press, for those who don't drag (WCAG 2.5.7); press again for the usual width. */}
      {layer.resizable && windowWidth > FULL_WIDTH_AT ? (
        <button
          type="button"
          className="icon-btn"
          aria-label="Full width"
          data-tip={full ? 'Usual width' : 'Full width'}
          aria-pressed={full}
          onClick={() => layer.commit(full ? null : layer.max)}
        >
          <Icon name="wide" size={18} />
        </button>
      ) : null}
      {steps ? (
        <>
          <button
            type="button"
            className="icon-btn"
            aria-label="Previous proposal"
            data-tip={keys ? 'Previous proposal (P)' : 'Previous proposal'}
            aria-keyshortcuts={keys ? 'P' : undefined}
            aria-disabled={at === 0 || undefined}
            onClick={() => step(-1)}
          >
            <Icon name="up" size={18} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Next proposal"
            data-tip={keys ? 'Next proposal (N)' : 'Next proposal'}
            aria-keyshortcuts={keys ? 'N' : undefined}
            aria-disabled={at === order.length - 1 || undefined}
            onClick={() => step(1)}
          >
            <Icon name="chevron" size={18} />
          </button>
        </>
      ) : null}
    </>
  );
}

/**
 * The proposal drawer's body (Ads Manager's right panel, which floats as a wide drawer: `panelFloats`). The full text
 * is the main column, the facts a strip beside it (under it when the drawer is narrow), and the decision buttons stay
 * in view at the foot. The title, the count and Previous / Next are in the header (`ProposalHead`).
 */
export function ProposalPanel() {
  const { approvals, full, last, busy, focusTitle, account } = useAd();
  const { dispatch, panelHold } = useShell();
  const { found } = useProposalNav();
  const key = found ? proposalKey(found.client.slug, found.proposal.id) : '';
  // After a decision the next proposal replaces this one and the button that was pressed is gone: the heading
  // takes focus, so it doesn't drop to the page.
  const seen = useRef(key);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    const a = document.activeElement;
    if (!a || a === document.body) document.querySelector<HTMLElement>('.am-title')?.focus();
  }, [key]);
  // Details was pressed: say where the details are by moving focus to the title (the panel may only just have opened).
  useEffect(() => {
    if (!focusTitle || !key) return;
    const title = document.querySelector<HTMLElement>('.am-title');
    if (!title) return;
    title.focus();
    adStore.set({ focusTitle: false });
  }, [focusTitle, key]);
  // The full text is what people read, so it loads as soon as the proposal shows.
  const slug = found?.client.slug;
  const id = found?.proposal.id;
  const loaded = key ? full[key] !== undefined : true;
  // A failed read says so in place of the text, with Try again (`attempt` runs it again); it never replaces the last
  // decision's result line at the foot.
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the read for "Try again".
  useEffect(() => {
    if (!slug || !id || loaded) return;
    let live = true;
    const k = proposalKey(slug, id);
    setFailed(null);
    api
      .adsProposal(slug, id)
      .then((r) => {
        if (live) adStore.set({ full: { ...adStore.get().full, [k]: r } });
      })
      .catch((err) => {
        if (live) setFailed({ key: k, text: adsErrorText(err) });
      });
    return () => {
      live = false;
    };
  }, [slug, id, loaded, attempt]);
  // One status region for the whole panel, always mounted, so each result is announced once.
  const spoken = busy
    ? busy.startsWith('apply:')
      ? 'Applying to Google Ads. This can take a few minutes.'
      : 'Working'
    : last
      ? `${last.id}: ${last.text}`
      : '';
  const region = (
    <p className="visually-hidden" role="status">
      {spoken}
    </p>
  );
  if (!found) {
    // Every proposal of the account is decided: say so, rather than asking for a choice there is none to make.
    const none = approvals?.clients.find((c) => c.slug === account)?.open.length === 0;
    return (
      <div className="am-panel am-drawer-empty">
        {region}
        <p className="dock-empty">
          {none ? 'Nothing left to decide.' : 'Choose a proposal to see its details.'}
        </p>
        <LastResult />
      </div>
    );
  }
  const { client, proposal: p } = found;
  const text = full[key];
  const facts = proposalFacts(text ?? p, undefined, approvals?.people);
  return (
    <div className="drawer-split am-drawer">
      {region}
      {/* What the shell held back (a close, a step, another proposal) asks here, above the proposal. */}
      {panelHold.asking ? (
        <div className="am-drawer-ask">
          <Confirm
            label="Discard your changes"
            text="Discard your changes?"
            action="Discard changes"
            safe="Keep editing"
            variant="danger"
            busy={false}
            onConfirm={() => dispatch({ type: 'discard-panel' })}
            onCancel={() => dispatch({ type: 'keep-panel' })}
          />
        </div>
      ) : null}
      <div className="drawer-scroll am-drawer-scroll">
        <div className="am-read">
          <div className="am-read-main">
            {text ? (
              <div className="am-read-text">
                <Markdown text={text.body} />
              </div>
            ) : failed?.key === key ? (
              <StateNote kind="error" onRetry={() => setAttempt((n) => n + 1)}>
                {`Couldn't load the proposal's text. ${failed.text}`}
              </StateNote>
            ) : (
              <StateNote kind="loading" />
            )}
          </div>
          <dl className="am-prop-facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd data-warn={k === 'Warnings' ? 'true' : undefined}>
                  {k === 'Status' ? <StatusBadge status={p.fm.status} /> : v}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      {/* The decision stays in view under a long proposal (Actions rule 6). */}
      <div className="am-drawer-foot">
        <Actions key={key} client={client} p={p} />
        <LastResult />
      </div>
    </div>
  );
}
