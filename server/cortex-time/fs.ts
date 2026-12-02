import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The file operations the install and its state need. Sync and small, so tests pass a map-backed fake. */
export interface CortexTimeFs {
  exists(path: string): boolean;
  mkdir(path: string): void;
  rm(path: string): void;
  rename(from: string, to: string): void;
  /** Throws when the file is missing. */
  readFile(path: string): string;
  /** Writes the whole file; the folder exists. */
  writeFile(path: string, text: string): void;
}

export const realFs: CortexTimeFs = {
  exists: (p) => existsSync(p),
  mkdir: (p) => void mkdirSync(p, { recursive: true }),
  rm: (p) => rmSync(p, { recursive: true, force: true }),
  rename: (a, b) => renameSync(a, b),
  readFile: (p) => readFileSync(p, 'utf8'),
  writeFile: (p, text) => writeFileSync(p, text),
};

/** A temporary file, then a rename, so a reader or a crash never sees half a file. */
export function writeAtomic(fs: CortexTimeFs, path: string, text: string): void {
  fs.mkdir(dirname(path));
  const temp = `${path}.${process.pid}.tmp`;
  fs.writeFile(temp, text);
  fs.rename(temp, path);
}
