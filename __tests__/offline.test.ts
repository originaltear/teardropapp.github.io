import AsyncStorage from '@react-native-async-storage/async-storage';
import { autoProvisionAppleProfile, lookupUsername } from '../lib/account-setup';
import { checkAndSaveAchievements, getEarnedTears, getUnlockedAchievements } from '../lib/achievements';
import { getDefaultCryVisibility, getProfileStats, rememberedCryVisibility } from '../lib/social';
import { forgetProfile, loadProfile, rememberProfile, seenProfile } from '../lib/profile';
import { errorText, NEEDS_CONNECTION } from '../lib/reach';
import { supabase } from '../lib/supabase';
import { cryAt } from './helpers';

jest.mock('../lib/upload', () => ({ uploadLocalFile: jest.fn(async () => null) }));
jest.mock('../lib/image', () => ({ compressForUpload: jest.fn(async (u: string) => u) }));

const from = supabase.from as jest.Mock;
const rpc = supabase.rpc as jest.Mock;
const offline = { data: null, error: { message: 'fetch failed', code: '' } };
const user: any = { id: 'me', app_metadata: { provider: 'apple' }, user_metadata: { name: 'Ann Lee' } };

/** Every query ends in `reads`, and every update is recorded and ends in `writes`. */
function database(reads: any, writes: any = { data: null, error: null }) {
  const written: any[] = [];
  const chain = (answer: any): any => new Proxy({}, {
    get: (_t, key) => key === 'then'
      ? (ok: any, bad: any) => Promise.resolve(answer).then(ok, bad)
      : (arg: any) => {
        if (key === 'update' || key === 'insert') { written.push(arg); return chain(writes); }
        return chain(answer);
      },
  });
  from.mockImplementation(() => chain(reads));
  // The two lookups that only answer about what you may know.
  const others = rpc.getMockImplementation();
  rpc.mockImplementation((name: string, args: any) => (/^get_(my_private_profile|profile_card)$/.test(name)
    ? { maybeSingle: async () => (reads.error ? reads : { data: { bio: null, notification_preferences: null }, error: null }) }
    : others!(name, args)));
  return written;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  (supabase.auth as any).getUser = jest.fn(async () => ({ data: { user } }));
  (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { user } }, error: null });
  rpc.mockImplementation(async () => ({ data: false, error: null }));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

test('no connection is not the same as having no username', async () => {
  database(offline);
  expect(await lookupUsername('me')).toBe('unknown');
  database({ data: { username: null }, error: null });
  expect(await lookupUsername('me')).toBe('no');
  database({ data: { username: 'ann' }, error: null });
  expect(await lookupUsername('me')).toBe('yes');
});

test('an Apple account that cannot be reached is left alone', async () => {
  rpc.mockImplementation(async () => offline);
  const written = database(offline);
  expect(await autoProvisionAppleProfile(user)).toBe('unknown');
  expect(written).toEqual([]);
});

test('a new Apple account gets a name', async () => {
  const written = database({ data: null, error: null });
  expect(await autoProvisionAppleProfile(user)).toBe('yes');
  expect(written[0].username).toMatch(/^annlee_\d{4}$/);
});

test('old achievements are not celebrated again without a connection', async () => {
  const written = database(offline);
  expect(await checkAndSaveAchievements([cryAt(2026, 5, 1)], { user } as any)).toEqual([]);
  expect(written).toEqual([]);
});

test('an unknown default is private, and a known one is remembered', async () => {
  database(offline);
  expect(await getDefaultCryVisibility()).toBe('only_me');
  database({ data: { profile_visibility: 'followers' }, error: null });
  expect(await getDefaultCryVisibility()).toBe('followers');
  database(offline);
  expect(await getDefaultCryVisibility()).toBe('followers');
  database({ data: { profile_visibility: 'only_me' }, error: null });
  await getDefaultCryVisibility();
  expect(await rememberedCryVisibility()).toBe('only_me');
});

test('a profile that could not be read is marked, so it is never saved over', async () => {
  database(offline);
  expect((await loadProfile()).unknown).toBe(true);
  database({ data: { display_name: 'Ann', bio: null, avatar_uri: null }, error: null });
  expect((await loadProfile()).unknown).toBeUndefined();
  database(offline);
  expect(await loadProfile()).toMatchObject({ displayName: 'Ann', unknown: true });
});

test('a missing connection is explained, a real answer is passed on', () => {
  expect(errorText({ name: 'AuthRetryableFetchError', message: 'Network request failed', status: 0 })).toBe(NEEDS_CONNECTION);
  expect(errorText({ message: 'TypeError: Network request failed' })).toBe(NEEDS_CONNECTION);
  expect(errorText({ name: 'AuthApiError', message: 'Invalid login credentials', status: 400 })).toBe('Invalid login credentials');
});

test('numbers and badges that could not be read are not zero', async () => {
  database(offline);
  expect(await getProfileStats('me')).toBeNull();
  expect(await getEarnedTears('me')).toBeNull();
  expect(await getUnlockedAchievements('me')).toBeNull();
});

test('what was seen last is kept, for that account only', async () => {
  rememberProfile('me', { username: 'ann' });
  rememberProfile('me', { stats: { cry_count: 3, follower_count: 2, following_count: 1 } });
  await new Promise(r => setTimeout(r, 20));
  expect(await seenProfile('me')).toMatchObject({ username: 'ann', stats: { follower_count: 2 } });
  expect((await seenProfile('someone-else')).username).toBeUndefined();
  await forgetProfile();
  expect((await seenProfile('me')).username).toBeUndefined();
});
