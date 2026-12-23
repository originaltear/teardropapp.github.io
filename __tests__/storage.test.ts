import AsyncStorage from '@react-native-async-storage/async-storage';
import { saveCry, loadCries, syncLocalToSupabase, updateCry } from '../lib/storage';
import { supabase } from '../lib/supabase';
import { cryAt } from './helpers';

jest.mock('../lib/upload', () => ({ uploadLocalFile: jest.fn(async () => null) }));
jest.mock('../lib/image', () => ({ compressForUpload: jest.fn(async (u: string) => u) }));
jest.mock('../lib/quick-log', () => ({ cancelQuickFollowup: jest.fn() }));

const KEY = 'teardrop_cries';
const queue = async () => JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
const session = supabase.auth.getSession as jest.Mock;
const from = supabase.from as jest.Mock;

/** A stand-in for the cries table. `fail` decides which writes are refused. */
function server(fail: (call: number) => boolean = () => false) {
  const rows: any[] = [];
  let calls = 0;
  const write = async (r: any) => {
    calls += 1;
    if (fail(calls)) return { error: { message: 'offline' } };
    rows.push(...(Array.isArray(r) ? r : [r]));
    return { error: null };
  };
  from.mockImplementation((table: string) => table === 'profiles'
    ? { upsert: async () => ({ error: null }) }
    : {
      insert: write,
      upsert: write,
      update: () => ({ eq: () => ({ eq: async () => ({ error: fail(++calls) ? { message: 'offline' } : null }) }) }),
      select: () => ({ eq: () => ({ order: async () => ({ data: rows, error: null }) }) }),
    });
  return rows;
}

let quiet: jest.SpyInstance[];
beforeEach(async () => {
  await AsyncStorage.clear();
  session.mockResolvedValue({ data: { session: { user: { id: 'me', email: 'a@b.c' } } }, error: null });
  quiet = (['log', 'warn', 'error'] as const).map(m => jest.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => quiet.forEach(s => s.mockRestore()));

test('a guest cry stays on the phone', async () => {
  session.mockResolvedValue({ data: { session: null }, error: null });
  const cry = cryAt(2026, 5, 1);
  await saveCry(cry);
  expect(await loadCries()).toEqual([cry]);
});

test('a saved cry reaches the server and leaves the queue', async () => {
  const rows = server();
  const cry = cryAt(2026, 5, 1);
  await saveCry(cry);
  expect(rows.map(r => r.id)).toEqual([cry.id]);
  expect(await queue()).toEqual([]);
});

test('a cry the server refuses is kept, shown, and sent later', async () => {
  const rows = server(call => call === 1);
  const cry = cryAt(2026, 5, 1);
  await saveCry(cry);
  expect(rows).toEqual([]);
  expect((await loadCries()).map(c => c.id)).toEqual([cry.id]);
  await syncLocalToSupabase('me');
  expect(rows.map(r => r.id)).toEqual([cry.id]);
  expect(await queue()).toEqual([]);
});

test('a long queue that stops halfway keeps the rest for next time', async () => {
  const cries = Array.from({ length: 25 }, (_, i) => cryAt(2026, 5, i + 1));
  await AsyncStorage.setItem(KEY, JSON.stringify(cries));
  let offline = true;
  const rows = server(call => offline && call === 2);
  await syncLocalToSupabase('me');
  expect(rows).toHaveLength(10);
  expect(await queue()).toHaveLength(15);
  offline = false;
  await syncLocalToSupabase('me');
  expect(new Set(rows.map(r => r.id)).size).toBe(25);
  expect(await queue()).toEqual([]);
});

test('the chosen visibility is what reaches the server', async () => {
  const rows = server();
  for (const visibility of ['only_me', 'close_friends', 'followers', 'everyone'] as const) {
    await saveCry(cryAt(2026, 5, 1, 12, 0, { visibility }));
    expect(rows[rows.length - 1].visibility).toBe(visibility);
  }
});

test('an edit the server refuses is reported, not swallowed', async () => {
  server(() => true);
  await expect(updateCry(cryAt(2026, 5, 1))).rejects.toThrow('offline');
});

// Known problem: both saves read the queue before either has written it back,
// so the last one wins. `failing` turns red once it is fixed.
test.failing('two cries saved offline at the same moment are both kept', async () => {
  server(() => true);
  await Promise.all([saveCry(cryAt(2026, 5, 1)), saveCry(cryAt(2026, 5, 2))]);
  expect(await queue()).toHaveLength(2);
});

// Known problem: the cry leaves the queue with a photo only this phone can open.
test.failing('a photo that could not be uploaded is sent later', async () => {
  server();
  await saveCry(cryAt(2026, 5, 1, 12, 0, { photoUri: 'file:///p.jpg' }));
  expect(await queue()).toHaveLength(1);
});
