import { closingComment } from '../lib/wrapped-comments';
import {
  computeWrapped, criesInYear, currentWrappedYear, daysUntilWrapped, isWrappedEnabled, getWrappedRank,
} from '../lib/wrapped';
import { supabase } from '../lib/supabase';
import { EMOTIONS, QUICK_EMOTION } from '../lib/emotions';
import { cryAt } from './helpers';

describe('computeWrapped', () => {
  test('no cries: an empty recap, not a crash', () => {
    const d = computeWrapped([], 2026);
    expect(d).toMatchObject({
      total: 0, hasEnough: false, topEmotion: null, busiestMonth: null, daysLogged: 0,
      avgIntensity: 0, firstCry: null, lastCry: null,
    });
    expect(d.timeOfDay.dominant).toBeNull();
    expect(d.monthly).toHaveLength(12);
  });

  test('one cry is enough', () => {
    const d = computeWrapped([cryAt(2026, 5, 3, 21, 0, { note: 'it  was a\nlot' })], 2026);
    expect(d).toMatchObject({ total: 1, hasEnough: true, daysLogged: 1, notesWritten: 1, wordsWritten: 4 });
    expect(d.topEmotion).toMatchObject({ id: 'joy', count: 1, pct: 100 });
    expect(d.timeOfDay).toMatchObject({ peakHour: 21, dominant: { id: 'evening' } });
    expect(d.busiestMonth).toEqual({ label: 'May', count: 1 });
  });

  test('New Year splits at local midnight', () => {
    const cries = [cryAt(2026, 12, 31, 23, 59), cryAt(2027, 1, 1, 0, 0)];
    expect(computeWrapped(cries, 2026).total).toBe(1);
    expect(computeWrapped(cries, 2027).total).toBe(1);
    expect(criesInYear(cries, 2026)).toBe(1);
  });

  test('months split at local midnight, including a leap day', () => {
    const d = computeWrapped([
      cryAt(2028, 1, 31, 23, 59), cryAt(2028, 2, 1, 0, 0), cryAt(2028, 2, 29, 23, 30), cryAt(2028, 3, 1, 0, 10),
    ], 2028);
    expect(d.monthly.slice(0, 3).map(m => m.value)).toEqual([1, 2, 1]);
    expect(d.daysLogged).toBe(4);
  });

  test('the nights the clocks change count as one day each', () => {
    const d = computeWrapped([
      cryAt(2026, 3, 29, 0, 30), cryAt(2026, 3, 29, 23, 30),
      cryAt(2026, 10, 25, 0, 30), cryAt(2026, 10, 25, 23, 30),
    ], 2026);
    expect(d.daysLogged).toBe(2);
  });

  test('quick logs count as cries but never as a feeling', () => {
    const d = computeWrapped([
      cryAt(2026, 6, 1, 10, 0, { emotion: QUICK_EMOTION }),
      cryAt(2026, 6, 2, 10, 0, { emotion: 'relief' }),
    ], 2026);
    expect(d).toMatchObject({ total: 2, quickLogs: 1 });
    expect(d.spectrum).toHaveLength(1);
    expect(d.spectrum[0]).toMatchObject({ id: 'relief', pct: 100 });
  });

  test('only quick logs: a total without a top feeling', () => {
    const d = computeWrapped([cryAt(2026, 6, 1, 10, 0, { emotion: QUICK_EMOTION })], 2026);
    expect(d).toMatchObject({ total: 1, hasEnough: true, topEmotion: null, spectrum: [] });
  });

  test('a feeling this version does not know is counted without crashing', () => {
    const d = computeWrapped([cryAt(2026, 6, 1, 10, 0, { emotion: 'from_the_future' })], 2026);
    expect(d).toMatchObject({ total: 1, topEmotion: null });
  });

  test('a tie goes to the feeling felt last, whatever order the cries arrive in', () => {
    const rage = cryAt(2026, 4, 1, 10, 0, { emotion: 'rage' });
    const joy = cryAt(2026, 4, 2, 10, 0, { emotion: 'joy' });
    for (const list of [[rage, joy], [joy, rage]]) {
      const d = computeWrapped(list, 2026);
      expect(d.topTied).toBe(true);
      expect(d.topEmotion?.id).toBe('joy');
    }
  });

  test('one country under two spellings is one country', () => {
    const d = computeWrapped([
      cryAt(2026, 4, 1, 10, 0, { country: 'Danmark', countryCode: 'DK' }),
      cryAt(2026, 4, 2, 10, 0, { country: 'Denmark', countryCode: 'dk' }),
      cryAt(2026, 4, 3, 10, 0),
    ], 2026);
    expect(d.countries).toHaveLength(1);
    expect(d.countries[0].count).toBe(2);
  });

  test('500 cries: every total adds up', () => {
    const cries = Array.from({ length: 500 }, (_, i) =>
      cryAt(2026, (i % 12) + 1, (i % 28) + 1, i % 24, 0, { emotion: EMOTIONS[i % EMOTIONS.length].id }));
    const d = computeWrapped(cries, 2026);
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    expect(d.total).toBe(500);
    expect(sum(d.monthly.map(m => m.value))).toBe(500);
    expect(sum(d.timeOfDay.hourly)).toBe(500);
    expect(sum(d.timeOfDay.buckets.map(b => b.count))).toBe(500);
    expect(sum(d.spectrum.map(s => s.count))).toBe(500);
  });
});

describe('when the recap opens', () => {
  test('January still belongs to the year that ended', () => {
    expect(currentWrappedYear(new Date(2027, 0, 31, 23, 59))).toBe(2026);
    expect(currentWrappedYear(new Date(2027, 1, 1))).toBe(2027);
  });

  test('the countdown reaches 0 on December 1 and never goes below', () => {
    expect(daysUntilWrapped(new Date(2026, 10, 30, 23, 59))).toBe(1);
    expect(daysUntilWrapped(new Date(2026, 11, 1, 0, 0))).toBe(0);
    expect(daysUntilWrapped(new Date(2026, 11, 31, 23, 59))).toBe(0);
  });
});

describe('server answers', () => {
  test('a failed rank lookup hides the card', async () => {
    (supabase.rpc as jest.Mock).mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    expect(await getWrappedRank(2026)).toEqual({ country: null, globalTopPct: null, countryTopPct: null });
  });

  test('development builds always open the recap', async () => {
    expect(await isWrappedEnabled()).toBe(true);
  });
});

test('two cries on one day are not called two days', () => {
  const seed: any = { year: 2026, userId: 'me' };
  expect(closingComment(seed, { total: 2, days: 1, heavy: false })).toMatch(/one day/);
  expect(closingComment(seed, { total: 2, days: 2, heavy: false })).toMatch(/^Two days/);
});
