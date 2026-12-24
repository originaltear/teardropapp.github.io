/** What a new account goes through, and that nothing is shared before they say so. */
import AsyncStorage from '@react-native-async-storage/async-storage';

let mockOn: Record<string, boolean>;
const saved: any[] = [];
jest.mock('../lib/flags', () => ({ isFeatureOn: (f: string) => !!mockOn[f] }));

import { supabase } from '../lib/supabase';
import { autoProvisionAppleProfile } from '../lib/account-setup';
import { endWelcome, isWelcomePending, momentOf, welcomeSteps } from '../lib/welcome';

beforeEach(() => { mockOn = { signup_first_cry: true, signup_push: true }; saved.length = 0; AsyncStorage.clear(); });

test('everyone is asked who may see their cries, whatever is switched off', () => {
  mockOn = {};
  expect(welcomeSteps({ hasCries: false, askPush: true })).toEqual(['visibility']);
});

test('the rest is only asked when it makes sense', () => {
  expect(welcomeSteps({ hasCries: false, askPush: true })).toEqual(['visibility', 'cry', 'push']);
  expect(welcomeSteps({ hasCries: true, askPush: false })).toEqual(['visibility']);
});

test('a new Apple account is private and goes through the same questions', async () => {
  const table = { update: (v: any) => { saved.push(v); return { eq: () => ({ is: async () => ({ error: null }) }) }; } };
  (supabase as any).auth.getUser = async () => ({ data: { user: null } });
  (supabase.from as jest.Mock).mockReturnValue(table);
  (supabase.rpc as jest.Mock).mockResolvedValue({ data: false, error: null });
  expect(await autoProvisionAppleProfile({ id: 'ny', user_metadata: { name: 'Ny' } } as any)).toBe('yes');
  expect(saved[0].profile_visibility).toBe('only_me');
  expect(await isWelcomePending('ny')).toBe(true);
  expect(await isWelcomePending('en anden')).toBe(false);
  await endWelcome('ny');
  expect(await isWelcomePending('ny')).toBe(false);
});

test('the moment is on the right day and never in the future', () => {
  for (const now of [new Date(2026, 11, 24, 0, 1), new Date(2026, 11, 24, 8, 0), new Date(2026, 11, 24, 23, 59)]) {
    for (const when of ['now', 'today', new Date(2026, 11, 24, 3), new Date(2026, 11, 20, 22)] as const) {
      const at = momentOf(when, now);
      expect(at.getTime()).toBeLessThanOrEqual(now.getTime());
      expect(at.getDate()).toBe(when instanceof Date ? when.getDate() : 24);
    }
  }
});
