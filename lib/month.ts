/**
 * lib/month.ts — "Month in Tears": one calendar month, looked back on.
 *
 * Nothing is saved. A month is worked out from the person's own cries each time
 * it is opened, so an edited or deleted cry is right at once and it works
 * without a connection. A month counts once it is over where the phone is.
 *
 * The words never make more or fewer tears good or bad: no praise, no arrows,
 * and nothing that asks for another one.
 */
import type { Cry } from './storage';
import { emotionById, isQuickEmotion } from './emotions';
import { localDayKey } from './format';
import { computePeriod, criesBetween, MONTH_LABELS, type EmotionSlice, type TimeBucketId } from './wrapped';

/** A cry logged without a feeling: a drop, but not in any feeling's colour. */
export const NO_FEELING = '#64748b';

// ─── Which month ──────────────────────────────────────────────────────────────

/** "2026-12", the way it stands in /month?m=2026-12. */
export type MonthKey = string;

const keyOf = (d: Date): MonthKey => localDayKey(d).slice(0, 7);

/** First midnight of the month and of the one after, where the phone is. */
function bounds(key: MonthKey, offset = 0): { start: Date; end: Date } {
  const [y, m] = key.split('-').map(Number);
  return { start: new Date(y, m - 1 + offset, 1), end: new Date(y, m + offset, 1) };
}

/** "December" */
export const monthName = (key: MonthKey) => MONTH_LABELS[Number(key.slice(5)) - 1];
/** "December 2026" */
export const monthTitle = (key: MonthKey) => `${monthName(key)} ${key.slice(0, 4)}`;

/** A month from a link, or null when it is no month at all or is not over yet. */
export function parseMonth(value: unknown, now = new Date()): MonthKey | null {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return null;
  return value < keyOf(now) ? value : null;
}

export interface PastMonth { key: MonthKey; total: number }

/** Every finished month with at least one cry, newest first. */
export function pastMonths(cries: Pick<Cry, 'createdAt'>[], now = new Date()): PastMonth[] {
  const current = keyOf(now);
  const totals = new Map<MonthKey, number>();
  for (const c of cries) {
    const key = keyOf(new Date(c.createdAt));
    if (key < current) totals.set(key, (totals.get(key) ?? 0) + 1);
  }
  return [...totals].map(([key, total]) => ({ key, total })).sort((a, b) => b.key.localeCompare(a.key));
}

export interface MonthTile extends PastMonth {
  /** What was felt most, null when no feeling was chosen. */
  emotion: string | null;
}

/** Every month with a cry, newest first, for choosing one. `now` adds the current one, also when it is empty. */
export function monthTiles(cries: Cry[], now?: Date): MonthTile[] {
  const perMonth = new Map<MonthKey, Cry[]>(now ? [[keyOf(now), []]] : []);
  for (const c of cries) {
    const key = keyOf(new Date(c.createdAt));
    perMonth.set(key, [...(perMonth.get(key) ?? []), c]);
  }
  return [...perMonth]
    .map(([key, list]) => ({
      key, total: list.length,
      emotion: mostFelt(list.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))),
    }))
    .sort((a, b) => b.key.localeCompare(a.key));
}

/** Newest year first, January first inside it, the way a calendar reads. */
export function byYear<T extends { key: MonthKey }>(months: T[]): { year: string; months: T[] }[] {
  const years = new Map<string, T[]>();
  for (const m of months) years.set(m.key.slice(0, 4), [...(years.get(m.key.slice(0, 4)) ?? []), m]);
  return [...years]
    .map(([year, list]) => ({ year, months: list.sort((a, b) => a.key.localeCompare(b.key)) }))
    .sort((a, b) => b.year.localeCompare(a.year));
}

/**
 * The newest month with tears is free, the ones before it are Teardrop Pro.
 *
 * It is the newest one they have, not last month: otherwise a month without
 * crying would lock the only card someone has.
 */
export function needsPro(key: MonthKey, months: PastMonth[]): boolean {
  return months.length > 0 && key < months[0].key;
}

// ─── The month ────────────────────────────────────────────────────────────────

export interface MonthDay {
  day: number;
  /** Cries that day; 0 is an empty day. */
  count: number;
  /** What was felt most that day, the latest when several tie. Null without a feeling. */
  emotion: string | null;
}

export interface MonthData {
  key: MonthKey;
  name: string;
  total: number;
  daysLogged: number;
  /** Feelings, most felt first. */
  feelings: EmotionSlice[];
  withoutFeeling: number;
  /** Weeks from Monday to Sunday. Null is a day of another month. */
  weeks: (MonthDay | null)[][];
  /** The feeling of each cry in the order they came, null for none. */
  drops: (string | null)[];
  title: string;
  line: string;
  /** Null for a single tear and when the month before had none. */
  comparison: { sentence: string; before: { name: string; drops: (string | null)[] } } | null;
}

const feeling = (c: Cry) => (isQuickEmotion(c.emotion) || !emotionById(c.emotion) ? null : c.emotion);

export const feelingColor = (id: string | null) => (id && emotionById(id)?.color) || NO_FEELING;

export function computeMonth(cries: Cry[], key: MonthKey): MonthData {
  const { start, end } = bounds(key);
  const inOrder = (list: Cry[]) => [...list].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const mine = inOrder(criesBetween(cries, start, end));
  const previous = bounds(key, -1);
  const before = inOrder(criesBetween(cries, previous.start, previous.end));
  const period = computePeriod(mine, start, end);
  const name = monthName(key);

  const felt = period.spectrum.reduce((n, e) => n + e.count, 0);
  return {
    key,
    name,
    total: period.total,
    daysLogged: period.daysLogged,
    feelings: period.spectrum,
    withoutFeeling: period.total - felt,
    weeks: weeksOf(start, end, mine),
    drops: mine.map(feeling),
    title: period.total === 1 ? `One day in ${name}` : `What ${name} held`,
    line: mine.length === 0 ? '' : describe(mine),
    comparison: compare(mine, before, monthName(keyOf(previous.start))),
  };
}

function weeksOf(start: Date, end: Date, cries: Cry[]): (MonthDay | null)[][] {
  const perDay = new Map<number, Cry[]>();
  for (const c of cries) {
    const day = new Date(c.createdAt).getDate();
    perDay.set(day, [...(perDay.get(day) ?? []), c]);
  }
  const length = new Date(end.getFullYear(), end.getMonth(), 0).getDate();
  const cells: (MonthDay | null)[] = Array((start.getDay() + 6) % 7).fill(null);
  for (let day = 1; day <= length; day++) {
    const list = perDay.get(day) ?? [];
    cells.push({ day, count: list.length, emotion: mostFelt(list) });
  }
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

/** Expects the oldest first. */
function mostFelt(cries: Cry[]): string | null {
  const counts = new Map<string, number>();
  let best: string | null = null;
  for (const c of cries) {
    const id = feeling(c);
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const most = Math.max(0, ...counts.values());
  for (const c of cries) {
    const id = feeling(c);
    if (id && counts.get(id) === most) best = id;
  }
  return best;
}

// ─── In words ─────────────────────────────────────────────────────────────────

const NUMBERS = [
  'no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
];
export const inWords = (n: number) => NUMBERS[n] ?? String(n);
export const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIMES: Record<TimeBucketId, string> = {
  night: 'late at night', morning: 'in the morning', afternoon: 'in the afternoon', evening: 'in the evening',
};

function bucketOf(c: Cry): TimeBucketId {
  const hour = new Date(c.createdAt).getHours();
  return hour < 6 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
}

/** What more than half of them have in common, and how many that is. */
function mostly<T>(cries: Cry[], of: (c: Cry) => T): { value: T; count: number } | null {
  const counts = new Map<T, number>();
  for (const c of cries) counts.set(of(c), (counts.get(of(c)) ?? 0) + 1);
  const [value, count] = [...counts].sort((a, b) => b[1] - a[1])[0];
  return count >= 2 && count * 2 > cries.length ? { value, count } : null;
}

/** "Five tears, mostly on Sunday evenings." */
function describe(cries: Cry[]): string {
  const weekday = (c: Cry) => new Date(c.createdAt).getDay();
  if (cries.length === 1) return `A ${WEEKDAYS[weekday(cries[0])]}, ${TIMES[bucketOf(cries[0])]}.`;

  const say = (count: number, what: string) => {
    const how = count < cries.length ? 'mostly' : count === 2 ? 'both' : 'all';
    return `${capital(inWords(cries.length))} tears, ${how} ${what}.`;
  };
  const days = new Set(cries.map(c => localDayKey(c.createdAt))).size;
  if (days === 1) return say(cries.length, 'on the same day');

  // Not for the night: the small hours after a Saturday are a Sunday.
  const both = mostly(cries, c => (bucketOf(c) === 'night' ? '' : `${WEEKDAYS[weekday(c)]} ${bucketOf(c)}s`));
  if (both?.value) return say(both.count, `on ${both.value}`);
  const time = mostly(cries, bucketOf);
  if (time) return say(time.count, TIMES[time.value]);
  const day = mostly(cries, weekday);
  if (day) return say(day.count, `on ${WEEKDAYS[day.value]}s`);
  return `${capital(inWords(cries.length))} tears, on ${inWords(days)} different days.`;
}

/**
 * One tear more or less is chance, so it is "about as often". Always said about
 * the crying, never about how someone is doing.
 */
function compare(cries: Cry[], before: Cry[], beforeName: string): MonthData['comparison'] {
  if (cries.length < 2 || before.length === 0) return null;
  const more = cries.length - before.length;
  const how = Math.abs(more) <= 1 ? 'about as often as' : more > 0 ? 'more than' : 'less than';

  const happy = cries.filter(c => c.emotion === 'joy').length;
  let rest = '';
  if (happy > 0) {
    const who = happy === cries.length ? (happy === 2 ? 'both' : `all ${inWords(happy)}`) : inWords(happy);
    rest = `, ${more > 1 ? 'but' : 'and'} ${who} ${happy === 1 ? 'was a happy tear' : 'were happy tears'}`;
  }
  return {
    sentence: `You cried ${how} in ${beforeName}${rest}.`,
    before: { name: beforeName, drops: before.map(feeling) },
  };
}

// ─── There for each other ─────────────────────────────────────────────────────

export interface Reactions { hugs: number; likes: number; comments: number }

/** "3 hugs, 2 likes and a comment". Null when there is nothing above zero. */
export function reactionsInWords(r: Reactions): string | null {
  const part = (n: number, one: string, many: string) => (n > 1 ? `${n} ${many}` : n === 1 ? one : null);
  const parts = [
    part(r.hugs, 'a hug', 'hugs'), part(r.likes, 'a like', 'likes'), part(r.comments, 'a comment', 'comments'),
  ].filter((p): p is string => p !== null);
  if (parts.length < 2) return parts[0] ?? null;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** Keeps "5 Joy Tears" on one line, so a list breaks between the feelings. */
export const unbroken = (text: string) => text.replace(/ /g, '\u00a0');

/** First moment of the month and of the next, for asking the server. */
export function monthRange(key: MonthKey): { from: string; to: string } {
  const { start, end } = bounds(key);
  return { from: start.toISOString(), to: end.toISOString() };
}

// ─── Fitting it in ────────────────────────────────────────────────────────────

/** How many drops of a row to draw, and how many the "+12" after them stands for. */
export function fitRow(total: number, room: number): { shown: number; more: number } {
  if (total <= room) return { shown: total, more: 0 };
  const shown = Math.max(0, room - 2);   // the "+12" takes the place of two
  return { shown, more: total - shown };
}

/** The largest drop, up to `largest`, at which `count` of them fit in the box. */
export function fitDrops(count: number, width: number, height: number, largest: number): number {
  for (let size = largest; size > 8; size -= 2) {
    const perRow = Math.floor(width / (size * DROP_PITCH_X));
    if (Math.ceil(count / perRow) * size * DROP_PITCH_Y <= height) return size;
  }
  return 8;
}
/** Room for one drop, as shares of its height. A drop is 3:4. */
export const DROP_PITCH_X = 1;
export const DROP_PITCH_Y = 1.2;
