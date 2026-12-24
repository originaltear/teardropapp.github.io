import {
  byYear, computeMonth, fitDrops, monthTiles, fitRow, DROP_PITCH_X, DROP_PITCH_Y, monthRange, needsPro, parseMonth, pastMonths,
  reactionsInWords,
} from '../lib/month';
import { computePeriod, computeWrapped } from '../lib/wrapped';
import { EMOTIONS, QUICK_EMOTION } from '../lib/emotions';
import { cryAt } from './helpers';

const quick = { emotion: QUICK_EMOTION };
const felt = (emotion: string) => ({ emotion });
/** `n` cries on different days, weekdays and hours. */
const spread = (y: number, m: number, n: number, emotion = 'heartbreak') =>
  Array.from({ length: n }, (_, i) => cryAt(y, m, 1 + i, (i * 7) % 24, 0, { emotion }));

describe('which month', () => {
  const now = new Date(2027, 0, 1, 0, 0);

  test('the month is over at local midnight, also at New Year', () => {
    const cries = [cryAt(2026, 12, 31, 23, 59), cryAt(2027, 1, 1, 0, 0)];
    expect(pastMonths(cries, new Date(2026, 11, 31, 23, 59))).toEqual([]);
    expect(pastMonths(cries, now)).toEqual([{ key: '2026-12', total: 1 }]);
    expect(pastMonths(cries, new Date(2027, 1, 1))).toEqual([{ key: '2027-01', total: 1 }, { key: '2026-12', total: 1 }]);
  });

  test('months without tears are not there', () => {
    expect(pastMonths([cryAt(2026, 8, 3), cryAt(2026, 11, 3), cryAt(2026, 11, 9)], now))
      .toEqual([{ key: '2026-11', total: 2 }, { key: '2026-08', total: 1 }]);
    expect(pastMonths([], now)).toEqual([]);
  });

  test('a link can only open a month that is over', () => {
    expect(parseMonth('2026-12', now)).toBe('2026-12');
    for (const bad of ['2027-01', '2027-02', '2026-13', '2026-00', '2026-1', 'x', '', undefined, ['2026-12']]) {
      expect(parseMonth(bad, now)).toBeNull();
    }
  });

  test('the newest month with tears is free, also when it is long ago', () => {
    const months = pastMonths([cryAt(2026, 8, 3), cryAt(2026, 6, 3)], now);
    expect(needsPro('2026-08', months)).toBe(false);
    expect(needsPro('2026-12', months)).toBe(false);
    expect(needsPro('2026-06', months)).toBe(true);
    expect(needsPro('2026-12', [])).toBe(false);
  });

  test('the server is asked for exactly the local month', () => {
    expect(monthRange('2026-12')).toEqual({
      from: new Date(2026, 11, 1).toISOString(), to: new Date(2027, 0, 1).toISOString(),
    });
  });
});

describe('choosing a month', () => {
  test('each month with tears, with what was felt most', () => {
    const cries = [
      cryAt(2026, 11, 9, 9, 0, felt('rage')), cryAt(2026, 11, 3, 9, 0, felt('joy')),
      cryAt(2026, 8, 3, 9, 0, quick), cryAt(2025, 12, 31, 23, 59, felt('relief')),
    ];
    expect(monthTiles(cries)).toEqual([
      { key: '2026-11', total: 2, emotion: 'rage' }, { key: '2026-08', total: 1, emotion: null },
      { key: '2025-12', total: 1, emotion: 'relief' },
    ]);
  });

  test('the calendar also has the current month, once', () => {
    const now = new Date(2026, 11, 24);
    expect(monthTiles([], now)).toEqual([{ key: '2026-12', total: 0, emotion: null }]);
    expect(monthTiles([cryAt(2026, 12, 3)], now)).toEqual([{ key: '2026-12', total: 1, emotion: 'joy' }]);
  });

  test('newest year first, and January first inside it', () => {
    const cries = [cryAt(2026, 11, 1), cryAt(2026, 2, 1), cryAt(2025, 12, 1), cryAt(2025, 6, 1)];
    expect(byYear(monthTiles(cries)).map(y => [y.year, y.months.map(m => m.key)])).toEqual([
      ['2026', ['2026-02', '2026-11']], ['2025', ['2025-06', '2025-12']],
    ]);
  });
});

describe('the calendar', () => {
  const shape = (key: string) => {
    const { weeks } = computeMonth([], key);
    return { rows: weeks.length, days: weeks.flat().filter(Boolean).length, first: weeks[0].findIndex(Boolean) };
  };

  test('28 to 31 days, four to six rows, Monday first', () => {
    expect(shape('2027-02')).toEqual({ rows: 4, days: 28, first: 0 });
    expect(shape('2028-02')).toEqual({ rows: 5, days: 29, first: 1 });
    expect(shape('2026-11')).toEqual({ rows: 6, days: 30, first: 6 });
    expect(shape('2026-12')).toEqual({ rows: 5, days: 31, first: 1 });
    expect(shape('2027-08')).toEqual({ rows: 6, days: 31, first: 6 });
  });

  test('every row is a whole week and the days are in order', () => {
    for (let m = 1; m <= 12; m++) {
      const { weeks } = computeMonth([], `2026-${String(m).padStart(2, '0')}`);
      expect(weeks.every(w => w.length === 7)).toBe(true);
      const days = weeks.flat().filter(d => d !== null).map(d => d!.day);
      expect(days).toEqual(days.map((_, i) => i + 1));
    }
  });

  test('a cry is on the day it was where the phone is, also when the clocks change', () => {
    const m = computeMonth([
      cryAt(2026, 3, 1, 0, 5), cryAt(2026, 3, 29, 0, 30), cryAt(2026, 3, 29, 23, 30), cryAt(2026, 3, 31, 23, 59),
      cryAt(2026, 2, 28, 23, 59), cryAt(2026, 4, 1, 0, 0),
    ], '2026-03');
    expect(m.total).toBe(4);
    expect(m.weeks.flat().filter(d => d?.count).map(d => [d!.day, d!.count])).toEqual([[1, 1], [29, 2], [31, 1]]);
  });

  test('a day shows what was felt most, the latest when it is a tie, and a feeling before none', () => {
    const day = (...e: string[]) => computeMonth(e.map((x, i) => cryAt(2026, 5, 4, 8 + i, 0, felt(x))), '2026-05')
      .weeks.flat().find(d => d?.count)!.emotion;
    expect(day('joy', 'rage', 'joy')).toBe('joy');
    expect(day('joy', 'rage')).toBe('rage');
    expect(day('relief', QUICK_EMOTION, QUICK_EMOTION)).toBe('relief');
    expect(day(QUICK_EMOTION)).toBeNull();
  });
});

describe('what it says', () => {
  const line = (...cries: ReturnType<typeof cryAt>[]) => computeMonth(cries, '2026-11').line;

  test('no tears: nothing to say, and no crash', () => {
    expect(computeMonth([], '2026-11')).toMatchObject({
      total: 0, daysLogged: 0, feelings: [], withoutFeeling: 0, drops: [], line: '', comparison: null,
    });
  });

  test('one tear', () => {
    const m = computeMonth([cryAt(2026, 11, 26, 2, 0), ...spread(2026, 10, 5)], '2026-11');
    expect(m).toMatchObject({ title: 'One day in November', line: 'A Thursday, late at night.', comparison: null });
  });

  // 1, 8, 15 and 22 November 2026 are Sundays.
  test('what most of them have in common', () => {
    expect(line(cryAt(2026, 11, 1, 20), cryAt(2026, 11, 8, 19), cryAt(2026, 11, 15, 21), cryAt(2026, 11, 11, 9), cryAt(2026, 11, 27, 13)))
      .toBe('Five tears, mostly on Sunday evenings.');
    expect(line(cryAt(2026, 11, 2, 20), cryAt(2026, 11, 4, 19), cryAt(2026, 11, 13, 9))).toBe('Three tears, mostly in the evening.');
    expect(line(cryAt(2026, 11, 1, 2), cryAt(2026, 11, 8, 3), cryAt(2026, 11, 15, 1))).toBe('Three tears, all late at night.');
    expect(line(cryAt(2026, 11, 1, 2), cryAt(2026, 11, 8, 9), cryAt(2026, 11, 15, 14))).toBe('Three tears, all on Sundays.');
    expect(line(cryAt(2026, 11, 2, 9), cryAt(2026, 11, 3, 10))).toBe('Two tears, both in the morning.');
  });

  test('nothing in common', () => {
    expect(line(cryAt(2026, 11, 2, 9), cryAt(2026, 11, 3, 20))).toBe('Two tears, on two different days.');
    expect(line(cryAt(2026, 11, 2, 9), cryAt(2026, 11, 2, 20))).toBe('Two tears, both on the same day.');
    expect(line(cryAt(2026, 11, 2, 9), cryAt(2026, 11, 2, 20), cryAt(2026, 11, 2, 23))).toBe('Three tears, all on the same day.');
  });

  test('many: a figure instead of a word', () => {
    expect(computeMonth(spread(2026, 11, 12), '2026-11').line).toMatch(/^Twelve tears, /);
    expect(computeMonth(spread(2026, 11, 13), '2026-11').line).toMatch(/^13 tears, /);
  });

  test('quick logs are tears without a feeling', () => {
    const m = computeMonth([cryAt(2026, 11, 2, 9, 0, quick), cryAt(2026, 11, 5, 9, 0, felt('relief')), cryAt(2026, 11, 7, 9, 0, quick)], '2026-11');
    expect(m).toMatchObject({ total: 3, withoutFeeling: 2, drops: [null, 'relief', null] });
    expect(m.feelings).toHaveLength(1);
    const only = computeMonth([cryAt(2026, 11, 2, 9, 0, quick)], '2026-11');
    expect(only).toMatchObject({ total: 1, withoutFeeling: 1, feelings: [], line: 'A Monday, in the morning.' });
  });
});

describe('compared with the month before', () => {
  const sentence = (now: number, before: number, happy = 0) => computeMonth([
    ...spread(2026, 10, before), ...spread(2026, 11, now - happy), ...spread(2026, 11, happy, 'joy'),
  ], '2026-11').comparison?.sentence;

  test('more, less, and about as often', () => {
    expect(sentence(5, 2)).toBe('You cried more than in October.');
    expect(sentence(4, 6)).toBe('You cried less than in October.');
    expect(sentence(5, 5)).toBe('You cried about as often as in October.');
    expect(sentence(5, 4)).toBe('You cried about as often as in October.');
    expect(sentence(5, 6)).toBe('You cried about as often as in October.');
    expect(sentence(2, 1)).toBe('You cried about as often as in October.');
  });

  test('happy tears', () => {
    expect(sentence(4, 6, 2)).toBe('You cried less than in October, and two were happy tears.');
    expect(sentence(6, 3, 3)).toBe('You cried more than in October, but three were happy tears.');
    expect(sentence(5, 5, 1)).toBe('You cried about as often as in October, and one was a happy tear.');
    expect(sentence(2, 1, 2)).toBe('You cried about as often as in October, and both were happy tears.');
    expect(sentence(5, 1, 5)).toBe('You cried more than in October, but all five were happy tears.');
  });

  test('left out for one tear, and after a month without any', () => {
    expect(sentence(1, 6)).toBeUndefined();
    expect(sentence(5, 0)).toBeUndefined();
    expect(computeMonth([...spread(2026, 9, 4), ...spread(2026, 11, 4)], '2026-11').comparison).toBeNull();
  });

  test('January looks back at December of the year before', () => {
    const c = computeMonth([...spread(2026, 12, 6, 'rage'), ...spread(2027, 1, 3)], '2027-01').comparison;
    expect(c?.sentence).toBe('You cried less than in December.');
    expect(c?.before).toEqual({ name: 'December', drops: Array(6).fill('rage') });
  });
});

describe('there for each other', () => {
  test('only what is above zero', () => {
    expect(reactionsInWords({ hugs: 0, likes: 0, comments: 0 })).toBeNull();
    expect(reactionsInWords({ hugs: 1, likes: 0, comments: 0 })).toBe('a hug');
    expect(reactionsInWords({ hugs: 3, likes: 0, comments: 1 })).toBe('3 hugs and a comment');
    expect(reactionsInWords({ hugs: 5, likes: 4, comments: 2 })).toBe('5 hugs, 4 likes and 2 comments');
  });
});

describe('fitting it in', () => {
  test('a row of drops never gets longer than its room', () => {
    expect(fitRow(6, 8)).toEqual({ shown: 6, more: 0 });
    expect(fitRow(8, 8)).toEqual({ shown: 8, more: 0 });
    expect(fitRow(18, 8)).toEqual({ shown: 6, more: 12 });
    expect(fitRow(3, 1)).toEqual({ shown: 0, more: 3 });
  });

  test('any number of drops stays inside the poster', () => {
    for (const n of [1, 2, 5, 6, 13, 31, 62, 150, 400]) {
      const size = fitDrops(n, 900, 560, 170);
      const rows = Math.ceil(n / Math.floor(900 / (size * DROP_PITCH_X)));
      expect(rows * size * DROP_PITCH_Y).toBeLessThanOrEqual(560);
    }
    expect(fitDrops(5, 900, 560, 170)).toBe(170);
  });
});

test('twelve months add up to the year', () => {
  const cries = Array.from({ length: 200 }, (_, i) =>
    cryAt(2026, 1 + (i % 12), 1 + (i * 5) % 28, (i * 11) % 24, 0, { emotion: EMOTIONS[i % 12].id }));
  const months = Array.from({ length: 12 }, (_, i) => computeMonth(cries, `2026-${String(i + 1).padStart(2, '0')}`));
  const year = computeWrapped(cries, 2026);
  expect(months.map(m => m.total)).toEqual(year.monthly.map(m => m.value));
  expect(months.reduce((n, m) => n + m.daysLogged, 0)).toBe(year.daysLogged);
  expect(computePeriod(cries, new Date(2026, 0, 1), new Date(2027, 0, 1))).toMatchObject({ total: 200, spectrum: year.spectrum });
});
