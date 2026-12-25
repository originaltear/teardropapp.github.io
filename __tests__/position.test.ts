import * as Location from 'expo-location';
import { ageOf, agoInWords, findPosition, isFresh, lastKnown, newest } from '../lib/position';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3, High: 4 },
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const last = Location.getLastKnownPositionAsync as jest.Mock;
const live = Location.getCurrentPositionAsync as jest.Mock;
const place = (latitude: number, timestamp: number) => ({ coords: { latitude, longitude: 12 }, timestamp });
const find = (ms = 50) => findPosition(ms, Location.Accuracy.High);

beforeEach(() => { last.mockResolvedValue(null); live.mockResolvedValue(null); });

it('uses a place the phone found moments ago', async () => {
  last.mockResolvedValue(place(1, Date.now() - 5000));
  expect((await find())?.latitude).toBe(1);
  expect(live).not.toHaveBeenCalled();
});

it('looks again when the last place is old, even if the phone hands it out as new', async () => {
  last.mockResolvedValue(place(1, Date.now() - 3 * 3600_000));
  live.mockResolvedValue(place(2, Date.now()));
  const found = await find();
  expect(found?.latitude).toBe(2);
  expect(isFresh(found)).toBe(true);
});

it('answers nothing, rather than something old, when the phone cannot tell', async () => {
  last.mockResolvedValue(place(1, Date.now() - 3 * 3600_000));
  live.mockReturnValue(new Promise(() => {}));
  expect(await find(20)).toBeNull();
  live.mockRejectedValue(new Error('off'));
  expect(await find()).toBeNull();
});

it('keeps the time an old place is from', async () => {
  const at = Date.now() - 3600_000;
  last.mockResolvedValue(place(1, at));
  expect(await lastKnown()).toEqual({ latitude: 1, longitude: 12, at });
  last.mockRejectedValue(new Error('no permission'));
  expect(await lastKnown()).toBeNull();
});

it('lets a new place win although the phone thinks the old one is from tomorrow', async () => {
  last.mockResolvedValue(place(1, Date.now() + 86_400_000));
  const old = await lastKnown();
  expect(old!.at).toBeLessThanOrEqual(Date.now());
  const now = { latitude: 2, longitude: 12, at: Date.now() + 1 };
  expect(newest(old, now)).toBe(now);
});

it('goes by the newest of two', () => {
  const a = { latitude: 1, longitude: 0, at: 10 }, b = { latitude: 2, longitude: 0, at: 20 };
  expect(newest(a, b)).toBe(b);
  expect(newest(b, a)).toBe(b);
  expect(newest(a, null)).toBe(a);
  expect(newest(null, null)).toBeNull();
});

it('does not take a clock that is ahead for an old place', () => {
  expect(ageOf({ latitude: 0, longitude: 0, at: 1000 }, 500)).toBe(0);
  expect(isFresh(null)).toBe(false);
});

it('says how long ago', () => {
  const m = 60_000;
  expect(agoInWords(11 * m)).toBe('11 minutes ago');
  expect(agoInWords(61 * m)).toBe('1 hour ago');
  expect(agoInWords(5 * 60 * m)).toBe('5 hours ago');
  expect(agoInWords(50 * 60 * m)).toBe('2 days ago');
});
