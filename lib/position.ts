/**
 * lib/position.ts — where the person is now, not where they were.
 *
 * The map used to ask once, when the app started. Left open in the background
 * on the way somewhere, it put the next cry back where it had last looked.
 * Every position now carries the moment it was true, so an old one is noticed.
 */
import * as Location from 'expo-location';

export interface Position { latitude: number; longitude: number; at: number }

/** Good enough to put a pin on without looking again. */
export const FRESH_MS = 60_000;
/** Older than this, nobody should find out afterwards that it was used. */
export const OLD_MS = 10 * 60_000;

/** The clock of the satellites and of the phone can disagree a little. */
export const ageOf = (p: Position, now = Date.now()) => Math.max(0, now - p.at);

export const isFresh = (p: Position | null, now = Date.now()): p is Position =>
  !!p && ageOf(p, now) < FRESH_MS;

const positionOf = (l: Location.LocationObject, at: number): Position =>
  ({ latitude: l.coords.latitude, longitude: l.coords.longitude, at });

/** The last one the phone has, however old, or null. Answers at once. */
export async function lastKnown(options?: Location.LocationLastKnownOptions): Promise<Position | null> {
  const last = await Location.getLastKnownPositionAsync(options).catch(() => null);
  // Never from the future: with the phone's clock wrong it would stay the newest.
  return last && positionOf(last, Math.min(last.timestamp, Date.now()));
}

/**
 * Where the phone is now, or null when it could not tell within `ms`. A place
 * the phone already found in the last minute is used if it is precise: some
 * other app has often just asked.
 */
export async function findPosition(ms: number, accuracy: Location.Accuracy): Promise<Position | null> {
  const recent = await lastKnown({ maxAge: FRESH_MS, requiredAccuracy: 100 });
  if (recent && isFresh(recent)) return recent;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const live = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy }),
    new Promise<null>(res => { timer = setTimeout(() => res(null), ms); }),
  ]).catch(() => null);
  clearTimeout(timer);
  return live && positionOf(live, Date.now());
}

export function newest(a: Position | null, b: Position | null): Position | null {
  if (!a || !b) return a ?? b;
  return b.at > a.at ? b : a;
}

/** "25 minutes ago", "3 hours ago", "2 days ago". */
export function agoInWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const [n, unit] = minutes < 60 ? [minutes, 'minute']
    : minutes < 36 * 60 ? [Math.round(minutes / 60), 'hour']
    : [Math.round(minutes / 1440), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}
