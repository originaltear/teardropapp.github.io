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
 * Built only from data the recap already has. The first rule that fits wins.
 */
import type { Cry } from './storage';
import type { WrappedData } from './wrapped';

export interface TearType {
  id: string;
  name: string;
  line: string;
}

const TYPES: Record<string, TearType> = {
  spectrum: { id: 'spectrum', name: 'The Full Spectrum', line: 'You felt the whole range this year, and named it.' },
  night: { id: 'night', name: 'The Night Owl', line: 'You let yourself feel, even in the quiet hours.' },
  joy: { id: 'joy', name: 'The Happy Crier', line: 'Good things moved you to tears this year.' },
  relief: { id: 'relief', name: 'The Deep Breath', line: 'Your tears came when the weight finally lifted.' },
  heart: { id: 'heart', name: 'The Big Heart', line: 'You loved deeply, and it showed.' },
  layered: { id: 'layered', name: 'The Layered Heart', line: 'Not every feeling needs a name. You felt it anyway.' },
  fierce: { id: 'fierce', name: 'The Fierce Heart', line: 'You felt it all at full volume, and let it out.' },
  storm: { id: 'storm', name: 'The Quiet Storm', line: 'So much happened inside you, and you let it out.' },
  steady: { id: 'steady', name: 'The Steady Heart', line: 'You carried a lot this year, and you let it show.' },
  onion: { id: 'onion', name: 'The Onion Cutter', line: 'Someone was always cutting onions near you.' },
};

/** Which type each top feeling leads to. Pain is raw hurt, not loss, so it sits with Exhausted. */
const BY_EMOTION: Record<string, string> = {
  joy: 'joy',
  relief: 'relief',
  heartbreak: 'heart',
  bittersweet: 'layered',
  mixed: 'layered',
  idk: 'layered',
  rage: 'fierce',
  overwhelmed: 'fierce',
  anxiety: 'storm',
  exhausted: 'steady',
  pain: 'steady',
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

  // 2. Mostly at night, once there are enough cries for it to be a habit.
  const night = data.timeOfDay.buckets.find(b => b.id === 'night');
  if (data.total >= 3 && night && night.pct >= 50) return TYPES.night;

  // 3. The top feeling, ties going to the one felt most recently.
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
