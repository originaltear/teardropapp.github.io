/**
 * lib/wrapped-comments.ts — the voice of "Your Year in Tears".
 *
 * Each card gets one line, picked from a bank that matches the user's actual
 * numbers. The pick is seeded on userId + year + cardId, so the same person
 * sees the same line every time (the card gets screenshotted) while two people
 * with the same stats still tend to read different lines.
 *
 * Tone: warm, and plain where it matters. People log real pain here, so the
 * banks never joke about the people who cried the most or at the worst hours,
 * never praise crying less, never give advice, and never toast to more tears.
 * Gentle humour is kept only where the feeling itself is light (joy, onions).
 * Rewritten 19 Nov 2026 after a review found lines like "We respect the
 * restraint", "Please rest" and "less a habit and more a lifestyle".
 *
 * All copy is English — the app is English-only.
 */

// ─── Seeded pick ──────────────────────────────────────────────────────────────

/** Small, stable string hash (djb2). Deterministic across sessions/devices. */
function hash(input: string): number {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) + h + input.charCodeAt(i)) >>> 0;
  }
  return h;
}

function pick(bank: string[], seed: string): string {
  if (bank.length === 0) return '';
  return bank[hash(seed) % bank.length];
}

// ─── Banks ────────────────────────────────────────────────────────────────────

const TOTAL_BANK: Record<string, string[]> = {
  few: [
    'Not many, and each one was real.',
    'A few moments, all of them yours.',
  ],
  some: [
    'A steady year of feeling things.',
    'Enough to see a shape forming.',
    'You kept coming back to write it down.',
  ],
  many: [
    'A full year, heavy in places.',
    'You went through it, and you kept track.',
  ],
  epic: [
    'You kept coming back to put it down.',
    'A heavy year, and you kept track of it.',
  ],
};

const EMOTION_BANK: Record<string, string[]> = {
  joy: ['Happy tears counted too.', 'Crying because it was good, actually.'],
  rage: ['Anger was the loudest voice this year.', 'A lot of it was fury. That is allowed.'],
  anxiety: ['Your nervous system had a lot to say.', 'Anxiety took the wheel more than once.'],
  heartbreak: ['Heartbreak led the way. That is a heavy one to carry.', 'The heart did a lot of the work this year.'],
  bittersweet: ['Mostly the good-and-sad kind.', 'Bittersweet. The most honest feeling there is.'],
  exhausted: ['Tired, all the way down. You still showed up.', 'Tired. Deeply tired.'],
  relief: ['Mostly the letting-go kind.', 'Relief. Something finally gave way.'],
  overwhelmed: ['It was a lot. You said so, often.', 'Overwhelmed was the word of the year.'],
  mixed: ['Too much at once to name.', 'A bit of everything, all at once.'],
  idk: ['Sometimes there is no word for it.', 'Unnamed, but still felt. That counts.'],
  pain: ['Some of it hurt in a way you could feel.', 'Pain was the one that kept coming back.'],
  cutting_onions: ['Officially, it was the onions.', 'The onions win this year.'],
  _default: ['This one showed up more than any other.', 'The feeling that defined your year.'],
};

const TIME_BANK: Record<string, string[]> = {
  night: ['The world was asleep. You were not.', 'Mostly after midnight, when it was quiet.'],
  morning: ['Mornings, before the day got going.', 'It tended to arrive early.'],
  afternoon: ['Right in the middle of the day.', 'Afternoons were when it surfaced.'],
  evening: ['The day ended, and it all caught up.', 'Evenings were when it landed.'],
};

const CLOSING_BANK: string[] = [
  'You felt it all. That is not nothing.',
  'That was your year. It counted.',
  'Every drop has its place now.',
];

/** For a year where most of what was felt was heavy: no flourish, just true. */
const CLOSING_HEAVY = 'That was a lot to carry. You carried it.';

// ─── Bucketing ────────────────────────────────────────────────────────────────

function totalBucket(total: number): string {
  if (total < 10) return 'few';
  if (total < 50) return 'some';
  if (total < 150) return 'many';
  return 'epic';
}

// ─── Public API ───────────────────────────────────────────────────────────────

export interface CommentSeed {
  userId: string;
  year: number;
}

const seedFor = (s: CommentSeed, cardId: string) => `${s.userId}:${s.year}:${cardId}`;

export function totalComment(total: number, seed: CommentSeed): string {
  return pick(TOTAL_BANK[totalBucket(total)], seedFor(seed, 'total'));
}

export function emotionComment(emotionId: string | null, seed: CommentSeed): string {
  const bank = (emotionId && EMOTION_BANK[emotionId]) || EMOTION_BANK._default;
  return pick(bank, seedFor(seed, 'emotion'));
}

export function timeComment(bucketId: string | null, seed: CommentSeed): string {
  const bank = (bucketId && TIME_BANK[bucketId]) || TIME_BANK.evening;
  return pick(bank, seedFor(seed, 'time'));
}

/**
 * The last line of the recap. A year of one or two cries gets its own words:
 * "you felt it all" is not true of a single day, and it should never sound like
 * a year that was too small.
 */
export function closingComment(seed: CommentSeed, opts: { total: number; days: number; heavy: boolean }): string {
  if (opts.total === 1) return 'One day is enough to count.';
  if (opts.total === 2) {
    return opts.days === 1 ? 'Two tears in one day, and both of them counted.' : 'Two days, and both of them counted.';
  }
  if (opts.heavy) return CLOSING_HEAVY;
  return pick(CLOSING_BANK, seedFor(seed, 'closing'));
}
