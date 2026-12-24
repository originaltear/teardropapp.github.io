/**
 * lib/wrapped.ts — "Your Year in Tears" data engine.
 *
 * Computes a year's worth of stats from the user's own cries. Pure and
 * synchronous: same inputs → same output, no network, easy to test. Server-side
 * extras (hugs received, achievements earned) are fetched separately by
 * getWrappedExtras() so the core computation stays offline-capable.
 *
 * Everything here is aggregate-only — counts, labels and percentages. Notes,
 * coordinates and media never enter WrappedData, because the whole point of the
 * feature is a card the user can safely share publicly.
 */

import { supabase } from './supabase';
import { EMOTIONS, emotionById, QUICK_EMOTION, type Emotion } from './emotions';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Cry } from './storage';
import { countryName } from './countries';

// One is enough. Most people log once or twice in a year, and asking for more
// would mean asking them to cry more. Cards that need several cries to say
// anything (hour, heaviest month, rank) hide themselves instead.
export const MIN_CRIES_FOR_WRAPPED = 1;

const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Time-of-day buckets, in display order. `from`/`to` are inclusive hours. */
const TIME_BUCKETS = [
  { id: 'night',     label: 'Late night', emoji: '🌙', from: 0,  to: 5  },
  { id: 'morning',   label: 'Morning',    emoji: '🌅', from: 6,  to: 11 },
  { id: 'afternoon', label: 'Afternoon',  emoji: '☀️', from: 12, to: 17 },
  { id: 'evening',   label: 'Evening',    emoji: '🌆', from: 18, to: 23 },
] as const;

export type TimeBucketId = typeof TIME_BUCKETS[number]['id'];

export interface EmotionSlice {
  id: string;
  label: string;
  emoji: string;
  color: string;
  count: number;
  /** 0–100, rounded. */
  pct: number;
}

/**
 * Whitespace-separated runs. Deliberately naive: it is close enough for
 * "you wrote 4,300 words this year" and it does not need to be defensible to
 * the word, only true enough to mean something.
 */
function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** What any stretch of time adds up to. Shared by the year and the month (lib/month.ts). */
export interface PeriodData {
  total: number;

  topEmotion: EmotionSlice | null;
  /** True when two or more feelings share the top count, so none of them led. */
  topTied: boolean;
  /** Every emotion used, most-used first. */
  spectrum: EmotionSlice[];
  /** Cries logged in one tap without a feeling. Counted in total, not in spectrum. */
  quickLogs: number;

  timeOfDay: {
    buckets: { id: TimeBucketId; label: string; emoji: string; count: number; pct: number }[];
    dominant: { id: TimeBucketId; label: string; emoji: string; count: number; pct: number } | null;
    /** 0–23, the single hour with the most cries. */
    peakHour: number | null;
    /** Cries in each hour of the day, 0–23. Drawn as the dial on the hour card. */
    hourly: number[];
  };

  countries: { name: string; count: number }[];
  /** Distinct days with at least one cry. */
  daysLogged: number;
  avgIntensity: number;
  withPhoto: number;
  withAudio: number;
  topTags: { tag: string; count: number }[];

  /**
   * What people actually wrote.
   *
   * Measured across the whole database: 80% of cries carry a note and they
   * average 81 characters, so these are sentences rather than keywords. Tags,
   * by contrast, appear on 11%. Writing is how someone tells you what happened;
   * a tag is how a database would prefer it filed, and after crying almost
   * nobody wants to do filing. A recap should be built on the first.
   */
  notesWritten: number;
  wordsWritten: number;

  /** ISO dates of the first and last cry. */
  firstCry: string | null;
  lastCry: string | null;
}

export interface WrappedData extends PeriodData {
  year: number;
  /** False when there's too little data to build a meaningful recap. */
  hasEnough: boolean;
  busiestMonth: { label: string; count: number } | null;
  /** All 12 months of the year, January-first, for the bar chart. */
  monthly: { label: string; short: string; value: number }[];
}

/** Extras that live on the server rather than in local cry rows. */
export interface WrappedExtras {
  hugsReceived: number;
  likesReceived: number;
  achievementsUnlocked: number;
  /**
   * Distinct people who opened one of this year's cries — people, not openings,
   * so someone who read ten of them counts once. It is the answer to the
   * quietest question the app exists to answer: did anyone see me.
   */
  seenBy: number;
}

/**
 * Where the user placed against everyone else. Both percentiles are null until
 * enough people share the scope for the number to mean anything (and to stay
 * non-identifying) — see the get_wrapped_rank migration.
 */
export interface WrappedRank {
  country: string | null;
  /** "Top N%" globally — lower is rarer. Null when the sample is too small. */
  globalTopPct: number | null;
  /** "Top N%" within their own country. Null when the sample is too small. */
  countryTopPct: number | null;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA'); // YYYY-MM-DD

function toSlice(emotion: Emotion, count: number, total: number): EmotionSlice {
  return {
    id: emotion.id,
    label: emotion.label,
    emoji: emotion.emoji,
    color: emotion.color,
    count,
    pct: total > 0 ? Math.round((count / total) * 100) : 0,
  };
}

/**
 * Number of distinct days with at least one cry.
 *
 * This replaced a longest-streak count. A streak rewards unbroken days, which
 * in an app about crying means rewarding someone for not having stopped. The
 * plain day count carries the same weight in a recap without asking anything
 * of next year.
 */
function computeDaysLogged(cries: Cry[]): number {
  return new Set(cries.map(c => localDay(c.createdAt))).size;
}

// ─── Core computation ─────────────────────────────────────────────────────────

/** The cries from `start` up to, but not including, `end`. */
export function criesBetween(cries: Cry[], start: Date, end: Date): Cry[] {
  return cries.filter(c => {
    const at = new Date(c.createdAt).getTime();
    return at >= start.getTime() && at < end.getTime();
  });
}

/**
 * Adds up the cries from `start` up to, but not including, `end`. Pass local
 * midnights, so a day belongs to the date it was where the phone is.
 */
export function computePeriod(allCries: Cry[], start: Date, end: Date): PeriodData {
  const cries = criesBetween(allCries, start, end);
  const total = cries.length;

  const empty: PeriodData = {
    total,
    topEmotion: null,
    topTied: false,
    spectrum: [],
    quickLogs: 0,
    timeOfDay: {
      buckets: TIME_BUCKETS.map(b => ({ id: b.id, label: b.label, emoji: b.emoji, count: 0, pct: 0 })),
      dominant: null,
      peakHour: null,
      hourly: Array(24).fill(0),
    },
    countries: [],
    daysLogged: 0,
    avgIntensity: 0,
    withPhoto: 0,
    withAudio: 0,
    topTags: [],
    notesWritten: 0,
    wordsWritten: 0,
    firstCry: null,
    lastCry: null,
  };
  if (total === 0) return empty;

  // ── Emotions ──
  const emotionCounts: Record<string, number> = {};
  for (const c of cries) emotionCounts[c.emotion] = (emotionCounts[c.emotion] ?? 0) + 1;

  // Shares are of the cries that have a feeling, so the spectrum still adds
  // up to the whole of it when some were one-tap logs.
  const quickLogs = emotionCounts[QUICK_EMOTION] ?? 0;
  const spectrum = EMOTIONS
    .filter(e => emotionCounts[e.id])
    .map(e => toSlice(e, emotionCounts[e.id], total - quickLogs))
    .sort((a, b) => b.count - a.count);

  // ── Time of day ──
  const byHour = Array<number>(24).fill(0);
  for (const c of cries) byHour[new Date(c.createdAt).getHours()] += 1;

  const buckets = TIME_BUCKETS.map(b => {
    let count = 0;
    for (let h = b.from; h <= b.to; h++) count += byHour[h];
    return {
      id: b.id, label: b.label, emoji: b.emoji, count,
      pct: Math.round((count / total) * 100),
    };
  });
  const dominant = [...buckets].sort((a, b) => b.count - a.count)[0] ?? null;
  const peakHour = byHour.some(v => v > 0)
    ? byHour.indexOf(Math.max(...byHour))
    : null;

  // ── Geography ──
  //
  // Grouped by ISO code, labelled by name. The name comes from the device
  // geocoder in the phone's own language, so grouping on it counted Denmark
  // twice for anyone whose history spanned a language change — and across the
  // whole database it had already produced "Danmark" and "Denmark" as separate
  // countries. The code is the identity; the name is only what we call it.
  const countryCounts = new Map<string, { name: string; count: number }>();
  for (const c of cries) {
    const key = c.countryCode?.trim().toUpperCase() || c.country?.trim();
    if (!key) continue;
    const hit = countryCounts.get(key);
    if (hit) hit.count += 1;
    else countryCounts.set(key, { name: countryName(c.countryCode, c.country) || key, count: 1 });
  }
  const countries = [...countryCounts.values()].sort((a, b) => b.count - a.count);

  // ── Tags ──
  const tagCounts: Record<string, number> = {};
  for (const c of cries) {
    for (const t of c.tags ?? []) tagCounts[t] = (tagCounts[t] ?? 0) + 1;
  }
  const topTags = Object.entries(tagCounts)
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  // ── Words ──
  const noted = cries.map(c => c.note?.trim()).filter((n): n is string => !!n);

  // ── Misc ──
  const sorted = [...cries].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  // A tie goes to the feeling felt most recently, the rule the tear type uses
  // too, so the recap and the poster never name different winners. The list
  // order used to decide it, which made Rage win every tie it was part of.
  const topCount = spectrum[0]?.count ?? 0;
  const tiedIds = new Set(spectrum.filter(s => s.count === topCount).map(s => s.id));
  let topEmotion = spectrum[0] ?? null;
  if (tiedIds.size > 1) {
    const latest = sorted.filter(c => tiedIds.has(c.emotion)).pop();
    topEmotion = spectrum.find(s => s.id === latest?.emotion) ?? topEmotion;
  }

  return {
    total,
    topEmotion,
    topTied: tiedIds.size > 1,
    spectrum,
    quickLogs,
    timeOfDay: { buckets, dominant, peakHour, hourly: byHour },
    countries,
    daysLogged: computeDaysLogged(cries),
    avgIntensity: Math.round((cries.reduce((s, c) => s + c.intensity, 0) / total) * 10) / 10,
    withPhoto: cries.filter(c => c.photoUri).length,
    withAudio: cries.filter(c => c.audioUri).length,
    topTags,
    notesWritten: noted.length,
    wordsWritten: noted.reduce((sum, n) => sum + countWords(n), 0),
    firstCry: sorted[0]?.createdAt ?? null,
    lastCry: sorted[sorted.length - 1]?.createdAt ?? null,
  };
}

/**
 * Builds the recap for one calendar year. Pass the user's full cry list — the
 * year filter happens here so callers don't have to duplicate it.
 */
export function computeWrapped(allCries: Cry[], year: number): WrappedData {
  const start = new Date(year, 0, 1);
  const end = new Date(year + 1, 0, 1);
  const period = computePeriod(allCries, start, end);

  const byMonth = Array<number>(12).fill(0);
  for (const c of criesBetween(allCries, start, end)) byMonth[new Date(c.createdAt).getMonth()] += 1;
  const busiest = byMonth.indexOf(Math.max(...byMonth));

  return {
    ...period,
    year,
    hasEnough: period.total >= MIN_CRIES_FOR_WRAPPED,
    busiestMonth: byMonth[busiest] > 0 ? { label: MONTH_LABELS[busiest], count: byMonth[busiest] } : null,
    monthly: MONTH_LABELS.map((label, i) => ({ label, short: label.slice(0, 3), value: byMonth[i] })),
  };
}

// ─── Server-side extras ───────────────────────────────────────────────────────

/**
 * Hugs/likes received on this year's cries + achievements unlocked this year.
 * Best-effort: any failure returns zeros so the recap still renders offline.
 */
export async function getWrappedExtras(year: number): Promise<WrappedExtras> {
  const zero: WrappedExtras = { hugsReceived: 0, likesReceived: 0, achievementsUnlocked: 0, seenBy: 0 };
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return zero;

    const from = `${year}-01-01`;
    const to = `${year + 1}-01-01`;

    // Own cries for the year — engagement counts are read from the view so the
    // numbers match what the rest of the app shows.
    const { data: cryRows } = await supabase
      .from('cries')
      .select('id')
      .eq('user_id', session.user.id)
      .gte('created_at', from)
      .lt('created_at', to);

    const cryIds = (cryRows ?? []).map(r => r.id);

    const [engagementRes, achievementsRes, viewsRes] = await Promise.all([
      cryIds.length
        ? supabase.from('cry_engagement').select('like_count, hug_count').in('cry_id', cryIds)
        : Promise.resolve({ data: [] as { like_count: number; hug_count: number }[] }),
      supabase
        .from('achievements_unlocked')
        .select('achievement_id', { count: 'exact', head: true })
        .eq('user_id', session.user.id)
        .gte('unlocked_at', from)
        .lt('unlocked_at', to),
      // Viewer ids rather than a count, because the same person reading ten of
      // your cries is one person who saw you, not ten. RLS keeps this to your
      // own cries, so there is nothing to filter by author here.
      cryIds.length
        ? supabase.from('cry_views').select('viewer_id').in('cry_id', cryIds)
        : Promise.resolve({ data: [] as { viewer_id: string }[] }),
    ]);

    let hugsReceived = 0;
    let likesReceived = 0;
    for (const row of engagementRes.data ?? []) {
      hugsReceived += row.hug_count ?? 0;
      likesReceived += row.like_count ?? 0;
    }

    return {
      hugsReceived,
      likesReceived,
      achievementsUnlocked: (achievementsRes as any).count ?? 0,
      seenBy: new Set((viewsRes.data ?? []).map(r => r.viewer_id)).size,
    };
  } catch (e) {
    console.warn('[wrapped] extras failed:', e);
    return zero;
  }
}

/**
 * The user's percentile for the year, from the get_wrapped_rank RPC. Returns
 * nulls (rather than throwing) whenever the data is missing or the sample is
 * too small, so the caller can just skip the card.
 */
export async function getWrappedRank(year: number): Promise<WrappedRank> {
  const empty: WrappedRank = { country: null, globalTopPct: null, countryTopPct: null };
  try {
    const { data, error } = await supabase.rpc('get_wrapped_rank', { p_year: year });
    if (error || !data) return empty;
    return {
      country: data.country ?? null,
      globalTopPct: data.global_top_pct ?? null,
      countryTopPct: data.country_top_pct ?? null,
    };
  } catch (e) {
    console.warn('[wrapped] rank failed:', e);
    return empty;
  }
}

// ─── Availability ─────────────────────────────────────────────────────────────

const FLAG_KEY = 'teardrop_wrapped_enabled';

/** The last known answer, at once and without the network. */
export async function wasWrappedEnabled(): Promise<boolean> {
  return (await AsyncStorage.getItem(FLAG_KEY).catch(() => null)) === 'true';
}

/**
 * Remote kill-switch. The recap ships dark and is turned on from the
 * `app_config.wrapped_enabled` flag — no new build needed to launch it in
 * December. Defaults to false so a failed lookup never leaks the feature early.
 */
export async function isWrappedEnabled(): Promise<boolean> {
  // Development builds always open it, so the recap can be worked on without
  // flipping the shared flag (which opens it for every user at once).
  if (__DEV__) return true;
  try {
    const { data, error } = await supabase
      .from('app_config')
      .select('wrapped_enabled')
      .eq('id', 1)
      .single();
    // Without a connection the last answer still holds.
    if (error || !data) return (await AsyncStorage.getItem(FLAG_KEY)) === 'true';
    const on = data.wrapped_enabled === true;
    await AsyncStorage.setItem(FLAG_KEY, String(on));
    return on;
  } catch {
    return false;
  }
}

/**
 * The year the recap covers. January still belongs to the year that just
 * ended: the recap opens on December 1 and is looked back on over New Year, so
 * flipping to an empty new year at midnight would take it away mid-read.
 */
export function currentWrappedYear(now = new Date()): number {
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
}

/** December 1 of the recap's year, local time: the day it opens. */
export function wrappedOpensAt(year = currentWrappedYear()): Date {
  return new Date(year, 11, 1);
}

/** Whole calendar days from today until the recap opens; 0 once it has. */
export function daysUntilWrapped(now = new Date()): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // In January the recap year is the one just ended, whose December 1 has
  // passed; if the recap is closed then, the next opening is this December.
  let opens = wrappedOpensAt(currentWrappedYear(now));
  if (opens.getTime() < today.getTime() && now.getMonth() === 0) opens = wrappedOpensAt(now.getFullYear());
  const days = Math.round((opens.getTime() - today.getTime()) / 86_400_000);
  return Math.max(0, days);
}

/** How many of these cries count toward the recap for `year`. */
export function criesInYear(cries: Pick<Cry, 'createdAt'>[], year = currentWrappedYear()): number {
  return cries.filter(c => new Date(c.createdAt).getFullYear() === year).length;
}

export { TIME_BUCKETS, MONTH_LABELS };
