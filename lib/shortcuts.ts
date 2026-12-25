/**
 * lib/shortcuts.ts — what was picked on the app icon: hold a finger on it for
 * "Drop a pin", "Quick log" and "Log a cry".
 *
 * All three are done by the map, which knows where the phone is. It may not be
 * there yet when the app has only just been started, so the wish is kept for it.
 */
export type Shortcut = 'drop' | 'quick' | 'log';

const isShortcut = (name: string | null): name is Shortcut =>
  name === 'drop' || name === 'quick' || name === 'log';

let waiting: Shortcut | null = null;
let map: ((s: Shortcut) => void) | null = null;

export function askMap(s: Shortcut): void {
  if (map) map(s);
  else waiting = s;   // only the last one counts
}

/** Called by the map while it is there. */
export function whenAsked(run: (s: Shortcut) => void): () => void {
  map = run;
  if (waiting) {
    const s = waiting;
    waiting = null;
    run(s);
  }
  return () => { if (map === run) map = null; };
}

/**
 * What to do about it on the screen they are on. Someone in the middle of
 * writing is already logging, and must not lose that; a pin can still be
 * dropped behind it.
 */
export function plan(picked: string | null, path: string): { ask: Shortcut; goToMap: boolean } | null {
  if (!isShortcut(picked)) return null;
  const writing = path === '/log-cry';
  if (writing) return picked === 'drop' ? { ask: 'drop', goToMap: false } : null;
  return { ask: picked, goToMap: true };
}
