import { dateWords } from './words.ts';

/** A list row's "when it last changed" cell, shared by documents and pictures (hidden on a narrow sheet by `library.css`). */
export function DateCell({ modified }: { modified: string }) {
  return (
    <span className="doc-col doc-date">
      <span className="visually-hidden">Changed </span>
      {dateWords(modified)}
    </span>
  );
}
