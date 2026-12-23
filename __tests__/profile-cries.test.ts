import { byCountry, fanOut, fitsOneMap, groupByMonth, lastThirtyDays, regionFor, startRegion, type ProfileCry } from '../lib/profile-cries';
import { localDayKey } from '../lib/format';

let n = 0;
const cry = (at: Date, over: Partial<ProfileCry> = {}): ProfileCry => ({
  id: String(n++), created_at: at.toISOString(), emotion: 'relief', intensity: 3, note: null,
  latitude: 55.6, longitude: 12.5, country: 'Denmark', country_code: 'DK', place_name: null, ...over,
});
const now = new Date(2026, 11, 23, 18);

test('months are split where the reader is, newest first', () => {
  const months = groupByMonth([
    cry(new Date(2026, 11, 1, 0, 30)), cry(new Date(2026, 10, 30, 23, 30)), cry(new Date(2026, 10, 2)),
    cry(new Date(2025, 10, 2)),
  ], now);
  expect(months.map(m => [m.title, m.name, m.cries.length])).toEqual([
    ['December', 'December', 1], ['November', 'November', 2], ['November 2025', 'November', 1],
  ]);
  expect(groupByMonth([], now)).toEqual([]);
});

test('thirty days, today last, coloured by the strongest cry', () => {
  const days = lastThirtyDays([
    cry(new Date(2026, 11, 23, 9), { emotion: 'joy', intensity: 2 }),
    cry(new Date(2026, 11, 23, 8), { emotion: 'anxiety', intensity: 5 }),
    cry(new Date(2026, 10, 24, 1)),    // day 1 of 30
    cry(new Date(2026, 10, 23, 23)),   // one day too old
  ], now);
  expect(days).toHaveLength(30);
  expect(days[29]).toEqual({ key: localDayKey(now), count: 2, emotion: 'anxiety' });
  expect(days[0].count).toBe(1);
  expect(days.reduce((sum, d) => sum + d.count, 0)).toBe(3);
});

test('no day is skipped or doubled when the clocks change', () => {
  for (const end of [new Date(2026, 3, 10, 0, 10), new Date(2026, 10, 10, 23, 50)]) {
    expect(new Set(lastThirtyDays([], end).map(d => d.key)).size).toBe(30);
  }
});

test('the map holds every cry, and one cry is not zoomed in to the doorstep', () => {
  const one = regionFor([{ latitude: 55, longitude: 12 }]);
  expect(one).toEqual({ latitude: 55, longitude: 12, latitudeDelta: 0.3, longitudeDelta: 0.3 });
  const world = regionFor([{ latitude: -80, longitude: -170 }, { latitude: 80, longitude: 170 }]);
  expect(world.latitudeDelta).toBeLessThanOrEqual(130);
  expect(world.longitudeDelta).toBeLessThanOrEqual(340);
});

const dk = () => cry(now);
const us = () => cry(now, { latitude: 40.7, longitude: -74, country: 'USA', country_code: 'US' });
const jp = () => cry(now, { latitude: 35.7, longitude: 139.7, country: 'Japan', country_code: 'JP' });
const es = () => cry(now, { latitude: 41.4, longitude: 2.2, country: 'Spanien', country_code: 'ES' });

test('countries come most cries first, and a tie goes to the latest', () => {
  expect(byCountry([us(), jp(), dk(), dk()]).map(c => [c.name, c.cries.length]))
    .toEqual([['Denmark', 2], ['United States', 1], ['Japan', 1]]);
  expect(byCountry([cry(now, { country: null, country_code: null })])).toEqual([]);
});

test('the map opens where they cried, never in the sea between', () => {
  expect(fitsOneMap([dk(), es()])).toBe(true);
  expect(startRegion([dk(), es()]).latitude).toBeCloseTo(48.5);
  const world = [us(), jp(), dk(), dk()];
  expect(fitsOneMap(world)).toBe(false);
  expect(startRegion(world)).toMatchObject({ latitude: 55.6, longitude: 12.5 });
  expect(startRegion([jp(), us()])).toMatchObject({ longitude: 139.7 });
});

test('it still opens on a cry when no country is known', () => {
  const nowhere = (lng: number) => cry(now, { longitude: lng, country: null, country_code: null });
  expect(startRegion([nowhere(-120), nowhere(120)])).toMatchObject({ longitude: -120 });
});

test('no two drops of a pile are drawn on the same spot', () => {
  const at = Array.from({ length: 40 }, (_, i) => fanOut(i));
  expect(at[0]).toEqual({ x: 0, y: 0 });
  for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) {
    expect(Math.hypot(at[i].x - at[j].x, at[i].y - at[j].y)).toBeGreaterThan(10);
  }
});
