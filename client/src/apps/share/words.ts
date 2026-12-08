import type {
  CortexShareForFile,
  ShareDocumentWire,
  ShareLinkWire,
  ShareRecipientInput,
} from '../../../../shared/share-contract.ts';
import { dateWords } from '../shared/words.ts';

/** Every word the Share with client screens show (UK English, sentence case). Plan 2026-12-07-share-with-clients, section H. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "3 Dec" from an ISO time, as the day reads in London. Empty when it is not a date. */
export function shortDate(iso: string | null): string {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
    month: 'numeric',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return `${part('day')} ${MONTHS[part('month') - 1]}`;
}

/** A title as it is sent: tabs, line breaks and other control characters (a paste can carry them) become single spaces. */
export function cleanTitle(typed: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is replaced.
  const control = /[\x00-\x1f\x7f-\x9f\u{2028}\u{2029}]+/gu;
  return typed.replace(control, ' ').replace(/\s+/g, ' ').trim();
}

export const SHARE_WORDS = {
  button: 'Share with client',
  sheetTitle: 'Share with client',
  addTitle: 'Add someone',
  // States of the connection (CortexShareState).
  noAddress: 'Add the Toolbox address in Settings first.',
  openSettings: 'Open Settings',
  notConnected:
    "Cortex isn't connected to Toolbox yet. Connect it once, then you can share files with clients.",
  connect: 'Connect to Toolbox',
  reconnect:
    'Your Toolbox connection was made before sharing was added. Connect it again to share files with clients.',
  connectAgain: 'Connect again to share',
  connecting: 'Finish connecting in the Toolbox window, then press Check again.',
  checkAgain: 'Check again',
  connectFailed: "Couldn't start the connection. Try again.",
  off: "Sharing isn't switched on in Toolbox yet.",
  unreachable: "Cortex couldn't reach Toolbox. Check your connection and try again.",
  tryAgain: 'Try again',
  loadFailed: "Couldn't check sharing for this file.",
  // The form.
  titleLabel: 'Title the client sees',
  titleHint: 'Shown in the email subject and at the top of the page they open.',
  titleNeeded: 'Give the document a title.',
  who: 'Who should get it?',
  noContacts: 'No contacts were found for this client. Add an address below.',
  mainContact: 'Main contact',
  addGroup: 'Someone not listed',
  addressLabel: 'Add another address',
  alreadyHas: 'Already has the link',
  changedInViewer: 'Open it in Files to update the shared copy first.',
  couldntCopy: "Couldn't copy",
  nameLabel: 'Name (optional)',
  addAddress: 'Add address',
  badAddress: "That doesn't look like an email address.",
  tooMany: 'You can send to 5 people at a time.',
  rightPerson: (client: string) => `This is the right person at ${client}`,
  rightPersonNeeded: 'Tick the box to confirm this is the right person, then send.',
  noOne: 'Choose at least one person.',
  message: 'Message (optional)',
  messageHint: 'Shown in the email. Plain text only.',
  messageCount: (n: number, max: number) =>
    `${n.toLocaleString('en-GB')} of ${max.toLocaleString('en-GB')} characters`,
  expiry: 'Link works for',
  expiryDays: (n: number) => `${n} days`,
  allowResponse: 'They can approve or ask for changes',
  anyoneWithLink: 'Anyone with the link can view it.',
  send: 'Send',
  sending: 'Sending',
  // While waiting. Cortex cannot see which step Toolbox is on, so these never name one step as the current one.
  waitSend: 'Preparing the file and emailing the link.',
  waitAdd: 'Emailing the link.',
  waitUpdate: 'Updating the shared copy.',
  waitStill: 'Still working. This usually takes about 20 seconds.',
  waitLong: 'Taking longer than usual. Keep this open; it can take up to a minute.',
  cancel: 'Cancel',
  discardLabel: 'Discard your changes',
  discardText: 'Discard your changes?',
  discardAction: 'Discard changes',
  keepEditing: 'Keep editing',
  removeAddress: (email: string) => `Remove ${email}`,
  // After sending.
  sent: 'Sent',
  done: 'Done',
  emailSent: 'Email sent',
  emailPending: 'Sending the email',
  emailFailed: "The email didn't send. Copy the link and send it yourself.",
  copyLink: 'Copy link',
  copying: 'Copying',
  /** The browser refused the copy: the link is held for a minute and a second press copies it at once. */
  pressAgain: 'Press again to copy',
  linkReady: 'Link ready. Press the button again to copy.',
  /** The link arrived but the browser would not copy it, twice. */
  copyRefused: "Couldn't copy the link. Try again.",
  copiedLink: 'Link copied',
  copyFailed: "Couldn't get the link. Try again.",
  sendFailed: 'Something went wrong. Please try again.',
  // The section.
  section: 'Shared with client',
  refresh: 'Refresh',
  refreshing: 'Refreshing',
  notOpened: 'Not opened yet',
  switchedOff: 'Switched off',
  sendAgain: 'Send again',
  sendingAgain: 'Sending again',
  switchOff: 'Switch off',
  switchingOff: 'Switching off',
  switchOffAsk: (who: string) => `Switch off the link for ${who}? They won't be able to open it any more.`,
  switchOffLabel: 'Switch off this link',
  keepLink: 'Keep link',
  addSomeone: 'Add someone',
  changed: 'This file has changed since you shared it.',
  tellThem: 'Tell them it has changed',
  updateCopy: 'Update shared copy',
  updating: 'Updating',
  stop: 'Stop sharing',
  stopping: 'Stopping',
  stopAsk: (title: string) => `Stop sharing ${title}? Every link to it stops working.`,
  keepSharing: 'Keep sharing',
  addSomeoneButton: 'Add someone',
  earlierCopy: 'on an earlier copy',
  // Announcements.
  announceSentAgain: (who: string) => `Email sent again to ${who}.`,
  announceOff: (who: string) => `Link for ${who} switched off.`,
  announceStopped: 'Sharing stopped.',
  announceUpdated: 'The shared copy was updated.',
  announceAdded: 'Added.',
  announceRefreshed: 'Refreshed.',
  // Marks on file rows.
  mark: { shared: 'Shared', approved: 'Approved', changes: 'Changes asked' },
} as const;

/** "Sam Jones", or the address when there is no name. */
export function whoWords(r: { name: string | null; email: string }): string {
  return r.name?.trim() || r.email;
}

/** The plain line under the form: "Sends a link to view X to Sam Jones and 1 other. Anyone with the link can view it." */
export function summaryLine(title: string, recipients: readonly ShareRecipientInput[]): string {
  if (recipients.length === 0) return '';
  const first = whoWords({ name: recipients[0]?.name ?? null, email: recipients[0]?.email ?? '' });
  const rest = recipients.length - 1;
  const who = rest === 0 ? first : `${first} and ${rest} ${rest === 1 ? 'other' : 'others'}`;
  return `Sends a link to view ${title} to ${who}. ${SHARE_WORDS.anyoneWithLink}`;
}

/** The latest answer counts as Approved or Changes asked only for the copy the client can see now (O10). */
export function answerIsCurrent(link: ShareLinkWire, doc: ShareDocumentWire): boolean {
  return link.response !== null && link.response.version === doc.version;
}

/** "Sent 3 Dec", or what is happening to the email. */
export function sentWords(link: ShareLinkWire): string {
  if (link.emailState === 'failed') return SHARE_WORDS.emailFailed;
  if (link.emailState === 'pending' || link.emailState === 'sending') return SHARE_WORDS.emailPending;
  const when = shortDate(link.sentAt);
  return when ? `Sent ${when}` : SHARE_WORDS.emailSent;
}

/** "Opened 4 Dec" or "Not opened yet". */
export function openedWords(link: ShareLinkWire): string {
  const when = shortDate(link.lastOpenedAt ?? link.firstOpenedAt);
  return when ? `Opened ${when}` : SHARE_WORDS.notOpened;
}

/** The latest answer in words, or null: "Approved by Sam Jones, 5 Dec" / "Asked for changes, 5 Dec", with "on an earlier copy" when it was given on an older version. */
export function answerWords(link: ShareLinkWire, doc: ShareDocumentWire): string | null {
  const r = link.response;
  if (!r) return null;
  const when = shortDate(r.at);
  const base =
    r.decision === 'approved'
      ? `Approved by ${r.name.trim() || 'the client'}, ${when}`
      : `Asked for changes, ${when}`;
  return answerIsCurrent(link, doc) ? base : `${base}, ${SHARE_WORDS.earlierCopy}`;
}

/** Where a document stands: when its link stops working, or when it ended. */
export function documentLine(doc: ShareDocumentWire): string {
  const date = dateWords(doc.expiresAt);
  if (doc.status === 'stopped') return 'Sharing was stopped.';
  if (doc.status === 'expired') return `The link stopped working on ${date}.`;
  return `The link stops working on ${date}.`;
}

/** The file's live share (not stopped, not expired), or null: the one Add someone adds to. */
export function liveShare(data: CortexShareForFile | null): ShareDocumentWire | null {
  return data?.shares.find((d) => !ended(d)) ?? null;
}

/** True for a document that is over. */
export function ended(doc: ShareDocumentWire): boolean {
  return doc.status === 'stopped' || doc.status === 'expired';
}
