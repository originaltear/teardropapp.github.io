import type * as FlagsModule from '../lib/flags';

const KEY = 'teardrop_features_v1';
let flags: typeof FlagsModule;
let storage: typeof import('@react-native-async-storage/async-storage').default;
let answer: jest.Mock;

const g = globalThis as unknown as { __DEV__: boolean };

/** Every test starts the app from scratch, as a store build. */
beforeEach(async () => {
  jest.resetModules();
  storage = require('@react-native-async-storage/async-storage');
  storage = (storage as any).default ?? storage;
  await storage.clear();
  answer = jest.fn();
  const { supabase } = require('../lib/supabase');
  supabase.from.mockImplementation(() => ({ select: () => ({ eq: () => ({ single: answer }) }) }));
  flags = require('../lib/flags');
  g.__DEV__ = false;
});
afterEach(() => { g.__DEV__ = true; });

const says = (features: unknown) => answer.mockResolvedValueOnce({ data: { features }, error: null });

test('everything is off before the server has answered', () => {
  expect(flags.isFeatureOn('app_lock')).toBe(false);
});

test('the server turns features on one at a time, and off again', async () => {
  says({ month_in_tears: true });
  await flags.loadFeatures();
  expect(flags.isFeatureOn('month_in_tears')).toBe(true);
  expect(flags.isFeatureOn('app_lock')).toBe(false);
  says({ month_in_tears: false });
  await flags.loadFeatures();
  expect(flags.isFeatureOn('month_in_tears')).toBe(false);
});

test('offline keeps the last answer', async () => {
  await storage.setItem(KEY, JSON.stringify({ app_lock: true }));
  answer.mockRejectedValueOnce(new Error('offline'));
  await flags.loadFeatures();
  expect(flags.isFeatureOn('app_lock')).toBe(true);
});

test('a missing column or a server error leaves everything off', async () => {
  answer.mockResolvedValueOnce({ data: null, error: { message: 'column does not exist' } });
  await flags.loadFeatures();
  expect(flags.isFeatureOn('analytics')).toBe(false);
});

test.each([['a string'], [['app_lock']], [null], [{ app_lock: 'true' }], [{ app_lock: 1 }]])(
  'a malformed answer (%j) turns nothing on', async value => {
    says(value);
    await flags.loadFeatures();
    expect(flags.isFeatureOn('app_lock')).toBe(false);
  });

test('unreadable storage does not stop the server answer', async () => {
  await storage.setItem(KEY, '{not json');
  says({ drafts: true });
  await flags.loadFeatures();
  expect(flags.isFeatureOn('drafts')).toBe(true);
});
