import type { TimerReason, TimerState } from '../../../shared/time-contract.ts';
import { TIMER_LONG_MINUTES } from '../../../shared/time-contract.ts';

/** Elapsed milliseconds as H:MM:SS (never negative: a clock a little behind the server's shows 0:00:00). */
export function clockWords(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const minutesWords = (n: number): string => `${n} ${n === 1 ? 'minute' : 'minutes'}`;

/** Why the stop asked, in plain words. */
export function askReasons(reasons: TimerReason[]): string {
  const parts: string[] = [];
  if (reasons.includes('long')) parts.push(`it ran for more than ${TIMER_LONG_MINUTES / 60} hours`);
  if (reasons.includes('slept')) parts.push('your Mac may have been asleep');
  if (reasons.includes('refused')) parts.push('it could not be saved as it stood');
  const asking = parts.length === 0 ? '' : ` Cortex is asking because ${parts.join(' and ')}.`;
  // Part of a refused stop may already be in My day: say so, so a discard or shorten isn't misread.
  return reasons.includes('refused')
    ? `${asking} Some of this time may already be in My day, so check it there.`
    : asking;
}

/** The bar's name for what the timer is for. */
export function timerLabel(t: TimerState): string {
  return t.state === 'idle' ? '' : t.label;
}

export const SHORTEN_ERROR = (max: number): string => `Enter a whole number from 1 to ${max}.`;
