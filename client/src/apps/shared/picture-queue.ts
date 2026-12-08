/**
 * Pictures a helper program draws (a web page in a hidden Chrome, a PDF or Office file in Quick Look) can take
 * about a second each, and the server draws web pages one at a time. A browser keeps only six connections open
 * to the app, so a folder of pages nobody has opened yet would fill all six with picture requests, and
 * everything else the app asks for (opening a file, the sync status, a save) would wait behind them. This
 * queue lets two such pictures load at a time, so four connections stay free. Pictures of images are not
 * queued: they are quick.
 */
export const DRAWN_PICTURES_AT_ONCE = 2;

export interface PictureTurn {
  /** True until its turn comes. */
  waiting(): boolean;
  /** Gives the turn up: leaves the queue, or lets the next picture start. Safe to call twice. */
  release(): void;
}

let loading = 0;
const queue: (() => void)[] = [];

function startNext(): void {
  while (loading < DRAWN_PICTURES_AT_ONCE) {
    const start = queue.shift();
    if (!start) return;
    start();
  }
}

/**
 * Calls `onTurn` once, when this picture may start loading: now, or when one ahead of it is released. `first`
 * puts it at the head of the queue: the picture a person has just asked for (a file's details) should not wait
 * behind a folder of tiles. It never interrupts a picture that is already loading.
 */
export function queuePicture(onTurn: () => void, first = false): PictureTurn {
  let state: 'waiting' | 'loading' | 'done' = 'waiting';
  const start = () => {
    state = 'loading';
    loading++;
    onTurn();
  };
  if (first) queue.unshift(start);
  else queue.push(start);
  startNext();
  return {
    waiting: () => state === 'waiting',
    release() {
      const was = state;
      state = 'done';
      if (was === 'waiting') queue.splice(queue.indexOf(start), 1);
      if (was === 'loading') {
        loading--;
        startNext();
      }
    },
  };
}
