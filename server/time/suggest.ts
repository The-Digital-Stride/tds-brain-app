/**
 * My day, "Suggest from chat" (plan decision 33): the prompt the side copy of an entry's chat gets, and the
 * defensive reading of Claude's answer. Pure.
 *
 * The suggestion is only an answer to the screen: it is never stored in the draft, written under the data
 * folder, logged or sent to Toolbox. It reaches the day only if the person saves it as the description.
 */
import { SUGGESTION_MAX_CHARS } from '../../shared/time-contract.ts';
import { oneLine } from './chat-titles.ts';

const LONDON = 'Europe/London';
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: LONDON,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const dayWords = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export interface SuggestPromptInput {
  /** YYYY-MM-DD, the London day. */
  workDate: string;
  /** ISO instant the entry starts, or null when it has no clock time. */
  startAt: string | null;
  minutes: number;
}

/** "09:00" to "09:45" in London time, or null when the entry has no clock time. */
function span(i: SuggestPromptInput): { from: string; to: string } | null {
  if (!i.startAt) return null;
  const t = Date.parse(i.startAt);
  if (!Number.isFinite(t)) return null;
  return { from: clock.format(new Date(t)), to: clock.format(new Date(t + i.minutes * 60_000)) };
}

/** The one user message the side copy of the chat gets. */
export function buildSuggestPrompt(i: SuggestPromptInput): string {
  const day = dayWords.format(new Date(`${i.workDate}T00:00:00Z`)).replace(',', '');
  const w = span(i);
  const when = w ? `between ${w.from} and ${w.to} (London time) on ${day}` : `on ${day}`;
  return [
    `This is a request from the TDS Cortex app, not a message from the person. They are filling in their timesheet and want a one-line description of the work done in this chat ${when}.`,
    'Do not use any tools, and do not save, send or change anything. Answer from this chat alone. If you cannot tell which part of the chat was in that time, describe the main work in it.',
    `Reply with that one line only: what was done, in the past tense, in plain UK English, at most ${SUGGESTION_MAX_CHARS} characters. No greeting, no quotation marks, no label before it.`,
    "Leave out the names of the client's contacts and any personal details. Do not mention Claude or AI.",
  ].join('\n');
}

/** Wrapping marks a model sometimes adds despite the prompt: list bullets, bold, quotes, a label. */
const LEAD = /^(?:[-*•]\s+|#+\s+|\*\*|description:\s*)/i;
const QUOTES = /^["'“”‘’`]+|["'“”‘’`]+$/g;
const TRAILING = /[\s,;:–—-]+$/;

/**
 * Claude's answer as a suggestion: the first line with any words, control and bidi characters stripped,
 * bullets, bold and quotes taken off, trimmed and cut to SUGGESTION_MAX_CHARS on a word boundary. Null for
 * an answer with nothing left.
 */
export function parseSuggestion(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const first = text.split(/\r\n|\r|\n|\u2028|\u2029/).find((line) => oneLine(line) !== '');
  if (first === undefined) return null;
  let line = oneLine(first);
  for (let i = 0; i < 5; i++) {
    const before = line;
    line = line.replace(LEAD, '').replace(/\*\*$/, '').replace(QUOTES, '').trim();
    if (line === before) break;
  }
  const chars = Array.from(line);
  if (chars.length > SUGGESTION_MAX_CHARS) {
    const head = chars.slice(0, SUGGESTION_MAX_CHARS + 1).join('');
    const space = head.lastIndexOf(' ');
    line = space > 0 ? head.slice(0, space) : chars.slice(0, SUGGESTION_MAX_CHARS).join('');
    line = line.replace(TRAILING, '');
  }
  line = line.trim();
  return line === '' ? null : line;
}
