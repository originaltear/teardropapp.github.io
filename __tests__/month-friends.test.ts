import AsyncStorage from '@react-native-async-storage/async-storage';
import { getMonthFriends, inviteUsed, offerInvite } from '../lib/month-friends';
import { wantsAny } from '../lib/social';
import { supabase } from '../lib/supabase';

beforeEach(() => AsyncStorage.clear());

describe('the invitation', () => {
  test('left alone two months in a row, it does not come back', async () => {
    expect(await offerInvite('me', '2027-01')).toBe(true);
    expect(await offerInvite('me', '2027-01')).toBe(true);   // the same page opened again
    expect(await offerInvite('me', '2027-02')).toBe(true);
    expect(await offerInvite('me', '2027-03')).toBe(false);
    expect(await offerInvite('someone else', '2027-03')).toBe(true);
  });

  test('used, it may come back', async () => {
    await offerInvite('me', '2027-01');
    await offerInvite('me', '2027-02');
    await inviteUsed('me');
    expect(await offerInvite('me', '2027-03')).toBe(true);
  });
});

describe('hugs, likes and comments', () => {
  const asUser = (id: string | null) =>
    (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: id ? { user: { id } } : null } });

  /** Answers each table with rows, by whether it was asked for what came in or went out. */
  function answers(rows: Record<string, any[] | null>) {
    (supabase.from as jest.Mock).mockImplementation((table: string) => {
      let way = '';
      const q: any = {
        select: (columns: string) => { way = columns.includes('!inner') ? 'in' : 'out'; return q; },
        eq: () => q, neq: () => q, gte: () => q, lt: () => q,
        then: (done: any) => {
          const data = rows[table === 'blocks' ? 'blocks' : `${table} ${way}`];
          return Promise.resolve(data === null ? { data: null, error: { message: 'offline' } } : { data: data ?? [], error: null }).then(done);
        },
      };
      return q;
    });
  }
  const from = (user_id: string, owner = 'me') => ({ user_id, cries: { user_id: owner } });

  test('not from people who are blocked, and not to oneself', async () => {
    asUser('me');
    answers({
      blocks: [{ blocked_id: 'bad' }],
      'cry_hugs in': [from('a'), from('b'), from('bad')], 'comments in': [from('bad')],
      'likes out': [from('me', 'a'), from('me', 'me'), { user_id: 'me', cries: null }], 'comments out': [from('me', 'me')],
    });
    expect(await getMonthFriends('2026-11')).toEqual({
      received: { hugs: 2, likes: 0, comments: 0 }, given: { hugs: 0, likes: 2, comments: 0 },
    });
  });

  test('no answer is not the same as nobody', async () => {
    asUser('me');
    answers({ 'likes in': null });
    expect(await getMonthFriends('2026-11')).toBeNull();
    asUser(null);
    expect(await getMonthFriends('2026-11')).toBeNull();
  });
});

test('the push starts off for someone who turned everything else off', () => {
  const off = { new_likes: false, new_comments: false, new_followers: false, friend_requests: false, friend_cries: false };
  expect(wantsAny(off)).toBe(false);
  expect(wantsAny({ ...off, new_cries_from_following: true })).toBe(false);   // a name from an old version
  expect(wantsAny({ ...off, friend_cries: true })).toBe(true);
  expect(wantsAny({ new_likes: false })).toBe(true);   // the rest were never touched
  expect(wantsAny({})).toBe(true);
  expect(wantsAny(null)).toBe(true);
});
