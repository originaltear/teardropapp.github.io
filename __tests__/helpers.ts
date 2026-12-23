import type { Cry } from '../lib/storage';

let n = 0;

/** A valid v4 id, different on every call. */
export function uuid(): string {
  n += 1;
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** A cry at a local date and time (month is 1–12), so tests hold in any time zone. */
export function cryAt(
  y: number, month: number, day: number, hour = 12, minute = 0, extra: Partial<Cry> = {},
): Cry {
  return {
    id: uuid(),
    createdAt: new Date(y, month - 1, day, hour, minute).toISOString(),
    latitude: 0,
    longitude: 0,
    emotion: 'joy',
    intensity: 3,
    visibility: 'only_me',
    ...extra,
  };
}
