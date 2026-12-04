/** A key figure from a chat summary, split for a stat tile: a small label and a bold value. */
export interface FigureParts {
  label: string;
  value: string;
  /** Too long for the big stat size (more than LONG_VALUE characters): the tile shows it at body size. */
  long: boolean;
  /** "12 pages": the number reads first, then its words (the label), so the tile shows the value on top. */
  valueFirst: boolean;
}

export const LONG_VALUE = 16;
const LABEL_MAX = 40;
const NUMBER = String.raw`[£$€]?[-+−]?[£$€]?\d`;
// "Budget: £4,000": a colon followed by a space, so "14:05" and "https://…" stay whole.
const LABELLED = /^([^:]+?):\s+(\S.*)$/;
// "Conversion 2.1% to 2.9%": words with no digits, then everything from the first number on.
const WORDS_THEN_NUMBER = new RegExp(`^(\\D+?)\\s+(${NUMBER}.*)$`);
// "12 pages", "£1,200 saved", "35% more": a number, then words with no digits (so "3 of 5 pages" stays whole).
const NUMBER_THEN_WORDS = new RegExp(`^(${NUMBER}[\\d,.]*(?:%|[kKmM]|bn)?)\\s+(\\D+)$`);

/**
 * One rule, in order: "Label: value" (label up to 40 characters); else words then a number (words up to 40
 * characters, no digits) are label and value; else a number then words with no digits are value and label, value
 * first; else the whole text is the value with no label.
 */
export function splitFigure(text: string): FigureParts {
  const t = text.replace(/\s+/g, ' ').trim();
  const parts = (label: string, value: string, valueFirst = false): FigureParts => ({
    label,
    value,
    long: value.length > LONG_VALUE,
    valueFirst,
  });
  const labelled = LABELLED.exec(t);
  if (labelled?.[1] && labelled[2] && labelled[1].trim().length <= LABEL_MAX)
    return parts(labelled[1].trim(), labelled[2]);
  const named = WORDS_THEN_NUMBER.exec(t);
  if (named?.[1] && named[2] && named[1].length <= LABEL_MAX && /\p{L}/u.test(named[1]))
    return parts(named[1], named[2]);
  const counted = NUMBER_THEN_WORDS.exec(t);
  if (counted?.[1] && counted[2]) return parts(counted[2], counted[1], true);
  return parts('', t);
}
