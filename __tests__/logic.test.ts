import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { isNewerVersion } from '../lib/update-check';
import { shouldAskForPush, markPushAsked } from '../lib/push-ask';
import { localDayKey, timeAgo } from '../lib/format';
import { isQuickLog } from '../lib/quick-log';
import { EMOTIONS, emotionById, isQuickEmotion, QUICK_EMOTION } from '../lib/emotions';
import { supabase } from '../lib/supabase';
import { cryAt } from './helpers';

jest.mock('expo-notifications', () => ({ getPermissionsAsync: jest.fn() }));

describe('isNewerVersion', () => {
  test.each([
    ['1.2.0', '1.1.5', true],
    ['1.10.0', '1.9.9', true],
    ['2.0', '1.9.9', true],
    ['1.1.5', '1.1.5', false],
    ['1.2', '1.2.0', false],
    ['1.1.5', '1.2.0', false],
    ['', '1.1.5', false],
    ['nonsense', '1.1.5', false],
  ])('%s over %s: %s', (latest, current, expected) => {
    expect(isNewerVersion(latest, current)).toBe(expected);
  });
});

describe('asking for notifications', () => {
  const perm = Notifications.getPermissionsAsync as jest.Mock;
  const session = supabase.auth.getSession as jest.Mock;
  const NOW = new Date(2026, 11, 23, 12).getTime();
  let now: jest.SpyInstance;

  beforeEach(async () => {
    await AsyncStorage.clear();
    session.mockResolvedValue({ data: { session: { user: { id: 'u' } } } });
    perm.mockResolvedValue({ status: 'undetermined', canAskAgain: true });
    now = jest.spyOn(Date, 'now').mockReturnValue(NOW);
  });
  afterEach(() => now.mockRestore());

  test('asks a new person', async () => expect(await shouldAskForPush('cry')).toBe(true));

  test('never asks a guest, someone who said yes, or someone the phone will not ask again', async () => {
    session.mockResolvedValueOnce({ data: { session: null } });
    expect(await shouldAskForPush('cry')).toBe(false);
    perm.mockResolvedValueOnce({ status: 'granted', canAskAgain: true });
    expect(await shouldAskForPush('cry')).toBe(false);
    perm.mockResolvedValueOnce({ status: 'denied', canAskAgain: false });
    expect(await shouldAskForPush('cry')).toBe(false);
  });

  test('the second ask waits a day and for a follow, and there is no third', async () => {
    await markPushAsked();
    expect(await shouldAskForPush('follow')).toBe(false);
    now.mockReturnValue(NOW + 86_400_000);
    expect(await shouldAskForPush('cry')).toBe(false);
    expect(await shouldAskForPush('follow')).toBe(true);
    await markPushAsked();
    now.mockReturnValue(NOW + 30 * 86_400_000);
    expect(await shouldAskForPush('follow')).toBe(false);
  });

  test('an error never leads to an ask', async () => {
    perm.mockRejectedValueOnce(new Error('no'));
    expect(await shouldAskForPush('cry')).toBe(false);
  });
});

describe('dates', () => {
  test('a cry just after midnight belongs to that day, not the one before', () => {
    expect(localDayKey(new Date(2026, 9, 9, 0, 5).toISOString())).toBe('2026-10-09');
    expect(localDayKey(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01');
  });

  test('timeAgo', () => {
    const ago = (s: number) => timeAgo(new Date(Date.now() - s * 1000).toISOString());
    expect(ago(5)).toBe('Just now');
    expect(ago(300)).toBe('5m ago');
    expect(ago(7200)).toBe('2h ago');
    expect(ago(3 * 86400)).toBe('3d ago');
    expect(ago(-3600)).toBe('Just now');
  });
});

describe('feelings', () => {
  test('ids are unique, and an unknown one gives nothing instead of throwing', () => {
    expect(new Set(EMOTIONS.map(e => e.id)).size).toBe(EMOTIONS.length);
    expect(emotionById('from_the_future')).toBeUndefined();
  });

  test('"Quick log" is not a feeling', () => {
    expect(emotionById(QUICK_EMOTION)).toBeUndefined();
    expect(isQuickEmotion(QUICK_EMOTION)).toBe(true);
  });

  test('a cry with any detail is no longer a quick log', () => {
    expect(isQuickLog(cryAt(2026, 5, 1))).toBe(true);
    expect(isQuickLog(cryAt(2026, 5, 1, 12, 0, { note: 'x' }))).toBe(false);
    expect(isQuickLog(cryAt(2026, 5, 1, 12, 0, { tags: [] }))).toBe(true);
  });
});

test('sound is counted in minutes and seconds', () => {
  const { minutes } = require('../lib/format');
  expect([0, 7.9, 59.99, 60, 300, 750, -1].map(minutes)).toEqual(['0:00', '0:07', '0:59', '1:00', '5:00', '12:30', '0:00']);
});
