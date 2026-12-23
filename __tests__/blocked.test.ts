import { getBlockedUsers } from '../lib/social';
import { supabase } from '../lib/supabase';

const from = supabase.from as jest.Mock;

/** Answers for each table, however the request is put together. */
function answers(tables: Record<string, { data: unknown; error: unknown }>) {
  from.mockImplementation((table: string) => {
    const q: any = { then: (ok: any, no: any) => Promise.resolve(tables[table]).then(ok, no) };
    for (const m of ['select', 'eq', 'in', 'order']) q[m] = () => q;
    return q;
  });
}

beforeEach(() => {
  (supabase.auth.getSession as jest.Mock).mockResolvedValue({ data: { session: { user: { id: 'me' } } } });
});

test('everyone you blocked is on the list, so it can be undone', async () => {
  answers({
    blocks: { data: [{ blocked_id: 'a', created_at: 'x' }, { blocked_id: 'gone', created_at: 'y' }], error: null },
    profiles: { data: [{ id: 'a', username: 'jens', display_name: 'Jens', avatar_uri: null }], error: null },
  });
  expect((await getBlockedUsers()).map(u => [u.id, u.username])).toEqual([['a', 'jens'], ['gone', '']]);
});

test('a failed request is not the same as nobody blocked', async () => {
  answers({ blocks: { data: null, error: { message: 'offline' } } });
  await expect(getBlockedUsers()).rejects.toThrow('offline');
});
