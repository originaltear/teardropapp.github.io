/** How someone's cries are laid out on their profile. No screen code here, so it can be tested. */
import { countryName } from './countries';
import { DATE_LOCALE, localDayKey } from './format';

/** The little a profile needs about each cry. */
export interface ProfileCry {
  id: string;
  created_at: string;
  emotion: string;
  intensity: number;
  note: string | null;
  latitude: number;
  longitude: number;
  country: string | null;
  country_code: string | null;
  place_name: string | null;
}

export interface CryMonth {
  /** "2026-11" */
  key: string;
  /** "November", with the year when it is not this one. */
  title: string;
  /** Just "November", for "Show all 20 in November". */
  name: string;
  cries: ProfileCry[];
}

/** Newest month first, in the reader's own time zone. Expects newest cry first. */
export function groupByMonth(cries: ProfileCry[], now = new Date()): CryMonth[] {
  const months: CryMonth[] = [];
  for (const cry of cries) {
    const at = new Date(cry.created_at);
    const key = localDayKey(at).slice(0, 7);
    let month = months[months.length - 1];
    if (month?.key !== key) {
      const name = at.toLocaleDateString(DATE_LOCALE, { month: 'long' });
      month = {
        key, name, cries: [],
        title: at.getFullYear() === now.getFullYear() ? name : `${name} ${at.getFullYear()}`,
      };
      months.push(month);
    }
    month.cries.push(cry);
  }
  return months;
}

export interface CryDay {
  key: string;
  count: number;
  /** The feeling of that day's strongest cry; null on a day without any. */
  emotion: string | null;
}

/** The last 30 days, today last. */
export function lastThirtyDays(cries: ProfileCry[], now = new Date()): CryDay[] {
  const byDay = new Map<string, ProfileCry[]>();
  for (const cry of cries) {
    const key = localDayKey(cry.created_at);
    byDay.set(key, [...(byDay.get(key) ?? []), cry]);
  }
  return Array.from({ length: 30 }, (_, i) => {
    // Counted in dates, not in 24 hours, so the clock change never skips a day.
    const key = localDayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (29 - i), 12));
    const that = byDay.get(key) ?? [];
    const strongest = that.reduce<ProfileCry | null>((top, c) => (!top || c.intensity > top.intensity ? c : top), null);
    return { key, count: that.length, emotion: strongest?.emotion ?? null };
  });
}

/** Closest the map goes by itself, in degrees: a city, never someone's street. */
const CITY = 0.3;

/** A map view that holds every cry, with some room around them. */
export function regionFor(cries: Pick<ProfileCry, 'latitude' | 'longitude'>[]) {
  const lats = cries.map(c => c.latitude), lngs = cries.map(c => c.longitude);
  const [south, north] = [Math.min(...lats), Math.max(...lats)];
  const [west, east] = [Math.min(...lngs), Math.max(...lngs)];
  return {
    latitude: (south + north) / 2,
    longitude: (west + east) / 2,
    latitudeDelta: Math.min(Math.max((north - south) * 1.5, CITY), 130),
    longitudeDelta: Math.min(Math.max((east - west) * 1.5, CITY), 340),
  };
}

export interface CryCountry {
  name: string;
  cries: ProfileCry[];
}

/** The countries they cried in, most cries first; a tie goes to the latest. Expects newest cry first. */
export function byCountry(cries: ProfileCry[]): CryCountry[] {
  const found = new Map<string, CryCountry>();
  for (const cry of cries) {
    const name = countryName(cry.country_code, cry.country);
    if (!name) continue;
    const country = found.get(name) ?? { name, cries: [] };
    country.cries.push(cry);
    found.set(name, country);
  }
  // Sorting keeps the order of equals, which is newest first already.
  return [...found.values()].sort((a, b) => b.cries.length - a.cries.length);
}

/**
 * Whether a phone can show all of these at once. Held upright, it shows about
 * 110 degrees of the world from side to side however far out it goes, and the
 * outermost drops need some room.
 */
export function fitsOneMap(cries: Pick<ProfileCry, 'latitude' | 'longitude'>[]): boolean {
  const lats = cries.map(c => c.latitude), lngs = cries.map(c => c.longitude);
  return Math.max(...lngs) - Math.min(...lngs) <= 85 && Math.max(...lats) - Math.min(...lats) <= 100;
}

/**
 * Where the map opens: on everything when that fits, otherwise on the country
 * with the most cries. The middle of Denmark and Japan is a place nobody cried.
 */
export function startRegion(cries: ProfileCry[]) {
  if (fitsOneMap(cries)) return regionFor(cries);
  return regionFor(byCountry(cries)[0]?.cries ?? cries.slice(0, 1));
}

/**
 * Where to draw drop number `i` of a pile, in points from its middle: a spiral
 * like the seeds of a sunflower, so each one peeks out from behind the others.
 */
export function fanOut(i: number, spacing = 15): { x: number; y: number } {
  const r = spacing * Math.sqrt(i), a = i * 2.39996;
  return { x: r * Math.cos(a), y: r * Math.sin(a) };
}
