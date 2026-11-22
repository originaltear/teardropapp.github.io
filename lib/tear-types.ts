/**
 * "Your tear type": one warm label per person for the recap and the share card.
 *
 * Personality cards are the most shared part of other yearly recaps, and a
 * label says something about a person that a figure cannot. The names were
 * drafted, then reviewed against fixed rules before use: warm, never a
 * diagnosis, never a joke at the person's expense, plain English a Danish or
 * German teenager reads in a second, at most 20 characters, and nothing that
 * reads wrongly out of context in someone's story (first drafts included
 * "Midnight Feeler" and "Mystery Crier", both of which read like dating
 * profiles, and "Soft Heart", which also means weak). Every line under a name
 * ends on letting it out, never on doing it more.
 *
 * Every feeling has a type of its own; only The Full Spectrum stands for
 * several. When most cries fell in one part of the day, a time title sits on
 * top of the type (see `timeTitleFor`) instead of replacing it.
 *
 * Built only from data the recap already has. The first rule that fits wins.
 */
import type { Cry } from './storage';
import type { TimeBucketId, WrappedData } from './wrapped';

export interface TearType {
  id: string;
  name: string;
  line: string;
}

const TYPES: Record<string, TearType> = {
  spectrum: { id: 'spectrum', name: 'The Full Spectrum', line: 'You felt the whole range this year, and named it.' },
  joy: { id: 'joy', name: 'The Happy Crier', line: 'Good things moved you to tears this year.' },
  relief: { id: 'relief', name: 'The Deep Breath', line: 'Your tears came when the weight finally lifted.' },
  heart: { id: 'heart', name: 'The Big Heart', line: 'You loved deeply, and it showed.' },
  layered: { id: 'layered', name: 'The Layered Heart', line: 'Not every feeling needs a name. You felt it anyway.' },
  fierce: { id: 'fierce', name: 'The Fierce Heart', line: 'You felt it all at full volume, and let it out.' },
  storm: { id: 'storm', name: 'The Quiet Storm', line: 'So much happened inside you, and you let it out.' },
  steady: { id: 'steady', name: 'The Steady Heart', line: 'You carried a lot this year, and you let it show.' },
  onion: { id: 'onion', name: 'The Onion Cutter', line: 'Someone was always cutting onions near you.' },
  overflow: { id: 'overflow', name: 'The Overflow', line: 'So much at once that it had to spill over.' },
  sunshower: { id: 'sunshower', name: 'The Sunshower', line: 'Sun and rain at the same time, and you felt both.' },
  honest: { id: 'honest', name: 'The Honest Tear', line: "It hurt, and you didn't pretend it didn't." },
  patchwork: { id: 'patchwork', name: 'The Patchwork Heart', line: 'Many feelings at once, and all of them yours.' },
};

/** Which type each top feeling leads to. */
const BY_EMOTION: Record<string, string> = {
  joy: 'joy',
  relief: 'relief',
  heartbreak: 'heart',
  bittersweet: 'sunshower',
  mixed: 'patchwork',
  idk: 'layered',
  rage: 'fierce',
  overwhelmed: 'overflow',
  anxiety: 'storm',
  exhausted: 'steady',
  pain: 'honest',
  cutting_onions: 'onion',
};

/**
 * @param yearCries this year's cries, used only to break a tie between two
 *   equally common feelings: the one felt most recently wins.
 */
export function tearTypeFor(data: WrappedData, yearCries: Cry[]): TearType | null {
  // A type needs a few cries to describe someone. With one or two it would
  // only rename the feeling, and its line would claim more than one day holds.
  if (data.total < 3 || data.spectrum.length === 0) return null;

  // 1. The whole range: six or more feelings across at least six cries. The
  //    onions are a joke feeling and do not count towards range.
  const ranged = data.spectrum.filter(e => e.id !== 'cutting_onions').length;
  if (ranged >= 6 && data.total >= 6) return TYPES.spectrum;

  // 2. The top feeling, ties going to the one felt most recently.
  const topCount = data.spectrum[0].count;
  const tied = new Set(data.spectrum.filter(e => e.count === topCount).map(e => e.id));
  let top = data.spectrum[0].id;
  if (tied.size > 1) {
    const latest = [...yearCries]
      .filter(c => tied.has(c.emotion))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (latest) top = latest.emotion;
  }
  return TYPES[BY_EMOTION[top] ?? 'layered'];
}

/** A title for the part of the day that held most cries, named after water. */
const TIME_TITLES: Record<TimeBucketId, string> = {
  morning: 'Morning Dew',
  afternoon: 'Afternoon Rain',
  evening: 'Evening Tide',
  night: 'Moonlit Tears',
};

/**
 * A time title on top of the tear type, when one part of the day clearly held
 * the most cries: at least 40 % of them, at least three cries, and no other
 * part of the day with as many. Built from the app's own time buckets, never
 * from an average clock time (cries at 23 and 01 would average to noon).
 */
export function timeTitleFor(data: WrappedData): string | null {
  const d = data.timeOfDay.dominant;
  if (data.total < 3 || !d || d.pct < 40) return null;
  if (data.timeOfDay.buckets.some(b => b.id !== d.id && b.count === d.count)) return null;
  return TIME_TITLES[d.id];
}
